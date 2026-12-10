import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { chromium, type Locator, type Page } from 'playwright-core';
import {
  ARCHIVO_DATOS_MAIL,
  ARCHIVOS_REPORTE,
  CARPETA_PERFIL_BOT,
  CARPETA_SALIDA_DEFAULT,
  EMAIL_CC,
  EMAIL_SIN_MAIL,
  URL_CLIENTES_ACONT,
  URL_CONSOLA_ACONT,
  URL_LOGIN_ACONT,
} from '../config';
import { guardarCategoria, guardarUrlFicha } from '../datos/clientes.store';
import { guardarEjecucion, type DatosMail } from '../datos/ejecuciones';
import { gmailUsuario } from '../datos/ajustes';
import { leerDeuda, leerSemestres, leerSituacion, montoANumero, type DatosGrafico } from './ficha-texto';
import { htmlDeuda, htmlGrafico, htmlSituacion, renderizarPaneles } from './paneles';
import { armarEml, armarHtml, mesEspanol, nuevosCids, type ImagenInline } from '../mail/correo';
import { cerrarChromeGmail, ventanaDeLoginAbierta } from '../mail/gmail-chrome';
import { borradorConPreparacion, motivoSinBorradores, prepararBorradores, resumirBorradores, type PreparacionBorradores } from '../mail/gmail-borradores';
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

/**
 * Ventana de Chrome de los bots de Acont: oculta (fuera de la pantalla), con
 * un tamaño fijo de monitor Full HD para que las capturas salgan siempre
 * iguales. Es un Chrome normal, no «headless»: la página se ve y se comporta
 * igual que con la ventana a la vista. Con BOT_VISIBLE=1 se ve (para revisar).
 */
function ventanaBot() {
  if (process.env['BOT_VISIBLE'] === '1') return { args: ['--start-maximized'], viewport: null };
  return {
    args: ['--window-position=-32000,-32000', '--window-size=1920,1080'],
    viewport: { width: 1920, height: 960 },
  };
}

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
 * detalle ya está a la vista, no hace falta tocarlo. Si es un enlace a otra
 * página (así está en la ficha: va a «…/perfil-afip/»), esa página se abre en
 * una pestaña aparte y se lee de ahí. Si no aparece, deja una captura de lo
 * que se veía (deuda_diagnostico.png/.html) en la carpeta del cliente.
 */
export async function capturarDeuda(page: Page, rutaPng: string): Promise<string> {
  let donde: Page = page;

  const enlace = await enlaceComposicion(page);
  if (enlace) {
    // Pestaña aparte: la ficha queda abierta como estaba para el resto del reporte.
    const pestania = await page.context().newPage();
    donde = pestania;
    try {
      await pestania.goto(enlace, { waitUntil: 'domcontentloaded' });
    } catch (e) {
      await ignorar(() => pestania.close());
      throw new Error(`no abrió la página de la composición de la deuda (${(e as Error).message.split('\n')[0]})`);
    }
    await esperar(pestania, 2000);
    await abrirSeccionPago(pestania);
  } else if (!(await ignorar(() => page.locator('#mostrar_estructura_deuda').isVisible()))) {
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
    if (!disparador) {
      const captura = await guardarDiagnosticoDeuda(page, rutaPng);
      throw new Error(`no encontré el botón «Composición deuda» en la ficha${captura ? ` (captura en ${captura})` : ''}`);
    }

    await ignorar(() => disparador!.scrollIntoViewIfNeeded());
    // Por si el detalle se abre en una pestaña nueva.
    const pestania = page.context().waitForEvent('page', { timeout: 2500 }).catch(() => null);
    await disparador.click({ force: true, timeout: 5000 });
    const nueva = await pestania;
    if (nueva) {
      await ignorar(() => nueva.waitForLoadState('domcontentloaded'));
      donde = nueva;
    }
    await esperar(donde, 1000);
    await donde.keyboard.press('PageDown');
    await esperar(donde, 500);
    await donde.keyboard.press('End');
  }

  try {
    const cartel = donde.getByText('Cargando', { exact: false }).first();
    await cartel.waitFor({ state: 'visible', timeout: 3000 });
    await cartel.waitFor({ state: 'hidden', timeout: 15000 });
  } catch {
    await esperar(donde, 1500);
  }

  try {
    // El detalle puede venir en #mostrar_estructura_deuda, en otra caja (a veces
    // un modal) o en un iframe: se reconoce por lo que muestra.
    const area = await localizarDetalleDeuda(donde);
    if (!area) {
      const captura = await guardarDiagnosticoDeuda(donde, rutaPng);
      throw new Error(`la composición de la deuda no apareció en pantalla${captura ? ` (captura de lo que se veía en ${captura})` : ''}`);
    }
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
      await esperar(donde, 800);
      await area.screenshot({ path: rutaPng });
    });
    return texto;
  } finally {
    if (donde !== page) await ignorar(() => donde.close());
  }
}

/**
 * Espera (hasta ~20 s) a que el detalle de la deuda esté a la vista y devuelve
 * su caja: la más chica que muestra «Deuda total» y los períodos («Mes 11/2026»
 * o, si no hay, «Períodos adeudados»). Busca también dentro de los iframes.
 */
