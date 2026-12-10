import type { MailParaGmail } from '@shared/models';
/** Donde se recuerda en esta PC el Gmail de «Nuevo reporte». */
export const CLAVE_GMAIL = 'rm-gmail';
/** Casillas usadas antes en esta PC (para elegirlas de una lista). */
const CLAVE_CUENTAS = 'rm-gmail-cuentas';
/** La casilla del estudio donde se dejan los borradores: siempre aparece en la lista. */
export const CUENTA_ESTUDIO = 'monotributistas@estudiopiccinini.com.ar';

/** Casillas para elegir dónde quedan los borradores: la del estudio y las usadas antes. */
export function cuentasConocidas(): string[] {
  let usadas: string[] = [];
  try {
    usadas = JSON.parse(localStorage.getItem(CLAVE_CUENTAS) || '[]');
  } catch {}
  return [...new Set([CUENTA_ESTUDIO, ...usadas].map((c) => c.trim().toLowerCase()).filter(Boolean))];
}

/** Recuerda una casilla usada (la más reciente primero, hasta 8). */
export function recordarCuenta(cuenta: string): void {
  const c = cuenta.trim().toLowerCase();
  if (!c.includes('@')) return;
  const lista = [c, ...cuentasConocidas().filter((x) => x !== c && x !== CUENTA_ESTUDIO)].slice(0, 8);
  localStorage.setItem(CLAVE_CUENTAS, JSON.stringify(lista));
}

/** Borradores de Gmail abiertos en la cuenta indicada (si no hay, la principal del navegador). */
export function urlBorradores(gmail?: string | null): string {
  const g = (localStorage.getItem(CLAVE_GMAIL) || gmail || '').trim();
  return g ? `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(g)}#drafts` : 'https://mail.google.com/mail/#drafts';
}


/**
 * «Subir a Gmail», igual que en control-fct (ventana-errores.ts):
 * se copia el mail con formato (HTML con las imágenes) al portapapeles y
 * recién después se abre el compose de Gmail con la cuenta del estudio
 * (`authuser`), el destinatario, la copia y el asunto. El cuerpo no va en la
 * URL porque Gmail ahí solo acepta texto plano.
 *
 * No se usa `mailto:` porque Windows lo resuelve con la aplicación de correo
 * predeterminada (Outlook) y Gmail en el navegador nunca se abría.
 */
const COMPOSE_GMAIL = 'https://mail.google.com/mail/?view=cm&fs=1';
const MAIL_VALIDO = /^[^@\s,]+@[^@\s,]+\.[^@\s,]+$/;
/** Hasta cuántos caracteres de cuerpo van en la URL (respaldo sin portapapeles). */
export const MAX_CUERPO_URL = 1800;

/** URL del compose de Gmail; `URLSearchParams` codifica saltos de línea y acentos. */
export function urlComposeGmail(p: { cuenta?: string; para?: string; cc?: string; asunto: string; cuerpo?: string }): string {
  const q = new URLSearchParams();
  // authuser: Gmail redacta con esa cuenta (la del estudio, con su firma)
  // aunque el navegador tenga otras abiertas. Solo si es un mail.
  const cuenta = (p.cuenta ?? '').trim();
  if (MAIL_VALIDO.test(cuenta)) q.set('authuser', cuenta);
  if (p.para) q.set('to', p.para);
  if (p.cc) q.set('cc', p.cc);
  q.set('su', p.asunto);
  if (p.cuerpo) q.set('body', p.cuerpo);
  // URLSearchParams pasa los espacios a «+»; con %20 no hay dudas al decodificar.
  return `${COMPOSE_GMAIL}&${q.toString().replace(/\+/g, '%20')}`;
}

/**
 * Copia sincrónica (respaldo): con el portapapeles asincrónico, si Gmail se
 * abría antes de terminar de copiar, quedaba vacío.
 */
function copiarSincronico(m: Pick<MailParaGmail, 'html' | 'texto'>): boolean {
  const alCopiar = (ev: ClipboardEvent) => {
    ev.clipboardData?.setData('text/html', m.html);
    ev.clipboardData?.setData('text/plain', m.texto);
    ev.preventDefault();
  };
  // execCommand('copy') necesita algo seleccionado para disparar el evento.
  const apoyo = document.createElement('textarea');
  apoyo.value = m.texto;
  apoyo.setAttribute('readonly', '');
  apoyo.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
  document.body.appendChild(apoyo);
  apoyo.select();
  document.addEventListener('copy', alCopiar);
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  } finally {
    document.removeEventListener('copy', alCopiar);
    apoyo.remove();
  }
  return ok;
}

/** Copia el mail con formato; se espera a que termine ANTES de abrir Gmail. */
export async function copiarMailConFormato(m: Pick<MailParaGmail, 'html' | 'texto'>): Promise<boolean> {
  try {
    if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([m.html], { type: 'text/html' }),
          'text/plain': new Blob([m.texto], { type: 'text/plain' }),
        }),
      ]);
      return true;
    }
  } catch {
    // Sin permiso o sin foco: se prueba la copia sincrónica.
  }
  return copiarSincronico(m);
}

/**
 * Copia el mail y abre Gmail. `pegar`: con el servidor en esta PC, él aprieta
 * Ctrl+V cuando Gmail queda adelante (solo con destinatario: sin él, Gmail
 * deja el cursor en «Para» y el mail se pegaría ahí). Devuelve el aviso para
 * mostrar y si salió bien.
 */
export async function subirAGmail(
  m: MailParaGmail,
  pegar?: () => Promise<void>,
): Promise<{ ok: boolean; texto: string }> {
  const base = { cuenta: m.cuenta, para: m.para, cc: m.cc, asunto: m.asunto };
  if (await copiarMailConFormato(m)) {
    let solo = false;
    if (pegar && m.para) {
      try {
        await pegar();
        solo = true;
      } catch {
        // Sin servidor local: queda el Ctrl+V a mano.
      }
    }
    window.open(urlComposeGmail(base), '_blank', 'noopener,noreferrer');
    return {
      ok: true,
      texto: solo
        ? 'Mail copiado: se pega solo en Gmail en unos segundos (no cambies de ventana).'
        : 'Mail copiado al portapapeles: en Gmail presioná Ctrl + V.',
    };
  }
  // Sin portapapeles: el texto plano en la URL (sin imágenes), si entra.
  const conTexto = m.texto.length <= MAX_CUERPO_URL ? urlComposeGmail({ ...base, cuerpo: m.texto }) : null;
  window.open(conTexto ?? urlComposeGmail(base), '_blank', 'noopener,noreferrer');
  return {
    ok: false,
    texto: conTexto
      ? 'No se pudo copiar el mail con las imágenes: Gmail se abre con el texto solo.'
      : 'No se pudo copiar el mail: Gmail se abre sin el texto. Descargá el .eml y adjuntá las capturas.',
  };
}
