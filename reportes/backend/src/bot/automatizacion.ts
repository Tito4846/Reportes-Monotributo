import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, type Locator, type Page } from 'playwright-core';
import {
  ARCHIVO_DATOS_MAIL,
  ARCHIVOS_REPORTE,
  CARPETA_PERFIL_BOT,
  CARPETA_SALIDA_DEFAULT,
  EMAIL_CC,
  EMAIL_ESTUDIO,
  URL_CLIENTES_ACONT,
  URL_CONSOLA_ACONT,
  URL_LOGIN_ACONT,
} from '../config';
import { guardarUrlFicha } from '../datos/clientes.store';
import { guardarEjecucion, type DatosMail } from '../datos/ejecuciones';
import { leerDeuda, leerSemestres, leerSituacion, type DatosGrafico } from './ficha-texto';
import { htmlDeuda, htmlGrafico, htmlSituacion, renderizarPaneles } from './paneles';
import { armarEml, armarHtml, mesEspanol, nuevosCids, type ImagenInline } from '../mail/correo';
import type { ArchivoReporte, Cliente, Proceso, ResultadoCliente } from '@shared/models';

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

/** Palabras del nombre sin tildes ni signos: «Leiva, Lucas Matías» → leiva lucas matias. */
function palabrasDe(nombre: string): string[] {
  return nombre
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9ñ]+/)
    .filter((p) => p.length >= 2);
}

/** El buscador de Gestión Clientes («Buscar por apellido, nombre, CUIT o DNI»). */
const buscadorDe = (page: Page) =>
  page.locator('input[placeholder*="buscar" i], input[type="search"]').first();

/**
 * Entra a «Gestión Clientes»: primero por su dirección y, si no carga, desde
 * el menú de la consola. Devuelve true cuando el buscador de clientes está a la vista.
 */
async function irAGestionClientes(page: Page): Promise<boolean> {
  const listo = async () =>
    !!(await ignorar(async () => (await buscadorDe(page).waitFor({ state: 'visible', timeout: 10000 }), true)));

  const resp = await ignorar(() => page.goto(URL_CLIENTES_ACONT, { waitUntil: 'domcontentloaded' }));
  if (resp?.ok() && (await listo())) return true;

  // Por el menú: «Gestión Clientes» (con o sin «de»).
  await ignorar(() => page.goto(URL_CONSOLA_ACONT, { waitUntil: 'domcontentloaded' }));
  const texto = /gesti[oó]n\s+(de\s+)?clientes/i;
  const item = page.getByRole('link', { name: texto }).or(page.getByText(texto)).first();
  if (!(await ignorar(async () => (await item.click({ timeout: 8000 }), true)))) return false;
  await ignorar(() => page.waitForLoadState('domcontentloaded'));
  return listo();
}

/**
 * En Gestión Clientes, la tarjeta del cliente (por CUIT; si no, por nombre)
 * y su «Ver ficha». Si es un enlace devuelve la dirección; si no, lo marca
 * con data-bot-ficha para tocarlo.
 */
async function verFichaDe(page: Page, cuit: string, palabras: string[]): Promise<{ url: string | null; marcado: boolean; tarjetas: number }> {
  return page.evaluate(
    ({ cuit, palabras }) => {
      document.querySelectorAll('[data-bot-ficha]').forEach((e) => e.removeAttribute('data-bot-ficha'));
      const botones = Array.from(document.querySelectorAll('a, button, [role="button"], [onclick]')).filter(
        (e) => /^\s*ver\s+ficha\b/i.test(e.textContent ?? '') && !e.querySelector('a, button'),
      );
      const normal = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const tarjetaDe = (el: Element): Element | null => {
        let tarjeta: Element | null = null;
        for (let n: Element | null = el, i = 0; n && i < 10; i++, n = n.parentElement) {
          if (botones.filter((b) => n!.contains(b)).length > 1) break;
          tarjeta = n;
        }
        return tarjeta;
      };
      let elegido: Element | null = null;
      const porNombre: Element[] = [];
      for (const b of botones) {
        const t = tarjetaDe(b)?.textContent ?? '';
        if (t.replace(/\D/g, '').includes(cuit)) {
          elegido = b;
          break;
        }
        const tn = normal(t);
        if (palabras.length && palabras.every((p) => tn.includes(p))) porNombre.push(b);
      }
      if (!elegido && porNombre.length === 1) elegido = porNombre[0];
      if (!elegido) return { url: null, marcado: false, tarjetas: botones.length };

      const a = elegido.closest('a');
      const href = a?.getAttribute('href') ?? '';
      if (a && href && href !== '#' && !href.startsWith('javascript')) {
        return { url: new URL(href, location.href).href, marcado: false, tarjetas: botones.length };
      }
      elegido.setAttribute('data-bot-ficha', '1');
      return { url: null, marcado: true, tarjetas: botones.length };
    },
    { cuit, palabras },
  );
}

/** Toca el «Ver ficha» marcado; devuelve la dirección de la ficha (en esta pestaña o en una nueva). */
async function tocarVerFicha(page: Page): Promise<string | null> {
  const nueva = page.context().waitForEvent('page', { timeout: 6000 }).catch(() => null);
  await page.locator('[data-bot-ficha]').first().click({ timeout: 5000 });
  const otra = await nueva;
  if (otra) {
    await ignorar(() => otra.waitForLoadState('domcontentloaded'));
    const url = otra.url();
    await ignorar(() => otra.close());
    return url && url !== 'about:blank' ? url : null;
  }
  return (await esFicha(page)) ? page.url() : null;
}

