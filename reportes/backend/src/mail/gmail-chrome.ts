import { spawn, type ChildProcess } from 'node:child_process';
import { chromium, type BrowserContext, type Page } from 'playwright-core';
import { CARPETA_PERFIL_BOT, REMITENTE_GMAIL } from '../config';
import type { MailParaGmail } from '@shared/models';
import { rutaChrome } from '../sistema';

/**
 * Borrador en Gmail sin credenciales ni archivos: se usa el Chrome del bot
 * (mismo perfil, con la sesión de Gmail guardada). Abre el compose con
 * destinatario, copia y asunto, elige el remitente («De»), pega el mail con
 * las imágenes arriba de la firma y Gmail lo guarda solo en Borradores. La
 * primera vez, si no hay sesión, muestra la ventana para que entres a tu cuenta.
 *
 * Chrome queda abierto (oculto) un rato después de cada borrador: al subir
 * varios seguidos no se vuelve a abrir para cada uno.
 */

/** Cuánto queda abierto Chrome sin uso antes de cerrarlo. */
const CIERRE_INACTIVO_MS = 40_000;

let enUso: Promise<unknown> = Promise.resolve();
let abierto: { contexto: BrowserContext; page: Page } | null = null;
let temporizador: NodeJS.Timeout | null = null;

export interface ResultadoBorrador {
  /** Cosas que no salieron pero el borrador quedó guardado (ej. el remitente). */
  avisos: string[];
}

export function crearBorradorConChrome(m: MailParaGmail, ocupado: () => boolean): Promise<ResultadoBorrador> {
  // De a uno: el perfil de Chrome no se puede abrir dos veces.
  const tarea = enUso.catch(() => undefined).then(() => borrador(m, ocupado));
  enUso = tarea;
  return tarea;
}

/** Cierra el Chrome de Gmail si quedó abierto (antes de que el bot use el mismo perfil). */
export async function cerrarChromeGmail(): Promise<void> {
  await enUso.catch(() => undefined);
  await cerrar();
}

async function cerrar() {
  if (temporizador) clearTimeout(temporizador);
  temporizador = null;
  const a = abierto;
  abierto = null;
  await a?.contexto.close().catch(() => undefined);
}

function programarCierre() {
  if (temporizador) clearTimeout(temporizador);
  temporizador = setTimeout(() => {
    enUso = enUso.catch(() => undefined).then(cerrar);
  }, CIERRE_INACTIVO_MS);
}

const SELECTOR_CUERPO =
  'div[contenteditable="true"][role="textbox"], div[aria-label="Cuerpo del mensaje"], div[aria-label="Message Body"]';

async function abrir(visible = false): Promise<{ contexto: BrowserContext; page: Page }> {
  try {
    const contexto = await chromium.launchPersistentContext(CARPETA_PERFIL_BOT, {
      channel: 'chrome',
      headless: false,
      // Oculto: la ventana queda fuera de la pantalla.
      args: visible ? ['--start-maximized'] : ['--window-position=-32000,-32000', '--window-size=1280,900'],
      viewport: visible ? null : { width: 1280, height: 900 },
      ignoreDefaultArgs: ['--enable-automation'],
    });
    // Igual que el bot: tsx envuelve funciones con __name, que no existe dentro de Chrome.
    await contexto.addInitScript('globalThis.__name = globalThis.__name || ((fn) => fn);');
    // Si Gmail pregunta «¿Salir del sitio?» al pasar al siguiente borrador, se acepta.
    contexto.on('page', (p) => p.on('dialog', (d) => d.accept().catch(() => undefined)));
    const page = contexto.pages()[0] ?? (await contexto.newPage());
    page.on('dialog', (d) => d.accept().catch(() => undefined));
    return { contexto, page };
  } catch (e) {
    throw new Error(`No se pudo abrir Chrome para Gmail: ${(e as Error).message.split('\n')[0]}`);
  }
}

function urlCompose(m: MailParaGmail): string {
  const q = new URLSearchParams({ view: 'cm', fs: '1', su: m.asunto });
  if (m.para) q.set('to', m.para);
  if (m.cc) q.set('cc', m.cc);
  const cuenta = m.cuenta && m.cuenta.includes('@') ? `&authuser=${encodeURIComponent(m.cuenta)}` : '';
  return `https://mail.google.com/mail/?${q.toString().replace(/\+/g, '%20')}${cuenta}`;
}

/**
 * Sin sesión, mail.google.com no pide entrar: redirige a la página de
 * publicidad de Google Workspace. Por eso, para iniciar sesión se va directo
 * a la pantalla de Google, que al terminar vuelve al borrador.
 */
function urlLogin(m: MailParaGmail): string {
  const q = new URLSearchParams({ service: 'mail', continue: urlCompose(m) });
  if (m.cuenta && m.cuenta.includes('@')) q.set('Email', m.cuenta);
  return `https://accounts.google.com/ServiceLogin?${q.toString()}`;
}

