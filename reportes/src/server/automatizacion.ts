import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright-core';
import {
  ARCHIVO_DATOS_MAIL,
  ARCHIVOS_REPORTE,
  CARPETA_PERFIL_BOT,
  CARPETA_SALIDA_DEFAULT,
  ACONT_APP,
  EMAIL_CC,
  EMAIL_ESTUDIO,
  URL_CLIENTES_ACONT,
  URL_LOGIN_ACONT,
} from './config';
import { aplicarCorreosAcont, guardarUrlFicha, sumarClientesDeAcont } from './clientes.store';
import { leerCorreosAcont, type CorreosAcont } from '../app/core/correos-acont';
import { guardarEjecucion, type DatosMail } from './ejecuciones';
import { leerDeuda, leerSemestres, leerSituacion, type DatosGrafico } from './ficha-texto';
import { htmlDeuda, htmlGrafico, htmlSituacion, renderizarPaneles } from './paneles';
import { armarEml, armarHtml, mesEspanol, nuevosCids, type ImagenInline } from './correo';
import type { ArchivoReporte, Cliente, Proceso, ResultadoCliente, ResultadoTraerAcont } from '../app/core/models';

/**
 * Port a TypeScript de `proceso_cliente` y `ejecutar_procesamiento` de ReMono.py.
 * Corre en el servidor Node (Express) y abre Chrome con Playwright.
 *
 * Diferencias con el original:
 * - La ficha de cada cliente no se carga a mano: después de entrar, el bot la
 *   busca por CUIT en el listado de clientes y la guarda en clientes.json.
 * - Cada ejecución queda en el historial (data/ejecuciones) con su carpeta
 *   propia; el mail se guarda como reporte.eml y mail.json, y desde la app se
 *   sube a Gmail (se copia y se pega en el compose).
 */

const proceso: Proceso = {
  id: null,
  estado: 'inactivo',
  total: 0,
  procesados: 0,
  actual: null,
  log: [],
  resultados: [],
  inicio: null,
  fin: null,
};

export function estadoProceso(): Proceso {
  return proceso;
}

function log(msg: string) {
  const hora = new Date().toLocaleTimeString('es-AR', { hour12: false });
  proceso.log.push(`[${hora}] ${msg}`);
  if (proceso.log.length > 500) proceso.log.shift();
}

const esperar = (page: Page, ms: number) => page.waitForTimeout(ms);

function formatearPesos(valor: number): string {
  return (
    '$ ' +
    valor.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  );
}

function formatearCuit(cuit: string): string {
  return `${cuit.slice(0, 2)}-${cuit.slice(2, 10)}-${cuit.slice(10)}`;
}

async function ignorar<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Login y búsqueda de la ficha
// ---------------------------------------------------------------------------

async function iniciarSesion(page: Page, cuit: string, password: string, registrar: (m: string) => void = log) {
  registrar('Iniciando sesión en Acont...');
  await page.goto(URL_LOGIN_ACONT);
  await esperar(page, 2000);
  if (!(await page.locator('#id_username').isVisible())) {
    registrar('Sesión ya iniciada en el perfil del bot.');
    return;
  }
  await page.locator('#id_username').fill(cuit);
  await page.locator('#id_password').fill(password);
  await page.locator('#boton_validar').click();
  await esperar(page, 4000);

  // Si seguimos viendo el formulario, el login no anduvo.
  if (await ignorar(() => page.locator('#id_username').isVisible())) {
    throw new Error('Acont no aceptó el CUIT o la contraseña del estudio. Revisalos y volvé a intentar.');
  }
  registrar('Sesión iniciada.');
}

