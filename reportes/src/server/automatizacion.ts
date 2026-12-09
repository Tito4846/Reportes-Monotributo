import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright-core';
import {
  ARCHIVO_DATOS_MAIL,
  ARCHIVOS_REPORTE,
  CARPETA_PERFIL_BOT,
  CARPETA_SALIDA_DEFAULT,
  EMAIL_CC,
  EMAIL_ESTUDIO,
  URL_CLIENTES_ACONT,
  URL_LOGIN_ACONT,
} from './config';
import { guardarUrlFicha } from './clientes.store';
import { guardarEjecucion, type DatosMail } from './ejecuciones';
import { armarEml, armarHtml, mesEspanol, nuevosCids, type ImagenInline } from './correo';
import type { ArchivoReporte, Cliente, Proceso, ResultadoCliente } from '../app/core/models';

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

async function iniciarSesion(page: Page, cuit: string, password: string) {
  log('Iniciando sesión en Acont...');
  await page.goto(URL_LOGIN_ACONT);
  await esperar(page, 2000);
  if (!(await page.locator('#id_username').isVisible())) {
    log('Sesión ya iniciada en el perfil del bot.');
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
  log('Sesión iniciada.');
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
async function capturarDeuda(page: Page, rutaPng: string): Promise<void> {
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

  // CAPTURA 3: DEUDA (si falla, el reporte sale igual con el importe y un aviso)
  const textoDeuda = ((await ignorar(() => page.locator('#card_deuda_debe').innerText())) ?? '').trim();
  if (textoDeuda && !/^\$\s*0,00$/.test(textoDeuda)) {
    deuda = textoDeuda;
    try {
      await capturarDeuda(page, ruta('deuda'));
    } catch (e) {
      const msg = `No se pudo capturar el detalle de la deuda (${(e as Error).message.split('\n')[0]}). El mail menciona el importe sin la imagen.`;
      avisos.push(msg);
      log(`⚠ ${cliente.nombre}: ${msg}`);
    }
  }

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