/**
 * Para entrar con OTRA cuenta (además de las que ya tienen sesión en el
 * Chrome del bot): Google la suma y vuelve al borrador con esa cuenta.
 */
function urlAgregarCuenta(m: MailParaGmail): string {
  const q = new URLSearchParams({ service: 'mail', continue: urlCompose(m), Email: m.cuenta });
  return `https://accounts.google.com/AddSession?${q.toString()}`;
}

/** La casilla con la que Gmail abrió el borrador (por el título de la página o el remitente). */
async function cuentaAbierta(page: Page): Promise<string | null> {
  const titulo = await page.title().catch(() => '');
  const deTitulo = /[\w.+-]+@[\w.-]+\.\w+/.exec(titulo)?.[0];
  if (deTitulo) return deTitulo.toLowerCase();
  return (await remitenteActual(page)) || null;
}

/** ¿El borrador quedó en la casilla pedida? (si no se puede saber, se da por buena) */
async function enLaCuentaPedida(page: Page, m: MailParaGmail): Promise<boolean> {
  if (!m.cuenta || !m.cuenta.includes('@')) return true;
  const abierta = await cuentaAbierta(page);
  return !abierta || abierta === m.cuenta.toLowerCase() || (await remitenteActual(page)) === m.cuenta.toLowerCase();
}

/** ¿La página quedó fuera de Gmail (login o publicidad de Workspace)? */
const sinSesion = (url: string) => !/^https:\/\/mail\.google\.com\//.test(url);

/** Espera el cuerpo del borrador; corta antes si Gmail mandó a otra página (no hay sesión). */
async function esperarCompose(page: Page, timeout: number): Promise<boolean> {
  const fin = Date.now() + timeout;
  while (Date.now() < fin) {
    if (await page.locator(SELECTOR_CUERPO).first().isVisible().catch(() => false)) return true;
    if (sinSesion(page.url()) && !page.url().startsWith('about:')) return false;
    await page.waitForTimeout(500);
  }
  return false;
}

/** Abre el borrador en el Chrome ya abierto, o abre Chrome (y pide iniciar sesión si hace falta). */
async function abrirCompose(m: MailParaGmail): Promise<Page> {
  if (abierto) {
    await abierto.page.goto(urlCompose(m)).catch(() => undefined);
    if ((await esperarCompose(abierto.page, 25000)) && (await enLaCuentaPedida(abierto.page, m))) return abierto.page;
    await cerrar();
  }

  // Oculto. Si Gmail pide entrar (primera vez, o esa casilla todavía no tiene
  // sesión en el Chrome del bot), se abre una ventana de Chrome común para entrar.
  abierto = await abrir(false);
  await abierto.page.goto(urlCompose(m)).catch(() => undefined);
  const listo = await esperarCompose(abierto.page, 25000);
  if (listo && (await enLaCuentaPedida(abierto.page, m))) return abierto.page;

  const destino = !listo && sinSesion(abierto.page.url()) ? urlLogin(m) : listo ? urlAgregarCuenta(m) : urlCompose(m);
  await cerrar();
  abrirVentanaDeLogin(destino);
  throw new Error(
    `Hay que entrar a ${m.cuenta || 'tu cuenta de Google'}: se abrió una ventana de Chrome para iniciar sesión. ` +
      'Entrá, cerrá esa ventana y volvé a tocar «Subir a Gmail».',
  );
}

/**
 * Google no deja iniciar sesión en un Chrome manejado por un programa
 * («Es posible que este navegador no sea seguro»). Por eso el inicio de sesión
 * se hace en una ventana de Chrome común, con el mismo perfil del bot: la
 * sesión queda guardada ahí y después el bot la usa (oculto) para los borradores.
 */
let ventanaLogin: ChildProcess | null = null;

function abrirVentanaDeLogin(url: string) {
  const chrome = rutaChrome();
  if (!chrome) throw new Error('No encontré Google Chrome instalado.');
  if (ventanaLogin && ventanaLogin.exitCode === null) return;
  ventanaLogin = spawn(chrome, [`--user-data-dir=${CARPETA_PERFIL_BOT}`, '--no-first-run', '--no-default-browser-check', '--new-window', url], {
    detached: true,
    stdio: 'ignore',
  });
  ventanaLogin.on('exit', () => (ventanaLogin = null));
  ventanaLogin.unref();
}

/** ¿Sigue abierta la ventana para iniciar sesión? (usa el perfil: el bot no puede abrirlo) */
export function ventanaDeLoginAbierta(): boolean {
  return !!ventanaLogin && ventanaLogin.exitCode === null;
}

/** El remitente elegido en el borrador (Gmail lo guarda en un campo oculto «from»). */
async function remitenteActual(page: Page): Promise<string> {
  const valor = await page.locator('input[name="from"]').first().inputValue({ timeout: 2000 }).catch(() => '');
  // Puede venir como «Nombre <casilla@dominio>»: se queda solo la casilla.
  return (/[\w.+-]+@[\w.-]+/.exec(valor)?.[0] ?? '').toLowerCase();
}