async function localizarDetalleDeuda(page: Page): Promise<Locator | null> {
  const marca = 'data-bot-deuda';
  const limite = Date.now() + 20000;
  while (Date.now() < limite) {
    // En «Perfil ARCA», la tarjeta entera (título, saldo a favor y períodos); si no, la caja conocida.
    for (const selector of ['#card_deuda_monotributo', '#mostrar_estructura_deuda']) {
      const conocida = page.locator(selector).first();
      if (await ignorar(() => conocida.isVisible())) {
        const t = (await ignorar(() => conocida.innerText())) ?? '';
        if (/\d{2}\/\d{4}/.test(t) && /deuda\s*total/i.test(t)) return conocida;
      }
    }
    for (const frame of page.frames()) {
      const hallada = await ignorar(() =>
        // Sin funciones con nombre adentro: tsx les agrega __name y en la página no existe.
        frame.evaluate((marca) => {
          document.querySelectorAll(`[${marca}]`).forEach((x) => x.removeAttribute(marca));
          let conMeses: HTMLElement | null = null;
          let largoMeses = Infinity;
          let conRotulo: HTMLElement | null = null;
          let largoRotulo = Infinity;
          for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
            const t = el.innerText ?? '';
            if (t.length >= largoRotulo && t.length >= largoMeses) continue;
            if (!/deuda\s*total/i.test(t)) continue;
            const caja = el.getBoundingClientRect();
            if (!caja.width || !caja.height) continue;
            if (/\d{2}\/\d{4}/.test(t) && t.length < largoMeses) {
              conMeses = el;
              largoMeses = t.length;
            }
            if (/per[ií]odos?\s+adeudados?/i.test(t) && t.length < largoRotulo) {
              conRotulo = el;
              largoRotulo = t.length;
            }
          }
          const elegido = conMeses ?? conRotulo;
          if (!elegido) return false;
          elegido.setAttribute(marca, '1');
          return true;
        }, marca),
      );
      if (hallada) return frame.locator(`[${marca}]`).first();
    }
    await esperar(page, 700);
  }
  return null;
}

/**
 * En «Perfil ARCA» la composición de la deuda está en la sección «Pago
 * monotributo», oculta hasta tocarla en el menú de la derecha. Si el menú no
 * responde, se muestra el panel directamente (ya viene cargado en la página).
 */
async function abrirSeccionPago(page: Page): Promise<void> {
  const boton = page.locator('#menu_pagar, [data-seccion="pago"]').first();
  if ((await ignorar(() => boton.count())) ?? 0) {
    await ignorar(() => boton.click({ timeout: 5000 }));
    await esperar(page, 1500);
  }
  await ignorar(() =>
    page.evaluate(() => {
      const panel = document.querySelector<HTMLElement>('[data-panel="pago"]');
      if (panel?.hidden) panel.hidden = false;
    }),
  );
}

/** La dirección a la que lleva «Composición deuda», si es un enlace a otra página. */
async function enlaceComposicion(page: Page): Promise<string | null> {
  const url = await ignorar(() =>
    page.evaluate(() => {
      const enlaces = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]'));
      for (const a of enlaces) {
        const esEse =
          a.id === 'card_deuda_redirigir_deuda' ||
          a.dataset.accion === 'situacion-composicion' ||
          /composici[oó]n\s*(de\s*(la\s*)?)?deuda/i.test(a.textContent ?? '');
        const href = a.getAttribute('href') ?? '';
        if (esEse && href && href !== '#' && !href.startsWith('javascript')) return a.href;
      }
      return null;
    }),
  );
  return url ?? null;
}

/** Guarda lo que se ve (captura y HTML) junto al reporte del cliente. Devuelve la ruta de la captura. */
async function guardarDiagnosticoDeuda(page: Page, rutaPng: string): Promise<string | null> {
  const carpeta = dirname(rutaPng);
  const png = join(carpeta, 'deuda_diagnostico.png');
  const ok = await ignorar(async () => {
    await page.screenshot({ path: png, fullPage: true });
    await writeFile(join(carpeta, 'deuda_diagnostico.html'), await page.content(), 'utf-8');
    return true;
  });
  return ok ? png : null;
}

/**
 * Deja la «Facturación acumulada» en «Publicada»: toca el texto «Publicada» del
 * interruptor (selecciona, no alterna). Si no está, guarda un diagnóstico.
 */
async function asegurarPublicada(page: Page, carpetaCliente: string): Promise<void> {
  const ok = await ignorar(() =>
    page.evaluate(() => {
      const els = Array.from(document.querySelectorAll<HTMLElement>('span, label, button, a, div'));
      const pub = els.find((e) => /^\s*publicada\s*$/i.test(e.innerText ?? '') && e.children.length === 0);
      if (!pub) return false;
      pub.click();
      // Si el interruptor es un checkbox, «Publicada» es el lado izquierdo (sin tildar).
      const caja = pub.parentElement?.querySelector<HTMLInputElement>('input[type=checkbox]');
      if (caja?.checked) caja.click();
      return true;
    }),
  );
  await esperar(page, 1200);
  if (!ok) {
    log('⚠ No encontré el interruptor «Publicada». Guardé situacion_diagnostico.html.');
    await ignorar(async () =>
      writeFile(join(carpetaCliente, 'situacion_diagnostico.html'), await page.locator('#area_exportar_reporte').evaluate((n) => n.outerHTML), 'utf-8'),
    );
  }
}