/** ¿La página abierta es una ficha de cliente (tiene el reporte)? */
async function esFicha(page: Page): Promise<boolean> {
  try {
    await page
      .locator('#area_exportar_reporte, #card_deuda_categoria')
      .first()
      .waitFor({ state: 'attached', timeout: 10000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Busca en la página actual un enlace a una ficha cuyo renglón (fila,
 * tarjeta…) contenga el CUIT. Sube por los contenedores del enlace mientras
 * no abarquen la ficha de otro cliente.
 */
async function enlaceDeFicha(page: Page, cuit: string): Promise<string | null> {
  return page.evaluate((cuit) => {
    const selector =
      'a[href*="/clientes/ficha/"], [data-href*="/clientes/ficha/"], [data-url*="/clientes/ficha/"], [onclick*="/clientes/ficha/"]';
    const urlDe = (el: Element): string | null => {
      const crudo =
        el.getAttribute('href') ??
        el.getAttribute('data-href') ??
        el.getAttribute('data-url') ??
        el.getAttribute('onclick') ??
        '';
      const m = crudo.match(/[^'"\s]*\/clientes\/ficha\/[^'"\s]+/);
      return m ? new URL(m[0], location.href).href : null;
    };
    for (const el of Array.from(document.querySelectorAll(selector))) {
      let nodo: Element | null = el;
      for (let i = 0; nodo && i < 8; i++, nodo = nodo.parentElement) {
        if (nodo !== el && nodo.querySelectorAll(selector).length > 1) break;
        if ((nodo.textContent ?? '').replace(/\D/g, '').includes(cuit)) return urlDe(el);
      }
    }
    return null;
  }, cuit);
}

/** Va al listado de clientes del estudio y encuentra la ficha por CUIT. */
async function buscarFicha(page: Page, cliente: Cliente): Promise<string> {
  log(`Buscando la ficha de ${cliente.nombre} por CUIT en el listado de Acont...`);
  await page.goto(URL_CLIENTES_ACONT, { waitUntil: 'domcontentloaded' });
  await esperar(page, 3000);

  let url = await enlaceDeFicha(page, cliente.cuit);

  if (!url) {
    // El listado puede estar paginado: probamos con el buscador de la página.
    const buscador = page
      .locator(
        'input[type="search"], input[placeholder*="uscar" i], input[name*="search" i], input[name*="buscar" i], input[name="q"]',
      )
      .first();
    for (const termino of [cliente.cuit, formatearCuit(cliente.cuit)]) {
      if (url || !(await ignorar(() => buscador.isVisible()))) break;
      await buscador.fill(termino);
      await ignorar(() => buscador.press('Enter'));
      await esperar(page, 3000);
      url = await enlaceDeFicha(page, cliente.cuit);
    }
  }

  if (!url) {
    throw new Error(
      `No encontré a ${cliente.nombre} (CUIT ${formatearCuit(cliente.cuit)}) en el listado de clientes de Acont. ` +
        'Revisá que el CUIT sea el mismo que figura en Acont.',
    );
  }
  return url;
}

/** Abre la ficha guardada o, si no hay o ya no sirve, la busca y la guarda. */
async function abrirFicha(page: Page, cliente: Cliente): Promise<void> {
  if (cliente.url_ficha) {
    await page.goto(cliente.url_ficha, { waitUntil: 'domcontentloaded' });
    if (await esFicha(page)) return;
    log(`La ficha guardada de ${cliente.nombre} no abrió: la busco de nuevo.`);
  }

  const url = await buscarFicha(page, cliente);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  if (!(await esFicha(page))) {
    throw new Error(`Encontré un enlace para ${cliente.nombre} pero no abrió su ficha (${url}).`);
  }
  await guardarUrlFicha(cliente.cuit, url);
  cliente.url_ficha = url;
  log(`Ficha de ${cliente.nombre} encontrada y guardada.`);
}

// ---------------------------------------------------------------------------
// Reporte de un cliente
// ---------------------------------------------------------------------------

/**
 * Abre la composición de la deuda y la captura. El disparador se busca por
 * texto sin importar si es botón, link o pestaña, ni tildes/mayúsculas; si el
 * detalle ya está a la vista, no hace falta tocarlo.
 */
async function capturarDeuda(page: Page, rutaPng: string): Promise<string> {
  const areaDeuda = page.locator('#mostrar_estructura_deuda');

  if (!(await ignorar(() => areaDeuda.isVisible()))) {
    const texto = /composici[oó]n\s*(de\s*(la\s*)?)?deuda/i;
    const candidatos = [
      page.getByRole('button', { name: texto }),
      page.getByRole('link', { name: texto }),
      page.getByRole('tab', { name: texto }),
      page.locator('button, a, [role="button"], [onclick], .btn, .nav-link').filter({ hasText: texto }),
      page.getByText(texto),
    ];
    let disparador = null;
    for (const c of candidatos) {
      if ((await c.count()) > 0) {
        disparador = c.first();
        break;
      }
    }
    if (!disparador) throw new Error('no encontré el botón «Composición deuda» en la ficha');

    await ignorar(() => disparador!.scrollIntoViewIfNeeded());
    await disparador.click({ force: true, timeout: 5000 });
    await esperar(page, 1000);
    await page.keyboard.press('PageDown');
    await esperar(page, 500);
    await page.keyboard.press('End');
  }

  try {
    const cartel = page.getByText('Cargando', { exact: false }).first();
    await cartel.waitFor({ state: 'visible', timeout: 3000 });
    await cartel.waitFor({ state: 'hidden', timeout: 15000 });
  } catch {
    await esperar(page, 3000);
  }

  await areaDeuda.waitFor({ state: 'visible', timeout: 10000 });
  await areaDeuda.scrollIntoViewIfNeeded();

  // Ocultamos elementos fijos/backdrops que tapan la captura
  await ignorar(() =>
    page.evaluate(() => {
      for (const el of Array.from(document.querySelectorAll<HTMLElement>('*'))) {
        const estilo = window.getComputedStyle(el);
        if (estilo.position === 'fixed' || estilo.position === 'sticky') el.style.display = 'none';
        if (typeof el.className === 'string' && el.className.toLowerCase().includes('backdrop')) {
          el.style.display = 'none';
        }
      }
    }),
  );
  await esperar(page, 1500);
  await areaDeuda.screenshot({ path: rutaPng });
  return (await ignorar(() => areaDeuda.innerText())) ?? '';
}

/**
 * Los valores mes a mes del gráfico de facturación, leídos del Chart.js de la
 * página (los mismos números que dibuja Acont). Vacío si no se pueden leer.
 */
async function leerGraficoMensual(page: Page): Promise<Pick<DatosGrafico, 'meses' | 'series'>> {
  const datos = await ignorar(() =>
    page.evaluate(() => {
      type Instancia = { canvas?: HTMLCanvasElement; data?: { labels?: unknown[]; datasets?: { label?: string; data?: unknown[] }[] } };
      const C = (window as unknown as { Chart?: { instances?: Record<string, Instancia> | Instancia[] } }).Chart;
      const todas: Instancia[] = C?.instances ? Object.values(C.instances) : [];
      const visibles = todas.filter((c) => c.data?.datasets?.length && c.data.labels?.length);
      const enArea = visibles.filter((c) => c.canvas?.closest('#area_graficos_h'));
      const lista = enArea.length ? enArea : visibles;
      // La que tiene «Emitida»; si no, la de más meses.
      const elegida =
        lista.find((c) => c.data!.datasets!.some((d) => /emitid/i.test(d.label ?? ''))) ??
        lista.sort((a, b) => b.data!.labels!.length - a.data!.labels!.length)[0];
      if (!elegida) return null;
      const num = (v: unknown) => {
        const n = typeof v === 'number' ? v : typeof v === 'object' && v && 'y' in v ? Number((v as { y: unknown }).y) : Number(v);
        return Number.isFinite(n) ? n : 0;
      };
      return {
        meses: elegida.data!.labels!.map((l) => (Array.isArray(l) ? l.join(' ') : String(l))),
        series: elegida.data!.datasets!.map((d) => ({ nombre: d.label ?? '', valores: (d.data ?? []).map(num) })),
      };
    }),
  );
  return datos ?? { meses: [], series: [] };
}

interface TextosFicha {
  textoSituacion: string;
  textoGrafico: string;
  mensual: Pick<DatosGrafico, 'meses' | 'series'>;
  textoComposicion: string;
}

async function armarPaneles(
  page: Page,
  cliente: Cliente,
  ruta: (a: ArchivoReporte) => string,
  t: TextosFicha,
  avisos: string[],
): Promise<void> {
  const enc = { nombre: cliente.nombre, cuit: cliente.cuit, fecha: new Date() };
  const trabajos: { archivo: ArchivoReporte; html: string; ruta: string }[] = [];
  const temporal = (a: ArchivoReporte) => ruta(a).replace(/\.png$/, '.panel.png');
  const faltan: string[] = [];

  const sit = leerSituacion(t.textoSituacion);
  if (sit.facturacion.acumulado || sit.pagos.estado) {
    trabajos.push({ archivo: 'estado', html: htmlSituacion(sit, enc), ruta: temporal('estado') });
  } else faltan.push('situación');

  const graf: DatosGrafico = { semestres: leerSemestres(t.textoGrafico), ...t.mensual };
  if (graf.series.length && graf.meses.length) {
    trabajos.push({ archivo: 'grafico', html: htmlGrafico(graf, enc), ruta: temporal('grafico') });
  } else faltan.push('gráfico');

  if (t.textoComposicion) {
    const deu = leerDeuda(t.textoComposicion);
    if (deu.periodos.length || deu.total) {
      trabajos.push({ archivo: 'deuda', html: htmlDeuda(deu, enc), ruta: temporal('deuda') });
    } else faltan.push('deuda');
  }

  try {
    await renderizarPaneles(page.context(), trabajos);
    for (const tr of trabajos) {
      if (existsSync(tr.ruta)) await rename(tr.ruta, ruta(tr.archivo));
    }
  } catch (e) {
    faltan.push(...trabajos.map((x) => x.archivo));
    log(`⚠ ${cliente.nombre}: no se pudieron dibujar los paneles (${(e as Error).message.split('\n')[0]}).`);
  }
  if (faltan.length) {
    const msg = `Se usó la captura de Acont para: ${faltan.join(', ')} (no se pudieron leer sus datos).`;
    avisos.push(msg);
    log(`⚠ ${cliente.nombre}: ${msg}`);
  }
}

async function procesarCliente(cliente: Cliente, carpetaBase: string, page: Page): Promise<ResultadoCliente> {
  const carpetaCliente = join(carpetaBase, cliente.nombre.replace(/[\\/:*?"<>| ]+/g, '_'));
  await mkdir(carpetaCliente, { recursive: true });

  const ruta = (a: ArchivoReporte) => join(carpetaCliente, ARCHIVOS_REPORTE[a]);
  for (const a of Object.keys(ARCHIVOS_REPORTE) as ArchivoReporte[]) await rm(ruta(a), { force: true });

  let facturadoStr = '[Monto facturado]';
  let limiteStr = '[Límite de categoría]';
  let categoriaStr = '[Categoría]';
  let riesgoStr = '[Riesgo no definido]';
  let textoMargen = '';
  let valFacturado = 0;
  let deuda: string | null = null;
  /** Cosas que no salieron pero no impiden el reporte. */
  const avisos: string[] = [];

  await abrirFicha(page, cliente);
  await esperar(page, 5000);

  // 1. EXTRACCIÓN DE TEXTOS BASE ("Acumulado: $", categoría y riesgo)
  await ignorar(async () => {
    const texto = await page.locator('text=/Acumulado:\\s*\\$/i').first().innerText();
    const m = texto.match(/\$\s*([\d.]+)(?:,\d+)?/);
    if (m) {
      facturadoStr = `$ ${m[1]}`;
      valFacturado = parseFloat(m[1].replace(/\./g, ''));
    }
  });

  await ignorar(async () => {
    const letra = (await page.locator('#card_deuda_categoria').innerText()).trim();
    if (letra) categoriaStr = `Categoría ${letra}`;
  });

  await ignorar(async () => {
    const texto = await page
      .locator('text=/Riesgo de subir de categor[ií]a:/i')
      .locator('..')
      .innerText();
    riesgoStr = texto.split(':').pop()!.trim();
  });

  // 2. LÍMITE "PUBLICADO" (modal + Info Categorías) Y CÁLCULO DE MARGEN
  await ignorar(async () => {
    const btnInfo = page.locator("text='+ Info Categorías'").first();
    if (!(await btnInfo.isVisible())) return;
    await btnInfo.click();
    await page.locator('#tabla_categorias_exportar').waitFor({ state: 'attached', timeout: 5000 });

    const letraSola = categoriaStr.replace('Categoría', '').trim();
    const fila = page
      .locator(`#tabla_categorias_exportar tr:has(td:text-is('${letraSola}'))`)
      .first();

    if ((await fila.count()) > 0) {
      const nuevoLimite = ((await fila.locator('td').nth(1).textContent()) ?? '').trim();
      if (nuevoLimite) {
        limiteStr = nuevoLimite;
        // Solo calculamos el margen si logramos leer el facturado
        if (valFacturado > 0) {
          const valLimite = parseFloat(
            limiteStr.replace('$', '').replace(/\./g, '').replace(',', '.').trim(),
          );
          const margen = valLimite - valFacturado;
          textoMargen =
            margen > 0
              ? `Actualmente, dispone de un margen aproximado de <strong>${formatearPesos(margen)}</strong> para facturar antes de alcanzar el límite de su categoría.`
              : 'Actualmente, ha superado el límite de su categoría.';
        }
      }
    }

    try {
      await page.evaluate('cerrar_overlay_info_categorias()');
    } catch {
      await page.keyboard.press('Escape');
    }
    await esperar(page, 1000);
  });

  // CAPTURA 1: ESTADO
  await page.locator('#slider_new_round_proyecccion').click({ force: true });
  await esperar(page, 1000);
  await ignorar(() =>
    page.locator('#imprimir_reporte').evaluate((n) => ((n as HTMLElement).style.display = 'none')),
  );
  const areaExportar = page.locator('#area_exportar_reporte');
  await areaExportar.waitFor({ state: 'attached' });
  await areaExportar.screenshot({ path: ruta('estado') });
  const textoSituacion = (await ignorar(() => areaExportar.innerText())) ?? '';

  // CAPTURA 2: GRÁFICO
  await page.locator('#slider_new_round_analisis').click({ force: true });
  await esperar(page, 1000);
  await ignorar(async () => {
    await page.locator('#btn_graph_3').click({ force: true });
    await esperar(page, 1000);
    await page.locator("text='Por Fecha'").first().click({ force: true });
    await esperar(page, 1500);
  });
  const areaGrafico = page.locator('#area_graficos_h');
  await areaGrafico.waitFor({ state: 'attached' });
  await areaGrafico.screenshot({ path: ruta('grafico') });
  const textoGrafico = (await ignorar(() => areaGrafico.innerText())) ?? '';
  const mensual = await leerGraficoMensual(page);

  // CAPTURA 3: DEUDA (si falla, el reporte sale igual con el importe y un aviso)
  const textoDeuda = ((await ignorar(() => page.locator('#card_deuda_debe').innerText())) ?? '').trim();
  let textoComposicion = '';
  if (textoDeuda && !/^\$\s*0,00$/.test(textoDeuda)) {
    deuda = textoDeuda;
    try {
      textoComposicion = await capturarDeuda(page, ruta('deuda'));
    } catch (e) {
      const msg = `No se pudo capturar el detalle de la deuda (${(e as Error).message.split('\n')[0]}). El mail menciona el importe sin la imagen.`;
      avisos.push(msg);
      log(`⚠ ${cliente.nombre}: ${msg}`);
    }
  }

  // PANELES PROPIOS: la misma información dibujada por nosotros. Reemplazan a
  // las capturas de Acont; si algo no se pudo leer, queda la captura.
  await armarPaneles(page, cliente, ruta, { textoSituacion, textoGrafico, mensual, textoComposicion }, avisos);

  // ARMADO DEL MAIL (.eml, se abre como borrador en Outlook)
  let emailDestino = (cliente.email ?? '').trim();
  if (!emailDestino || !emailDestino.includes('@')) emailDestino = EMAIL_ESTUDIO;

  const cids = nuevosCids();
  const html = armarHtml(
    {
      nombreCliente: cliente.nombre,
      facturado: facturadoStr,
      categoria: categoriaStr,
      limite: limiteStr,
      riesgo: riesgoStr,
      textoMargen,
      deuda,
      conImagenDeuda: existsSync(ruta('deuda')),
    },
    cids,
  );

  const candidatas: [ArchivoReporte, string][] = [
    ['estado', cids.estado],
    ['grafico', cids.grafico],
  ];
  if (deuda) candidatas.push(['deuda', cids.deuda]);

  const imagenes: ImagenInline[] = [];
  for (const [archivo, cid] of candidatas) {
    if (existsSync(ruta(archivo))) imagenes.push({ ruta: ruta(archivo), cid, contenido: await readFile(ruta(archivo)) });
  }

  const eml = armarEml({
    de: EMAIL_ESTUDIO,
    para: emailDestino,
    cc: EMAIL_CC,
    asunto: `Reporte del estado del monotributo ${mesEspanol()} - ${cliente.nombre}`,
    html,
    imagenes,
  });
  await writeFile(ruta('mail'), eml, 'utf-8');

  const asunto = `Reporte del estado del monotributo ${mesEspanol()} - ${cliente.nombre}`;
  const datosMail: DatosMail = {
    de: EMAIL_ESTUDIO,
    para: emailDestino,
    cc: EMAIL_CC,
    asunto,
    html,
    imagenes: Object.fromEntries(
      candidatas.filter(([a]) => existsSync(ruta(a))).map(([a, cid]) => [cid, ARCHIVOS_REPORTE[a]]),
    ),
  };
  await writeFile(join(carpetaCliente, ARCHIVO_DATOS_MAIL), JSON.stringify(datosMail), 'utf-8');

  // Página en blanco para limpiar menús ocultos antes del próximo cliente
  await ignorar(() => page.goto('about:blank'));

  const archivos = (Object.keys(ARCHIVOS_REPORTE) as ArchivoReporte[]).filter((a) => existsSync(ruta(a)));

  return {
    cuit: cliente.cuit,
    nombre: cliente.nombre,
    ok: true,
    carpeta: carpetaCliente,
    facturado: facturadoStr,
    categoria: categoriaStr,
    limite: limiteStr,
    riesgo: riesgoStr,
    deuda,
    archivos,
    avisos: avisos.length ? avisos : undefined,
    mail: { para: emailDestino, asunto },
  };
}

// ---------------------------------------------------------------------------
// Ejecución masiva
// ---------------------------------------------------------------------------

interface OpcionesProceso {
  cuitEstudio: string;
  password: string;
  clientes: Cliente[];
}

/** Id de la ejecución: fecha y hora local («2026-12-09_153012»), también nombre de su carpeta. */
function nuevoId(d = new Date()): string {
  const dos = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}_${dos(d.getHours())}${dos(d.getMinutes())}${dos(d.getSeconds())}`;
}

/** Guarda el avance en el historial; si falla, no frena el procesamiento. */
async function persistir() {
  await ignorar(() => guardarEjecucion(proceso));
}

/**
 * Inicia el procesamiento en segundo plano. Devuelve enseguida; el frontend
 * consulta el avance con GET /api/proceso.
 */
export function iniciarProceso(opts: OpcionesProceso): void {
  if (proceso.estado === 'corriendo') {
    throw new Error('Ya hay un procesamiento en curso.');
  }

  Object.assign(proceso, {
    id: nuevoId(),
    estado: 'corriendo',
    total: opts.clientes.length,
    procesados: 0,
    actual: null,
    log: [],
    resultados: [],
    inicio: new Date().toISOString(),
    fin: null,
  } satisfies Proceso);

  void ejecutar(opts);
}

async function ejecutar(opts: OpcionesProceso) {
  const carpeta = join(CARPETA_SALIDA_DEFAULT, proceso.id!);
  try {
    await mkdir(carpeta, { recursive: true });
    await persistir();

    log('Abriendo Chrome...');
    const contexto = await chromium.launchPersistentContext(CARPETA_PERFIL_BOT, {
      channel: 'chrome',
      headless: false,
      slowMo: 500,
      // Ventana maximizada y sin viewport fijo: la página usa todo el ancho del monitor
      args: ['--start-maximized'],
      viewport: null,
      // Sin la barra «Un software de prueba automatizado está controlando Chrome»
      ignoreDefaultArgs: ['--enable-automation'],
    });

    try {
      const page = contexto.pages()[0] ?? (await contexto.newPage());
      // Evita cuelgues largos si la plataforma tarda en cargar
      page.setDefaultTimeout(12000);

      await iniciarSesion(page, opts.cuitEstudio, opts.password);

      for (const cliente of opts.clientes) {
        proceso.actual = cliente.nombre;
        log(`Procesando ${cliente.nombre} (${cliente.cuit})...`);
        try {
          const r = await procesarCliente(cliente, carpeta, page);
          proceso.resultados.push(r);
          log(r.avisos ? `✔ Reporte listo para ${cliente.nombre} (con avisos)` : `✔ Reporte listo para ${cliente.nombre}`);
        } catch (e) {
          const msg = (e as Error).message;
          proceso.resultados.push({ cuit: cliente.cuit, nombre: cliente.nombre, ok: false, error: msg });
          log(`✖ Error con ${cliente.nombre}: ${msg}`);
          await ignorar(() => page.goto('about:blank'));
        }
        proceso.procesados++;
        await persistir();
      }
    } finally {
      await ignorar(() => contexto.close());
    }

    const ok = proceso.resultados.filter((r) => r.ok).length;
    log(`Proceso terminado: ${ok} de ${proceso.total} reporte(s) generados.`);
    proceso.estado = 'terminado';
  } catch (e) {
    const msg = (e as Error).message;
    log(
      /Executable doesn't exist|channel/i.test(msg)
        ? 'No se pudo abrir Google Chrome: instalalo y volvé a intentar.'
        : `Falló el procesamiento general: ${msg}`,
    );
    proceso.estado = 'error';
  } finally {
    proceso.actual = null;
    proceso.fin = new Date().toISOString();
    await persistir();
  }
}

// ---------------------------------------------------------------------------
// Traer todos los clientes del estudio desde Acont
// ---------------------------------------------------------------------------

interface ClienteListado {
  cuit: string;
  nombre: string;
  url: string;
}

/**
 * Todos los clientes con ficha que se ven en la página actual del listado:
 * por cada enlace a una ficha, su renglón (fila, tarjeta…) da el CUIT y el nombre.
 */
async function clientesDeLaPagina(page: Page): Promise<ClienteListado[]> {
  return page.evaluate(() => {
    const selector =
      'a[href*="/clientes/ficha/"], [data-href*="/clientes/ficha/"], [data-url*="/clientes/ficha/"], [onclick*="/clientes/ficha/"]';
    const reCuit = /\b(\d{2})-?(\d{8})-?(\d)\b/;
    const urlDe = (el: Element): string | null => {
      const crudo =
        el.getAttribute('href') ?? el.getAttribute('data-href') ?? el.getAttribute('data-url') ?? el.getAttribute('onclick') ?? '';
      const m = crudo.match(/[^'"\s]*\/clientes\/ficha\/[^'"\s]+/);
      return m ? new URL(m[0], location.href).href : null;
    };
    const vistos = new Set<string>();
    const lista: { cuit: string; nombre: string; url: string }[] = [];
    for (const el of Array.from(document.querySelectorAll(selector))) {
      const url = urlDe(el);
      if (!url || vistos.has(url)) continue;
      // El renglón: el contenedor más grande que solo tiene este enlace y muestra un CUIT.
      let renglon: Element | null = null;
      for (let nodo: Element | null = el, i = 0; nodo && i < 8; i++, nodo = nodo.parentElement) {
        if (nodo !== el && nodo.querySelectorAll(selector).length > 1) break;
        if (reCuit.test((nodo as HTMLElement).innerText ?? '')) renglon = nodo;
      }
      if (!renglon) continue;
      const texto = (renglon as HTMLElement).innerText ?? '';
      const m = reCuit.exec(texto)!;
      const cuit = m[1] + m[2] + m[3];
      const partes = [(el as HTMLElement).innerText ?? '', ...texto.split(/[\n\t]/)]
        .map((t) => t.replace(/\s+/g, ' ').trim())
        .filter((t) => /[a-záéíóúñ]{2}/i.test(t) && !reCuit.test(t))
        .filter((t) => !/^(ver|ver ficha|ficha|abrir|editar|acciones?|detalle|ir)$/i.test(t));
      if (!partes.length) continue;
      vistos.add(url);
      lista.push({ cuit, nombre: partes[0], url });
    }
    return lista;
  });
}

/** Si el listado deja elegir cuántos mostrar, elige el máximo («Todos», 100…). */
async function mostrarTodos(page: Page): Promise<void> {
  await ignorar(async () => {
    const select = page.locator('select[name$="_length"], select[aria-label*="mostrar" i], select[name*="per_page" i], select[name*="page_size" i]').first();
    if (!(await select.isVisible())) return;
    const opciones = await select.locator('option').evaluateAll((os) =>
      os.map((o) => ({ valor: (o as HTMLOptionElement).value, texto: (o.textContent ?? '').trim() })),
    );
    const mejor =
      opciones.find((o) => o.valor === '-1' || /todos|all/i.test(o.texto)) ??
      opciones.sort((a, b) => Number(b.valor) - Number(a.valor))[0];
    if (mejor) {
      await select.selectOption(mejor.valor);
      await esperar(page, 2500);
    }
  });
}

/** Pasa a la página siguiente del listado; false si no hay. */
async function paginaSiguiente(page: Page): Promise<boolean> {
  const candidatos = page
    .locator('a, button, [role="button"], li')
    .filter({ hasText: /^\s*(siguiente|próxima|proxima|next|›|»|>)\s*$/i });
  const n = await candidatos.count();
  for (let i = 0; i < n; i++) {
    const c = candidatos.nth(i);
    const deshabilitado = await ignorar(() =>
      c.evaluate((el) => {
        const e = el as HTMLElement;
        const cerca = e.closest('li, .page-item, .paginate_button') ?? e;
        return (
          (e as HTMLButtonElement).disabled ||
          e.getAttribute('aria-disabled') === 'true' ||
          /disabled/.test(e.className + ' ' + cerca.className) ||
          !e.offsetParent
        );
      }),
    );
    if (deshabilitado !== false) continue;
    await c.click({ timeout: 5000 });
    await esperar(page, 2500);
    return true;
  }
  return false;
}

/** Abre una ficha y lee el CUIT y el nombre del cliente (respaldo del listado). */
async function clienteDeFicha(page: Page, url: string, cuitEstudio: string): Promise<ClienteListado | null> {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  if (!(await esFicha(page))) return null;
  await esperar(page, 1500);
  const datos = await page.evaluate((cuitEstudio) => {
    const reCuit = /\b(\d{2})-?(\d{8})-?(\d)\b/g;
    const texto = document.body.innerText;
    let cuit: string | null = null;
    for (let m = reCuit.exec(texto); m; m = reCuit.exec(texto)) {
      const c = m[1] + m[2] + m[3];
      if (c !== cuitEstudio) {
        cuit = c;
        break;
      }
    }
    const genericos = /^(situaci[oó]n|pagos arca|facturaci[oó]n|pr[oó]xima|gr[aá]fico|composici[oó]n|datos|clientes?|ficha|inicio|men[uú]|acont)/i;
    const candidatos = Array.from(
      document.querySelectorAll<HTMLElement>('[class*="razon" i], [class*="nombre" i], [id*="nombre" i], h1, h2, h3, h4'),
    )
      .map((e) => e.innerText.replace(/\s+/g, ' ').trim())
      .filter((t) => /[a-záéíóúñ]{2}/i.test(t) && t.length <= 80 && !genericos.test(t) && !/\d{2}-?\d{8}-?\d/.test(t));
    return { cuit, nombre: candidatos[0] ?? null };
  }, cuitEstudio);
  if (!datos.cuit) return null;
  return { cuit: datos.cuit, nombre: datos.nombre ?? `Cliente ${datos.cuit}`, url };
}

let trayendo = false;

/**
 * Entra a Acont con el CUIT y la clave del estudio y suma a la lista todos
 * los clientes del listado, con su ficha ya ubicada. A los que ya estaban les
 * guarda la ficha y respeta el nombre y el mail cargados.
 */
export async function traerClientesDeAcont(cuitEstudio: string, password: string): Promise<ResultadoTraerAcont> {
  if (proceso.estado === 'corriendo') throw new Error('Hay un reporte en curso: esperá a que termine.');
  if (trayendo) throw new Error('Ya se están trayendo los clientes de Acont.');
  trayendo = true;
  let contexto;
  try {
    contexto = await chromium.launchPersistentContext(CARPETA_PERFIL_BOT, {
      channel: 'chrome',
      headless: false,
      args: ['--start-maximized'],
      viewport: null,
      ignoreDefaultArgs: ['--enable-automation'],
    });
  } catch (e) {
    trayendo = false;
    const msg = (e as Error).message;
    throw new Error(
      /Executable doesn't exist|channel/i.test(msg)
        ? 'No se pudo abrir Google Chrome: instalalo y volvé a intentar.'
        : /existing browser session|sesi[oó]n de navegador existente|closed/i.test(msg)
          ? 'Ya hay un Chrome del bot abierto: cerralo y volvé a intentar.'
          : `No se pudo abrir Chrome: ${msg.split('\n')[0]}`,
    );
  }
  try {
    const page = contexto.pages()[0] ?? (await contexto.newPage());
    page.setDefaultTimeout(15000);

    // Acont manda los mails de los clientes (correos_clientes) en una respuesta
    // JSON aparte: se escuchan las respuestas y se toma la que los tenga.
    const correos: CorreosAcont = {};
    page.on('response', (resp) => {
      if (!/json/i.test(resp.headers()['content-type'] ?? '')) return;
      void resp
        .text()
        .then((t) => {
          if (!t.includes('correos_clientes')) return;
          Object.assign(correos, leerCorreosAcont(JSON.parse(t)) ?? {});
        })
        .catch(() => undefined);
    });

    await iniciarSesion(page, cuitEstudio, password, () => undefined);

    await page.goto(URL_CLIENTES_ACONT, { waitUntil: 'domcontentloaded' });
    await esperar(page, 3000);
    await mostrarTodos(page);

    const porUrl = new Map<string, ClienteListado>();
    for (let vuelta = 0; vuelta < 100; vuelta++) {
      const antes = porUrl.size;
      for (const c of await clientesDeLaPagina(page)) porUrl.set(c.url, c);
      if (porUrl.size === antes && vuelta > 0) break;
      if (!(await paginaSiguiente(page))) break;
    }

    // Un CUIT, un cliente (el del estudio también puede aparecer: se descarta).
    const porCuit = new Map<string, ClienteListado>();
    for (const c of porUrl.values()) if (c.cuit !== cuitEstudio && !porCuit.has(c.cuit)) porCuit.set(c.cuit, c);
    // Si el listado no mostró filas pero llegaron los correos, cada id es una
    // ficha: se abre cada una y se leen su CUIT y su nombre.
    if (!porCuit.size && Object.keys(correos).length) {
      for (const id of Object.keys(correos)) {
        const c = await ignorar(() => clienteDeFicha(page, `${ACONT_APP}/estudio/clientes/ficha/${id}/`, cuitEstudio));
        if (c && !porCuit.has(c.cuit)) porCuit.set(c.cuit, c);
      }
    }
    if (!porCuit.size) {
      throw new Error(
        'Entré a Acont pero no encontré clientes en el listado. Revisá que la dirección del listado sea la correcta (ACONT_URL_CLIENTES).',
      );
    }
    const r = await sumarClientesDeAcont([...porCuit.values()].map((c) => ({ cuit: c.cuit, nombre: c.nombre, url_ficha: c.url })));
    // Mails: los que llegaron ahora y los que ya se habían cargado (por id de ficha).
    const m = await aplicarCorreosAcont(correos);
    return { ...r, conMail: m.asignados, lista: m.lista };
  } finally {
    await ignorar(() => contexto.close());
    trayendo = false;
  }
}