/**
 * Elige el remitente en el desplegable «De» del borrador. Solo aparece si la
 * cuenta tiene esa dirección configurada en «Enviar como».
 */
async function elegirRemitente(page: Page, de: string): Promise<boolean> {
  const actual = await remitenteActual(page);
  if (actual.includes(de)) return true;
  // Sin el campo «from» Gmail no ofrece elegir remitente (la cuenta no tiene «Enviar como»).
  if (!actual) return false;
  const formulario = page.locator('form').filter({ has: page.locator('input[name="from"]') }).first();
  const desplegables = formulario.locator('[role="listbox"], [aria-haspopup="listbox"], [aria-haspopup="true"]');
  const n = await desplegables.count().catch(() => 0);
  for (let i = 0; i < n; i++) {
    const d = desplegables.nth(i);
    if (!(await d.isVisible().catch(() => false))) continue;
    // El desplegable «De» muestra el remitente actual (así no se confunde con los destinatarios).
    if (!(await d.innerText().catch(() => '')).toLowerCase().includes(actual)) continue;
    await d.click().catch(() => undefined);
    const opcion = page.locator('[role="option"], [role="menuitem"], [role="menuitemradio"]').filter({ hasText: de }).first();
    if (await opcion.isVisible({ timeout: 2000 }).catch(() => false)) {
      await opcion.click().catch(() => undefined);
      await page.waitForTimeout(500);
      if ((await remitenteActual(page)).includes(de)) return true;
    }
    await page.keyboard.press('Escape').catch(() => undefined);
  }
  return false;
}

/** Pega el mail al principio del cuerpo: queda siempre arriba de la firma de Gmail. */
async function pegarArriba(page: Page, m: MailParaGmail) {
  const cuerpo = page.locator(SELECTOR_CUERPO).first();
  // Gmail agrega la firma apenas abre el borrador: se la espera un momento.
  await cuerpo.locator('.gmail_signature, [data-smartmail="gmail_signature"]').first().waitFor({ timeout: 3000 }).catch(() => undefined);

  // Se pega el HTML (con las imágenes) como un pegado de verdad, sin usar el
  // portapapeles, con el cursor puesto al principio del cuerpo (antes de la firma).
  // Si Gmail no lo toma, se inserta directo en el mismo lugar.
  // Una frase del mail para comprobar que quedó pegado (el texto plano puede venir vacío).
  const plano = m.texto || m.html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<[^>]+>/g, '\n').replace(/&nbsp;/g, ' ');
  const marca = plano.split('\n').map((l) => l.trim()).find((l) => l.length > 8)?.slice(0, 40) ?? '';
  for (const modo of ['pegar', 'insertar'] as const) {
    await cuerpo.evaluate(
      (el, { html, texto, modo }) => {
        (el as HTMLElement).focus();
        const rango = document.createRange();
        rango.setStart(el, 0);
        rango.collapse(true);
        const sel = getSelection();
        sel?.removeAllRanges();
        sel?.addRange(rango);
        if (modo === 'insertar') {
          document.execCommand('insertHTML', false, html);
          return;
        }
        const dt = new DataTransfer();
        dt.setData('text/html', html);
        dt.setData('text/plain', texto);
        el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      },
      { html: m.html, texto: m.texto, modo },
    );
    await page.waitForTimeout(1200);
    const quedo = await cuerpo.evaluate((el, marca) => !marca || (el as HTMLElement).innerText.includes(marca), marca);
    if (quedo) return;
  }
}

async function borrador(m: MailParaGmail, ocupado: () => boolean): Promise<ResultadoBorrador> {
  if (ocupado()) throw new Error('Hay un reporte en curso usando Chrome: esperá a que termine para subir a Gmail.');
  if (ventanaDeLoginAbierta()) {
    throw new Error('Todavía está abierta la ventana de Chrome para iniciar sesión en Google: cuando entres, cerrala y volvé a tocar «Subir a Gmail».');
  }
  if (temporizador) clearTimeout(temporizador);
  const avisos: string[] = [];
  try {
    const page = await abrirCompose(m);

    if (REMITENTE_GMAIL && !(await elegirRemitente(page, REMITENTE_GMAIL))) {
      avisos.push(`No pude elegir ${REMITENTE_GMAIL} en «De»: revisá que esté en Gmail › Configuración › Cuentas › «Enviar como». El borrador quedó con tu casilla.`);
    }

    await pegarArriba(page, m);
    await page.waitForTimeout(1500);

    // Gmail guarda el borrador solo; se espera el «Guardado» o unos segundos.
    await page
      .locator('text=/^(Guardado|Borrador guardado|Saved|Draft saved)/i')
      .first()
      .waitFor({ timeout: 15000 })
      .catch(() => page.waitForTimeout(5000));
    await page.waitForTimeout(1000);
    return { avisos };
  } catch (e) {
    await cerrar();
    throw e;
  } finally {
    if (abierto) programarCierre();
  }
}