/** Cuánto está llena la barra de «Facturación acumulada» de Acont (0 a 1), tal como se ve. */
async function leerBarraFacturacion(page: Page): Promise<number | null> {
  return (
    (await ignorar(() =>
      page.evaluate(() => {
        const titulos = Array.from(document.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,p,span,div'));
        const t = titulos.find((e) => e.children.length === 0 && /^\s*facturaci[oó]n acumulada\s*$/i.test(e.innerText ?? ''));
        let card: HTMLElement | null = t ?? null;
        while (card && !/acumulado/i.test(card.innerText ?? '')) card = card.parentElement;
        if (!card) return null;
        for (const el of Array.from(card.querySelectorAll<HTMLElement>('*'))) {
          const r = el.getBoundingClientRect();
          const padre = el.parentElement?.getBoundingClientRect();
          if (!padre || r.height < 3 || r.height > 24 || padre.width < 100) continue;
          const fondo = getComputedStyle(el).backgroundColor;
          if (!fondo || fondo === 'rgba(0, 0, 0, 0)' || fondo === 'transparent') continue;
          if (r.width >= padre.width - 1 && el.children.length) continue; // la pista, no el relleno
          if (Math.abs(padre.height - r.height) > 4) continue;
          return Math.min(1, Math.max(0, r.width / padre.width));
        }
        return null;
      }),
    )) ?? null
  );
}

/** true si el gráfico de facturación está en «Por Fecha» (el interruptor sin marcar). */
/** Botón «Anual» del gráfico activo (Acont le pone la clase «activo»). */
async function anualActivo(page: Page): Promise<boolean> {
  const r = await ignorar(() =>
    page.locator('#btn_graph_3').evaluate((e) => e.classList.contains('activo') || !e.classList.contains('inactivo'), undefined, { timeout: 2000 }),
  );
  return r === true;
}

/** El gráfico está en «Anual» y en «Por Fecha», según los propios controles de Acont. */
async function graficoAnualPorFecha(page: Page): Promise<boolean> {
  return (await esPorFecha(page)) && (await anualActivo(page));
}

async function esPorFecha(page: Page): Promise<boolean> {
  // Mira el interruptor visible (puede haber más de uno en la página) y el texto activo.
  const r = await ignorar(() =>
    page.evaluate(() => {
      const visibles = Array.from(document.querySelectorAll<HTMLInputElement>('#toggleView_grafico, input[id^="toggleView_grafico"]')).filter(
        (e) => (e.closest('label') ?? e).getClientRects().length > 0,
      );
      const t = visibles[0] ?? document.querySelector<HTMLInputElement>('#toggleView_grafico');
      if (!t) return null;
      const izq = document.querySelector('#switchIzq_grafico');
      return !t.checked || !!izq?.classList.contains('texto-activo');
    }),
  );
  return r === true;
}

/** Deja el gráfico en «Por Fecha» (nunca «Devengada»): prueba varias formas y verifica cada una. */
async function asegurarPorFecha(page: Page): Promise<void> {
  const intentos: [string, () => Promise<unknown>][] = [
    ['clic en «Por Fecha»', () => page.locator('#switchIzq_grafico').click({ timeout: 3000 })],
    ['función de Acont', () => page.evaluate('seleccionarAnalisisGrafico(false)')],
    ['clic en el interruptor', () => page.locator('#slider_new_round_analisis, #toggleView_grafico').first().click({ timeout: 3000, force: true })],
    [
      'interruptor por código',
      () =>
        page.evaluate(() => {
          const t = document.querySelector<HTMLInputElement>('#toggleView_grafico');
          if (!t) return;
          t.checked = false;
          t.dispatchEvent(new Event('change', { bubbles: true }));
          const w = window as unknown as { cambiarAnalisisGrafico?: () => void };
          w.cambiarAnalisisGrafico?.();
        }),
    ],
  ];
  for (let vuelta = 0; vuelta < 2; vuelta++) {
    for (const [nombre, hacer] of intentos) {
      if (await esPorFecha(page)) return;
      await ignorar(hacer);
      await ignorar(() => page.waitForLoadState('networkidle', { timeout: 5000 }));
      await esperar(page, 2000);
      if (await esPorFecha(page)) {
        log(`Gráfico en «Por Fecha» (${nombre}).`);
        return;
      }
    }
  }
}

/** Cuántos meses muestra ahora el gráfico de facturación (el Chart.js con «Emitida» de más meses). */
async function mesesDelGrafico(page: Page): Promise<number> {
  return (
    (await ignorar(() =>
      page.evaluate(() => {
        type Instancia = { canvas?: HTMLCanvasElement; data?: { labels?: unknown[]; datasets?: { label?: string }[] } };
        const C = (window as unknown as { Chart?: { instances?: Record<string, Instancia> | Instancia[] } }).Chart;
        const todas: Instancia[] = C?.instances ? Object.values(C.instances) : [];
        const conEmitida = todas.filter((c) => c.data?.datasets?.some((d) => /emitid/i.test(d.label ?? '')));
        return Math.max(0, ...(conEmitida.length ? conEmitida : todas).map((c) => c.data?.labels?.length ?? 0));
      }),
    )) ?? 0
  );
}

/**
 * Pasa el gráfico de facturación a la vista «Anual» (Acont lo abre en el semestre actual).
 * Prueba cada cosa que diga «Anual» (botón, pestaña, fila de la tabla de semestres…) y se
 * queda con la que deja el gráfico en 12 meses. Si ninguna lo logra, guarda un diagnóstico.
 */
async function elegirAnual(page: Page, carpetaCliente: string): Promise<void> {
  if (await anualActivo(page)) return;
  // La función de Acont del botón «Anual» (btn_graph_3), varias veces por si tarda.
  for (let i = 0; i < 3; i++) {
    await ignorar(() => page.evaluate('crear_grafico_v2(3)'));
    await esperar(page, 1500 + i * 1000);
    if (await anualActivo(page)) return;
  }

  // Marca los candidatos dentro de la página: primero los del área del gráfico, después el resto.
  const total =
    (await ignorar(() =>
      page.evaluate(() => {
        const area = document.querySelector('#area_graficos_h');
        const anual = /^\s*anual\s*$/i;
        const vistos = new Set<Element>();
        const lista: Element[] = [];
        const sumar = (raiz: ParentNode) => {
          for (const el of Array.from(raiz.querySelectorAll<HTMLElement>('*'))) {
            if (!anual.test(el.innerText ?? el.textContent ?? '')) continue;
            if (Array.from(el.children).some((h) => anual.test((h as HTMLElement).innerText ?? ''))) continue; // el más chico
            const clicable = el.closest('button, a, [role="tab"], [role="button"], [onclick], label, li, tr, .btn') ?? el;
            // Nunca un enlace que lleve a otra página.
            const href = clicable.getAttribute('href');
            if (href && href !== '#' && !href.startsWith('javascript')) continue;
            for (const x of [clicable, el]) {
              if (!vistos.has(x)) {
                vistos.add(x);
                lista.push(x);
              }
            }
          }
        };
        if (area) sumar(area);
        sumar(document);
        lista.slice(0, 10).forEach((el, i) => el.setAttribute('data-bot-anual', String(i)));
        return Math.min(lista.length, 10);
      }),
    )) ?? 0;

  for (let i = 0; i < total; i++) {
    const c = page.locator(`[data-bot-anual="${i}"]`);
    await ignorar(() => c.scrollIntoViewIfNeeded({ timeout: 2000 }));
    // Click normal (dispara los eventos como una persona); si no se puede, forzado.
    const ok =
      (await ignorar(async () => (await c.click({ timeout: 3000 }), true))) ??
      (await ignorar(async () => (await c.click({ force: true, timeout: 3000 }), true)));
    if (!ok) continue;
    await esperar(page, 1800);
    if (await anualActivo(page)) return;
  }

  const meses = await mesesDelGrafico(page);
  log(`⚠ No pude pasar el gráfico a «Anual» (muestra ${meses} meses). Guardé un diagnóstico en grafico_diagnostico.html.`);
  await ignorar(async () => {
    const info = await page.evaluate(() => {
      type Instancia = { canvas?: HTMLCanvasElement; data?: { labels?: unknown[]; datasets?: { label?: string }[] } };
      const C = (window as unknown as { Chart?: { instances?: Record<string, Instancia> | Instancia[] } }).Chart;
      const todas: Instancia[] = C?.instances ? Object.values(C.instances) : [];
      const graficos = todas.map((c) => ({ canvas: c.canvas?.id ?? '', labels: c.data?.labels ?? [], series: c.data?.datasets?.map((d) => d.label) ?? [] }));
      const area = document.querySelector('#area_graficos_h');
      return { graficos, html: (area?.parentElement ?? area)?.outerHTML ?? '' };
    });
    await writeFile(
      join(carpetaCliente, 'grafico_diagnostico.html'),
      `<!-- Gráficos encontrados:\n${JSON.stringify(info.graficos, null, 1).replace(/--/g, '- -')}\n-->\n${info.html}`,
      'utf-8',
    );
  });
}

/**
 * Los valores mes a mes del gráfico de facturación, leídos del Chart.js de la
 * página (los mismos números que dibuja Acont). Vacío si no se pueden leer.
 */
async function leerGraficoMensual(page: Page): Promise<Pick<DatosGrafico, 'meses' | 'series' | 'escala' | 'imagen'>> {
  const datos = await ignorar(() =>
    page.evaluate(() => {
      type Instancia = { canvas?: HTMLCanvasElement; data?: { labels?: unknown[]; datasets?: { label?: string; data?: unknown[] }[] } };
      const C = (window as unknown as { Chart?: { instances?: Record<string, Instancia> | Instancia[] } }).Chart;
      const todas: Instancia[] = C?.instances ? Object.values(C.instances) : [];
      const visibles = todas.filter((c) => c.data?.datasets?.length && c.data.labels?.length);
      const enArea = visibles.filter((c) => c.canvas?.closest('#area_graficos_h'));
      const lista = enArea.length ? enArea : visibles;
      // Entre las que tienen «Emitida» (si no hay, todas), la de más meses: la anual.
      const conEmitida = lista.filter((c) => c.data!.datasets!.some((d) => /emitid/i.test(d.label ?? '')));
      const elegida = (conEmitida.length ? conEmitida : lista).sort((a, b) => b.data!.labels!.length - a.data!.labels!.length)[0];
      if (!elegida) return null;
      const num = (v: unknown) => {
        const n = typeof v === 'number' ? v : typeof v === 'object' && v && 'y' in v ? Number((v as { y: unknown }).y) : Number(v);
        return Number.isFinite(n) ? n : 0;
      };
      // La escala que dibujó Acont (eje Y): tope y separación de las líneas.
      // Tamaño fijo, como en pantalla de Acont: con un canvas chico Chart.js saltea
      // marcas del eje (2.000.000 en vez de 1.000.000) y achica todo.
      const ch = elegida as unknown as { resize?: (w?: number, h?: number) => void; update?: (m?: string) => void; options?: { animation?: unknown; maintainAspectRatio?: boolean } };
      if (ch.options) {
        ch.options.animation = false;
        ch.options.maintainAspectRatio = false;
      }
      try {
        const cont = elegida.canvas?.parentElement;
        if (cont) {
          cont.style.width = '1000px';
          cont.style.height = '520px';
        }
        ch.resize?.(1000, 520);
        ch.update?.('none');
      } catch {
        // Si no se puede, queda el tamaño de la página.
      }
      const ejes = (elegida as unknown as { scales?: Record<string, { axis?: string; id?: string; max?: number; ticks?: { value?: number }[]; ticksAsNumbers?: number[] }> }).scales ?? {};
      const ejeY = Object.values(ejes).find((e) => e.axis === 'y' || /^y/i.test(e.id ?? ''));
      const marcas = (ejeY?.ticksAsNumbers ?? ejeY?.ticks?.map((t) => Number(t.value)) ?? []).filter(Number.isFinite).sort((a, b) => a - b);
      const escala = ejeY && Number(ejeY.max) > 0 && marcas.length > 1 ? { tope: Number(ejeY.max), paso: marcas[1] - marcas[0] } : undefined;
      // La imagen del propio gráfico de Acont (idéntica a lo que se ve en la página).
      let imagen: string | undefined;
      try {
        const cv = elegida.canvas;
        if (cv && cv.width > 0) {
          // Fondo blanco: el canvas es transparente.
          const copia = document.createElement('canvas');
          copia.width = cv.width;
          copia.height = cv.height;
          const ctx = copia.getContext('2d')!;
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, copia.width, copia.height);
          ctx.drawImage(cv, 0, 0);
          imagen = copia.toDataURL('image/png');
        }
      } catch {
        imagen = undefined;
      }
      return {
        imagen,
        escala,
        meses: elegida.data!.labels!.map((l) => (Array.isArray(l) ? l.join(' ') : String(l))),
        series: elegida.data!.datasets!.map((d) => {
          const x = d as { backgroundColor?: unknown; stack?: unknown; hidden?: boolean };
          const color = Array.isArray(x.backgroundColor) ? x.backgroundColor[0] : x.backgroundColor;
          return {
            nombre: d.label ?? '',
            valores: (d.data ?? []).map(num),
            color: typeof color === 'string' ? color : undefined,
            pila: x.stack != null ? String(x.stack) : undefined,
          };
        }),
      };
    }),
  );
  return datos ?? { meses: [], series: [] };
}