/** Entra a Gestión Clientes, busca al cliente con el buscador y devuelve la dirección de su ficha. */
export async function buscarFicha(page: Page, cliente: Cliente, carpetaCliente: string): Promise<string> {
  const captura = join(carpetaCliente, 'no-encontrado.png');
  log(`Buscando a ${cliente.nombre} en Gestión Clientes de Acont...`);
  if (!(await irAGestionClientes(page))) {
    await ignorar(() => page.screenshot({ path: captura, fullPage: true }));
    throw new Error(`No pude entrar a «Gestión Clientes» de Acont (quedé en ${page.url()}). Dejé una captura en ${captura}.`);
  }

  const palabras = palabrasDe(cliente.nombre);
  const buscador = buscadorDe(page);
  let tarjetas = 0;
  for (const termino of [cliente.cuit, formatearCuit(cliente.cuit), cliente.nombre]) {
    await buscador.fill('');
    await buscador.pressSequentially(termino, { delay: 40 });
    await ignorar(() => page.waitForLoadState('networkidle', { timeout: 6000 }));
    await esperar(page, 1500);
    const r = await verFichaDe(page, cliente.cuit, palabras);
    tarjetas = r.tarjetas;
    if (r.url) return r.url;
    if (r.marcado) {
      const url = await ignorar(() => tocarVerFicha(page));
      if (url) return url;
      if (!(await irAGestionClientes(page))) break;
    }
  }

  await ignorar(() => page.screenshot({ path: captura, fullPage: true }));
  throw new Error(
    `No encontré a ${cliente.nombre} (CUIT ${formatearCuit(cliente.cuit)}) en Gestión Clientes de Acont ` +
      `(busqué por CUIT y por nombre; quedaron ${tarjetas} tarjeta(s) a la vista). Dejé una captura en ${captura}.`,
  );
}

/** Abre la ficha guardada o, si no hay o ya no sirve, la busca y la guarda. */
async function abrirFicha(page: Page, cliente: Cliente, carpetaCliente: string): Promise<void> {
  if (cliente.url_ficha) {
    await page.goto(cliente.url_ficha, { waitUntil: 'domcontentloaded' });
    if (await esFicha(page)) return;
    log(`La ficha guardada de ${cliente.nombre} no abrió: la busco de nuevo.`);
  }

  const url = await buscarFicha(page, cliente, carpetaCliente);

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
export async function capturarDeuda(page: Page, rutaPng: string): Promise<string> {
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
    await esperar(page, 1500);
  }

  // El detalle puede venir en #mostrar_estructura_deuda o en otra caja (a veces
  // un modal): se reconoce por lo que muestra, «Deuda total» y los «Mes 11/2026».
  const area = await localizarDetalleDeuda(page, areaDeuda);
  if (!area) throw new Error('la composición de la deuda no apareció en pantalla');
  const texto = (await ignorar(() => area.innerText())) ?? '';

  // La captura de Acont es solo respaldo: con el texto se arma nuestro panel.
  await ignorar(async () => {
    await area.scrollIntoViewIfNeeded();
    // Se ocultan barras fijas y fondos oscuros, menos el que contiene la deuda.
    await area.evaluate((objetivo) => {
      for (const el of Array.from(document.querySelectorAll<HTMLElement>('*'))) {
        if (el.contains(objetivo)) continue;
        const estilo = window.getComputedStyle(el);
        const fijo = estilo.position === 'fixed' || estilo.position === 'sticky';
        const fondo = typeof el.className === 'string' && el.className.toLowerCase().includes('backdrop');
        if (fijo || fondo) el.style.display = 'none';
      }
    });
    await esperar(page, 800);
    await area.screenshot({ path: rutaPng });
  });
  return texto;
}

/** Espera (hasta ~20 s) a que el detalle de la deuda esté a la vista y devuelve su caja. */
async function localizarDetalleDeuda(page: Page, areaConocida: Locator): Promise<Locator | null> {
  const marca = 'data-bot-deuda';
  const limite = Date.now() + 20000;
  while (Date.now() < limite) {
    if (await ignorar(() => areaConocida.isVisible())) {
      const t = (await ignorar(() => areaConocida.innerText())) ?? '';
      if (/\d{2}\/\d{4}|deuda total/i.test(t)) return areaConocida;
    }
    const hallada = await ignorar(() =>
      // Sin funciones con nombre adentro: tsx les agrega __name y en la página no existe.
      page.evaluate((marca) => {
        const rotulos = Array.from(document.querySelectorAll<HTMLElement>('body *')).filter((el) =>
          Array.from(el.childNodes).some((n) => n.nodeType === 3 && /deuda total/i.test(n.textContent ?? '')),
        );
        for (const rotulo of rotulos) {
          const caja = rotulo.getBoundingClientRect();
          if (!caja.width || !caja.height) continue;
          // Se sube hasta la caja que además tiene la lista de períodos.
          for (let el: HTMLElement | null = rotulo; el && el !== document.body; el = el.parentElement) {
            const t = el.innerText ?? '';
            if (/per[ií]odos adeudados/i.test(t) && /\d{2}\/\d{4}/.test(t)) {
              document.querySelectorAll(`[${marca}]`).forEach((x) => x.removeAttribute(marca));
              el.setAttribute(marca, '1');
              return true;
            }
          }
        }
        return false;
      }, marca),
    );
    if (hallada) return page.locator(`[${marca}]`).first();
    await esperar(page, 700);
  }
  return null;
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

  await abrirFicha(page, cliente, carpetaCliente);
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
    // tsx (esbuild con keepNames) envuelve las funciones con `__name(...)`; las que mandamos a
    // page.evaluate corren dentro de Chrome, donde ese helper no existe. Lo definimos en cada página.
    await contexto.addInitScript('globalThis.__name = globalThis.__name || ((fn) => fn);');

    try {
      const page = contexto.pages()[0] ?? (await contexto.newPage());
      await ignorar(() => page.bringToFront());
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
