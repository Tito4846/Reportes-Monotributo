/**
 * Los mails de los clientes que devuelve Acont (`correos_clientes`): van por
 * id de la ficha, el mismo que aparece en la dirección
 * `/estudio/clientes/ficha/<id>/`. Con eso se completa el mail de cada cliente.
 *
 * Acepta la respuesta entera (`{status, body: {correos_clientes}}`), solo el
 * `body` o solo `correos_clientes`.
 */
export type CorreosAcont = Record<string, string>;

const ID_FICHA = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** null si no tiene ese formato. */
export function leerCorreosAcont(datos: unknown): CorreosAcont | null {
  const o = datos as { body?: { correos_clientes?: unknown }; correos_clientes?: unknown } | null;
  const crudo = o?.body?.correos_clientes ?? o?.correos_clientes;
  if (!crudo || typeof crudo !== 'object' || Array.isArray(crudo)) return null;
  const correos: CorreosAcont = {};
  for (const [id, valor] of Object.entries(crudo as Record<string, unknown>)) {
    const v = valor as { user_pc__email?: unknown; email?: unknown } | string | null;
    const mail = String((typeof v === 'string' ? v : (v?.user_pc__email ?? v?.email)) ?? '').trim().toLowerCase();
    if (ID_FICHA.test(id) && MAIL.test(mail)) correos[id.toLowerCase()] = mail;
  }
  return correos;
}

/** El id de la ficha a partir de su dirección. */
export function idDeFicha(url: string | undefined): string | null {
  const m = /\/clientes\/ficha\/([0-9a-f-]{36})/i.exec(url ?? '');
  return m ? m[1].toLowerCase() : null;
}

/** Dominio de un mail («a@b.com» → «b.com»). */
export function dominio(mail: string): string {
  return mail.split('@')[1]?.toLowerCase() ?? '';
}