interface TextosFicha {
  textoSituacion: string;
  textoGrafico: string;
  mensual: Pick<DatosGrafico, 'meses' | 'series' | 'escala' | 'imagen'>;
  textoComposicion: string;
  limites: Record<string, number>;
  barraPublicada: number | null;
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
    trabajos.push({ archivo: 'estado', html: htmlSituacion(sit, enc, t.limites, t.barraPublicada), ruta: temporal('estado') });
  } else faltan.push('situación');

  const graf: DatosGrafico = { semestres: leerSemestres(t.textoGrafico), ...t.mensual };
  if (!t.textoGrafico) {
    // Gráfico descartado (no quedó en Anual + Por Fecha): no hay panel ni captura.
  } else if (graf.series.length && graf.meses.length) {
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
  /** Tope de facturación de cada categoría (tabla «+ Info Categorías»), para la barra. */
  const limites: Record<string, number> = {};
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
  // Queda en el cliente (con la actividad: «Servicios» o venta de bienes) para
  // verla en Clientes sin abrir el reporte.
  const actividad = await ignorar(() =>
    page.evaluate(() => {
      const cartel = document.querySelector('[data-campo="categoria"]')?.getAttribute('title')?.trim();
      if (cartel) return cartel;
      const info = JSON.parse(document.querySelector('#info')?.textContent || '{}');
      return String(info?.monotributo?.concepto_venta ?? '').trim() || null;
    }),
  );
  await ignorar(() => guardarCategoria(cliente.cuit, categoriaStr, actividad));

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

    for (const f of await page.locator('#tabla_categorias_exportar tr').all()) {
      const celdas = await f.locator('td').allTextContents();
      const letra = (celdas[0] ?? '').trim().toUpperCase();
      const tope = montoANumero((celdas[1] ?? '').trim());
      if (/^[A-K]$/.test(letra) && tope != null) limites[letra] = tope;
    }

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

  // CAPTURA 1: ESTADO — siempre en «Publicada» (nunca «Proyectada»).
  await asegurarPublicada(page, carpetaCliente);
  await ignorar(() =>
    page.locator('#imprimir_reporte').evaluate((n) => ((n as HTMLElement).style.display = 'none')),
  );
  const areaExportar = page.locator('#area_exportar_reporte');
  await areaExportar.waitFor({ state: 'attached' });
  await areaExportar.screenshot({ path: ruta('estado') });
  const textoSituacion = (await ignorar(() => areaExportar.innerText())) ?? '';
  const barraPublicada = await leerBarraFacturacion(page);

  // Lo que no salió de las lecturas sueltas (límite, riesgo, margen) se completa
  // con el texto de la ficha, el mismo con el que se dibuja el panel de situación.
  {
    const sit = leerSituacion(textoSituacion);
    const fact = sit.facturacion;
    const letra = categoriaStr.replace(/Categor[ií]a/i, '').trim().toUpperCase();
    const acumulado = montoANumero(fact.acumulado);
    if (!(valFacturado > 0) && fact.acumulado && acumulado) {
      facturadoStr = fact.acumulado.replace(/,\d+$/, '');
      valFacturado = acumulado;
    }
    if (/^\[/.test(riesgoStr) && sit.recategorizacion.riesgo) riesgoStr = sit.recategorizacion.riesgo.replace(/^riesgo\s+/i, '');

    // Margen dentro de SU categoría: «Dentro de los márgenes de la cat. X / Aún queda por
    // facturar $ …» o «Aún se puede facturar $ … antes de pasar el límite de la Cat. X».
    const queda =
      fact.dentro?.categoria === letra ? montoANumero(fact.dentro.queda) : fact.aunPuede?.categoria === letra ? montoANumero(fact.aunPuede.monto) : null;
    const tope = limites[letra] ?? (queda != null && valFacturado > 0 ? valFacturado + queda : null);
    if (/^\[/.test(limiteStr) && tope) limiteStr = formatearPesos(tope);
    if (!textoMargen) {
      const margen = queda ?? (tope && valFacturado > 0 ? tope - valFacturado : null);
      if (fact.excedido?.categoria === letra || (margen != null && margen <= 0)) {
        textoMargen = 'Actualmente, ha superado el límite de su categoría.';
      } else if (margen != null) {
        textoMargen = `Actualmente, dispone de un margen aproximado de <strong>${formatearPesos(margen)}</strong> para facturar antes de alcanzar el límite de su categoría.`;
      }
    }
  }

  // CAPTURA 2: GRÁFICO — «Por Fecha» primero y después «Anual» (al revés vuelve al semestre).
  await ignorar(() => page.locator('#pestana_facturacion').click({ timeout: 3000 }));
  await asegurarPorFecha(page);
  await ignorar(() => page.evaluate('crear_grafico_v2(3)'));
  await esperar(page, 1500);
  // Siempre el año completo: Acont abre el gráfico en el semestre actual.
  await elegirAnual(page, carpetaCliente);
  // Cambiar de vista puede devolverlo a «Devengada»: se revisa y, si hace falta, se vuelve a «Anual».
  for (let i = 0; i < 3 && !(await graficoAnualPorFecha(page)); i++) {
    await asegurarPorFecha(page);
    if (!(await anualActivo(page))) {
      await ignorar(() => page.locator('#btn_graph_3').click({ timeout: 3000 }));
      await esperar(page, 1500);
      if (!(await anualActivo(page))) await elegirAnual(page, carpetaCliente);
    }
  }
  // Solo vale «Anual» + «Por Fecha»: si no se logró, el reporte sale sin gráfico.
  const graficoValido = await graficoAnualPorFecha(page);
  const areaGrafico = page.locator('#area_graficos_h');
  let textoGrafico = '';
  let mensual: Pick<DatosGrafico, 'meses' | 'series' | 'escala' | 'imagen'> = { meses: [], series: [] };
  if (graficoValido) {
    await areaGrafico.waitFor({ state: 'attached' });
    await areaGrafico.screenshot({ path: ruta('grafico') });
    textoGrafico = (await ignorar(() => areaGrafico.innerText())) ?? '';
    await esperar(page, 1000); // que termine la animación de Chart.js antes de copiar la imagen
    mensual = await leerGraficoMensual(page);
  } else {
    await ignorar(() => rm(ruta('grafico'), { force: true }));
    const porFecha = await esPorFecha(page);
    const anual = await anualActivo(page);
    await ignorar(async () => writeFile(join(carpetaCliente, 'grafico_diagnostico.html'), (await page.locator('#area_graficos_h').evaluate((e) => (e.parentElement ?? e).outerHTML)) ?? '', 'utf-8'));
    const msg = `No pude dejar el gráfico de facturación en «Anual» y «Por Fecha» (${porFecha ? '' : 'quedó en Devengada'}${!porFecha && !anual ? ', ' : ''}${anual ? '' : 'no quedó en Anual'}): el reporte va sin gráfico.`;
    avisos.push(msg);
    log(`⚠ ${cliente.nombre}: ${msg}`);
  }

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
  await armarPaneles(page, cliente, ruta, { textoSituacion, textoGrafico, mensual, textoComposicion, limites, barraPublicada }, avisos);

  // ARMADO DEL MAIL (.eml, se abre como borrador en Outlook)
  let emailDestino = (cliente.email ?? '').trim();
  if (!emailDestino || !emailDestino.includes('@')) emailDestino = EMAIL_SIN_MAIL;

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
      conImagenGrafico: existsSync(ruta('grafico')),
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
    de: gmailUsuario(),
    para: emailDestino,
    cc: emailDestino.toLowerCase() === EMAIL_CC.toLowerCase() ? '' : EMAIL_CC,
    asunto: `Reporte del estado del monotributo ${mesEspanol()} - ${cliente.nombre}`,
    html,
    imagenes,
  });
  await writeFile(ruta('mail'), eml, 'utf-8');

  const asunto = `Reporte del estado del monotributo ${mesEspanol()} - ${cliente.nombre}`;
  const datosMail: DatosMail = {
    de: gmailUsuario(),
    para: emailDestino,
    cc: emailDestino.toLowerCase() === EMAIL_CC.toLowerCase() ? '' : EMAIL_CC,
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
let cancelado = false;
let contextoActual: { close(): Promise<void> } | null = null;

/** Frena el reporte en curso: cierra el Chrome del bot y no sigue con los demás clientes. */
export async function cancelarProceso(): Promise<void> {
  if (proceso.estado !== 'corriendo') throw new Error('No hay ningún reporte en curso.');
  cancelado = true;
  log('Cancelando el reporte...');
  await ignorar(() => contextoActual!.close());
}

/** true mientras «Traer de Acont» usa el Chrome del bot (comparte perfil con los reportes). */
let traendoClientes = false;

/** Crea el borrador del cliente; si falla, lo deja anotado y sigue con el siguiente. */
let prepBorradores: PreparacionBorradores | null = null;

async function borradorDe(r: ResultadoCliente, prep: PreparacionBorradores): Promise<void> {
  try {
    r.borrador = await borradorConPreparacion(proceso, r.cuit, prep);
    log(`✉ Borrador de ${r.nombre} en ${r.borrador.casilla}${r.borrador.prueba ? ' (modo prueba)' : ''} · id ${r.borrador.id}`);
  } catch (e) {
    const msg = (e as Error).message;
    r.borrador = { id: '', casilla: prep.config.operador, cuando: new Date().toISOString(), error: msg };
    log(`✖ No se pudo crear el borrador de ${r.nombre}: ${msg}`);
  }
}

export function iniciarProceso(opts: OpcionesProceso): void {
  if (proceso.estado === 'corriendo') {
    throw new Error('Ya hay un procesamiento en curso.');
  }
  if (traendoClientes) {
    throw new Error('Se están trayendo los clientes de Acont: esperá a que termine.');
  }
  cancelado = false;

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
    borradores: undefined,
  } satisfies Proceso);

  void ejecutar(opts);
}

