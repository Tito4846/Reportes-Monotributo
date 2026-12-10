import { chromium, type BrowserContext, type Page } from 'playwright-core';
import { CARPETA_PERFIL_BOT } from '../config';
import type { MailParaGmail } from '@shared/models';

/**
 * Borrador en Gmail sin credenciales ni archivos: se usa el Chrome del bot
 * (mismo perfil, con la sesión de Gmail guardada). Abre el compose con
 * destinatario, copia y asunto, pega el mail con las imágenes y Gmail lo
 * guarda solo en Borradores. La primera vez, si no hay sesión, espera a que
 * entres a tu Gmail en esa ventana.
 */

const ESPERA_LOGIN_MS = 5 * 60_000;
let enUso: Promise<unknown> = Promise.resolve();

export function crearBorradorConChrome(m: MailParaGmail, ocupado: () => boolean): Promise<void> {
  // De a uno: el perfil de Chrome no se puede abrir dos veces.
  const tarea = enUso.catch(() => undefined).then(() => borrador(m, ocupado));
  enUso = tarea;
  return tarea;
}

const SELECTOR_CUERPO =
  'div[contenteditable="true"][role="textbox"], div[aria-label="Cuerpo del mensaje"], div[aria-label="Message Body"]';

async function abrir(visible: boolean): Promise<BrowserContext> {
  try {
    const c = await chromium.launchPersistentContext(CARPETA_PERFIL_BOT, {
      channel: 'chrome',
      headless: false,
      // Oculto: la ventana queda fuera de la pantalla y minimizada a la vista.
      args: visible ? ['--start-maximized'] : ['--window-position=-32000,-32000', '--window-size=1280,900'],
      viewport: visible ? null : { width: 1280, height: 900 },
      ignoreDefaultArgs: ['--enable-automation'],
    });
    // Igual que el bot: tsx envuelve funciones con __name, que no existe dentro de Chrome.
    await c.addInitScript('globalThis.__name = globalThis.__name || ((fn) => fn);');
    return c;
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

async function borrador(m: MailParaGmail, ocupado: () => boolean): Promise<void> {
  if (ocupado()) throw new Error('Hay un reporte en curso usando Chrome: esperá a que termine para subir a Gmail.');

  // 1) Oculto. Si Gmail pide entrar (primera vez), 2) visible para iniciar sesión.
  let contexto = await abrir(false);
  let page = contexto.pages()[0] ?? (await contexto.newPage());
  await page.goto(urlCompose(m)).catch(() => undefined);
  const listo = await esperarCompose(page, 25000);
  if (!listo) {
    const hayQueEntrar = sinSesion(page.url());
    await contexto.close().catch(() => undefined);
    contexto = await abrir(true);
    page = contexto.pages()[0] ?? (await contexto.newPage());
    await page.goto(hayQueEntrar ? urlLogin(m) : urlCompose(m)).catch(() => undefined);
    // Se espera a que entres a tu cuenta. Si después de entrar Google lleva a la
    // bandeja en vez del borrador, se vuelve a abrir el borrador una vez.
    const fin = Date.now() + ESPERA_LOGIN_MS;
    let reabierto = false;
    let abierto = false;
    while (Date.now() < fin && !abierto) {
      abierto = await esperarCompose(page, 8000).catch(() => false);
      if (abierto) break;
      if (page.isClosed()) break;
      if (!reabierto && !sinSesion(page.url())) {
        reabierto = true;
        await page.goto(urlCompose(m)).catch(() => undefined);
      } else {
        await page.waitForTimeout(1500).catch(() => undefined);
      }
    }
    if (!abierto) {
      await contexto.close().catch(() => undefined);
      throw new Error('No se pudo abrir Gmail: entrá a tu cuenta de Google en la ventana de Chrome que se abre y volvé a tocar «Subir a Gmail».');
    }
  }

  try {
    // Se pega el HTML (con las imágenes) como un pegado de verdad, sin usar el portapapeles.
    const cuerpo = page.locator(SELECTOR_CUERPO).first();
    await cuerpo.click();
    await cuerpo.evaluate((el, { html, texto }) => {
      (el as HTMLElement).focus();
      const dt = new DataTransfer();
      dt.setData('text/html', html);
      dt.setData('text/plain', texto);
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      // Si Gmail no tomó el pegado, se inserta directo.
      if (!(el as HTMLElement).innerText.trim()) document.execCommand('insertHTML', false, html);
    }, { html: m.html, texto: m.texto });
    await page.waitForTimeout(2500);

    // Gmail guarda el borrador solo; se espera el «Guardado» o unos segundos.
    await page
      .locator('text=/^(Guardado|Borrador guardado|Saved|Draft saved)/i')
      .first()
      .waitFor({ timeout: 15000 })
      .catch(() => page.waitForTimeout(5000));
    await page.waitForTimeout(1500);
  } finally {
    await contexto.close().catch(() => undefined);
  }
}