async function ejecutar(opts: OpcionesProceso) {
  const carpeta = join(CARPETA_SALIDA_DEFAULT, proceso.id!);
  try {
    await mkdir(carpeta, { recursive: true });
    await persistir();

    log('Abriendo Chrome...');
    // Si quedó abierto el Chrome de subir a Gmail (mismo perfil), se cierra antes.
    if (ventanaDeLoginAbierta()) throw new Error('Cerrá la ventana de Chrome para iniciar sesión en Google y volvé a generar los reportes.');
    await cerrarChromeGmail();
    const contexto = await chromium.launchPersistentContext(CARPETA_PERFIL_BOT, {
      channel: 'chrome',
      headless: false,
      slowMo: 500,
      ...ventanaBot(),
      // Sin la barra «Un software de prueba automatizado está controlando Chrome»
      ignoreDefaultArgs: ['--enable-automation'],
    });
    // tsx (esbuild con keepNames) envuelve las funciones con `__name(...)`; las que mandamos a
    // page.evaluate corren dentro de Chrome, donde ese helper no existe. Lo definimos en cada página.
    contextoActual = contexto;
    await contexto.addInitScript('globalThis.__name = globalThis.__name || ((fn) => fn);');

    try {
      const page = contexto.pages()[0] ?? (await contexto.newPage());
      if (process.env['BOT_VISIBLE'] === '1') await ignorar(() => page.bringToFront());
      // Evita cuelgues largos si la plataforma tarda en cargar
      page.setDefaultTimeout(12000);

      await iniciarSesion(page, opts.cuitEstudio, opts.password);

      // Borradores de Gmail: si la casilla elegida está conectada, cada reporte queda en «Borradores».
      prepBorradores = null;
      const sinBorradores = await motivoSinBorradores().catch((e: Error) => e.message);
      if (sinBorradores) {
        log(`Gmail: los borradores no se crean solos (${sinBorradores}); se pueden subir después desde Ejecuciones.`);
      } else {
        try {
          prepBorradores = await prepararBorradores();
          const c = prepBorradores.config;
          log(`Gmail: conectado a ${c.operador}; cada reporte queda en sus Borradores, De ${c.remitente}${prepBorradores.prueba ? ' (modo prueba: Para tu casilla)' : ''}.`);
          if (c.aviso) log(`⚠ ${c.aviso}`);
        } catch (e) {
          log(`Gmail: los borradores no se crean solos (${(e as Error).message}).`);
        }
      }

      for (const cliente of opts.clientes) {
        if (cancelado) break;
        proceso.actual = cliente.nombre;
        log(`Procesando ${cliente.nombre} (${cliente.cuit})...`);
        // Cada cliente en una pestaña nueva: así no arrastra el estado del gráfico
        // (Por Fecha / Devengada, semestre) ni elementos de la ficha anterior.
        const pagCliente = await contexto.newPage();
        pagCliente.setDefaultTimeout(12000);
        if (process.env['BOT_VISIBLE'] === '1') await ignorar(() => pagCliente.bringToFront());
        try {
          const r = await procesarCliente(cliente, carpeta, pagCliente);
          proceso.resultados.push(r);
          log(r.avisos ? `✔ Reporte listo para ${cliente.nombre} (con avisos)` : `✔ Reporte listo para ${cliente.nombre}`);
          if (prepBorradores) await borradorDe(r, prepBorradores);
        } catch (e) {
          if (cancelado) break;
          const msg = (e as Error).message;
          proceso.resultados.push({ cuit: cliente.cuit, nombre: cliente.nombre, ok: false, error: msg });
          log(`✖ Error con ${cliente.nombre}: ${msg}`);
        } finally {
          await ignorar(() => pagCliente.close());
        }
        proceso.procesados++;
        await persistir();
      }
    } finally {
      await ignorar(() => contexto.close());
    }

    if (prepBorradores) {
      const b = (proceso.borradores = resumirBorradores(prepBorradores, proceso.resultados));
      log(`Gmail: ${b.creados.length} borrador(es) en ${b.cuenta} (De ${b.grupoActivo ? 'el grupo' : 'la casilla del operador'})${b.errores.length ? `, ${b.errores.length} con error` : ''}.`);
    }

    const ok = proceso.resultados.filter((r) => r.ok).length;
    if (cancelado) {
      log(`⏹ Reporte cancelado: ${ok} de ${proceso.total} reporte(s) alcanzaron a generarse.`);
      proceso.estado = 'cancelado';
      return;
    }
    log(`Proceso terminado: ${ok} de ${proceso.total} reporte(s) generados.`);
    proceso.estado = 'terminado';
  } catch (e) {
    const msg = (e as Error).message;
    if (cancelado) {
      log('⏹ Reporte cancelado.');
      proceso.estado = 'cancelado';
      return;
    }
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
// Traer todos los clientes desde Gestión Clientes
// ---------------------------------------------------------------------------

export interface ClienteDeAcont {
  nombre: string;
  cuit: string;
  url_ficha?: string;
  categoria?: string;
  actividad?: string;
}

/** Lee las tarjetas visibles de Gestión Clientes (las que tienen «Ver ficha»). */
async function leerTarjetasClientes(page: Page): Promise<ClienteDeAcont[]> {
  return page.evaluate(() => {
    const botones = Array.from(document.querySelectorAll('a, button, [role="button"], [onclick]')).filter(
      (e) => /^\s*ver\s+ficha\b/i.test(e.textContent ?? '') && !e.querySelector('a, button'),
    );
    const tarjetaDe = (el: Element): HTMLElement | null => {
      let tarjeta: Element | null = null;
      for (let n: Element | null = el, i = 0; n && i < 10; i++, n = n.parentElement) {
        if (botones.filter((b) => n!.contains(b)).length > 1) break;
        tarjeta = n;
      }
      return tarjeta as HTMLElement | null;
    };
    const salida: { nombre: string; cuit: string; url_ficha?: string; categoria?: string; actividad?: string }[] = [];
    for (const b of botones) {
      const t = tarjetaDe(b);
      const texto = t?.innerText ?? t?.textContent ?? '';
      const m = texto.match(/\b(\d{2})-?(\d{8})-?(\d)\b/);
      if (!m) continue;
      const cuit = m[1] + m[2] + m[3];
      const nombre =
        texto
          .split('\n')
          .map((l) => l.trim())
          .find((l) => /[a-záéíóúñ]{2}/i.test(l) && !/cuit|cuil|dni|ver ficha|categor|^\d/i.test(l) && l.length > 3) ?? '';
      const a = b.closest('a');
      const href = a?.getAttribute('href') ?? '';
      const url_ficha = a && href && href !== '#' && !href.startsWith('javascript') ? new URL(href, location.href).href : undefined;
      // «Categoría D», «Cat. D» o «D» suelto en una línea propia.
      const cat =
        texto.match(/\bcat(?:egor[ií]a)?\.?\s*:?\s*([A-K])\b/i)?.[1] ??
        texto.split('\n').map((l) => l.trim()).find((l) => /^[A-K]$/.test(l));
      const act = /servic/i.test(texto) ? 'Servicios' : /venta|bienes|comerc/i.test(texto) ? 'Venta de bienes' : undefined;
      salida.push({ nombre, cuit, url_ficha, categoria: cat?.toUpperCase(), actividad: act });
    }
    return salida;
  });
}

/**
 * Entra a Acont con la cuenta del estudio y devuelve todos los clientes de
 * Gestión Clientes (nombre, CUIT y ficha si es un enlace). Baja hasta el final
 * y recorre las páginas por si el listado se carga de a partes.
 */
export async function traerClientesAcont(cuitEstudio: string, password: string): Promise<ClienteDeAcont[]> {
  if (proceso.estado === 'corriendo') throw new Error('Hay un reporte en curso: esperá a que termine.');
  if (traendoClientes) throw new Error('Ya se están trayendo los clientes de Acont.');
  traendoClientes = true;
  try {
    return await traerClientesAcontSinBloqueo(cuitEstudio, password);
  } finally {
    traendoClientes = false;
  }
}

async function traerClientesAcontSinBloqueo(cuitEstudio: string, password: string): Promise<ClienteDeAcont[]> {
  const registrar = (m: string) => console.log(`[clientes Acont] ${m}`);
  if (ventanaDeLoginAbierta()) throw new Error('Cerrá la ventana de Chrome para iniciar sesión en Google y volvé a intentar.');
  await cerrarChromeGmail();
  const contexto = await chromium.launchPersistentContext(CARPETA_PERFIL_BOT, {
    channel: 'chrome',
    headless: false,
    ...ventanaBot(),
    ignoreDefaultArgs: ['--enable-automation'],
  });
  await contexto.addInitScript('globalThis.__name = globalThis.__name || ((fn) => fn);');
  try {
    const page = contexto.pages()[0] ?? (await contexto.newPage());
    page.setDefaultTimeout(12000);
    await iniciarSesion(page, cuitEstudio.replace(/\D/g, ''), password, registrar);
    if (!(await irAGestionClientes(page))) {
      throw new Error(`No pude entrar a «Gestión Clientes» de Acont (quedé en ${page.url()}).`);
    }
    await ignorar(() => page.waitForLoadState('networkidle', { timeout: 8000 }));
    await esperar(page, 1500);

    const todos = new Map<string, ClienteDeAcont>();
    const sumar = (lista: ClienteDeAcont[]) => {
      let nuevos = 0;
      for (const c of lista) {
        if (!todos.has(c.cuit)) nuevos++;
        const previo = todos.get(c.cuit);
        todos.set(c.cuit, { ...previo, ...c, nombre: c.nombre || previo?.nombre || '', url_ficha: c.url_ficha ?? previo?.url_ficha, categoria: c.categoria ?? previo?.categoria, actividad: c.actividad ?? previo?.actividad });
      }
      return nuevos;
    };

    for (let pagina = 0; pagina < 100; pagina++) {
      // Bajar hasta que no aparezcan más (listados que cargan al hacer scroll).
      for (let i = 0, quietos = 0; i < 60 && quietos < 3; i++) {
        const nuevos = sumar(await leerTarjetasClientes(page));
        quietos = nuevos ? 0 : quietos + 1;
        await ignorar(() =>
          page.evaluate(() => {
            window.scrollTo(0, document.body.scrollHeight);
            document.querySelectorAll('*').forEach((e) => {
              if (e.scrollHeight > e.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(e).overflowY)) e.scrollTop = e.scrollHeight;
            });
          }),
        );
        await esperar(page, 1000);
      }
      registrar(`${todos.size} clientes leídos.`);
      // ¿Hay página siguiente?
      const siguiente = page
        .locator('a, button, li')
        .filter({ hasText: /^\s*(siguiente|›|»|>|next)\s*$/i })
        .first();
      const habilitado = await ignorar(async () =>
        (await siguiente.isVisible({ timeout: 1500 })) &&
        !(await siguiente.evaluate((e) => e.hasAttribute('disabled') || /disabled/.test(e.className + ' ' + (e.parentElement?.className ?? '')))),
      );
      if (!habilitado) break;
      const antes = todos.size;
      await siguiente.click({ timeout: 4000 });
      await ignorar(() => page.waitForLoadState('networkidle', { timeout: 8000 }));
      await esperar(page, 1500);
      if (!sumar(await leerTarjetasClientes(page)) && todos.size === antes) break;
    }

    if (!todos.size) {
      const carpeta = join(CARPETA_SALIDA_DEFAULT, 'clientes-acont');
      await mkdir(carpeta, { recursive: true });
      await ignorar(() => page.screenshot({ path: join(carpeta, 'gestion-clientes.png'), fullPage: true }));
      await ignorar(async () => writeFile(join(carpeta, 'gestion-clientes.html'), await page.content(), 'utf-8'));
      throw new Error(`No pude leer clientes en Gestión Clientes. Dejé un diagnóstico en ${carpeta}.`);
    }
    return [...todos.values()].map((c) => ({ ...c, nombre: c.nombre || formatearCuit(c.cuit) }));
  } finally {
    await ignorar(() => contexto.close());
  }
}
