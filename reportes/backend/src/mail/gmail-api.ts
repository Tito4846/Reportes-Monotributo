import { existsSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DATA_DIR, PUERTO } from '../config';
import { gmailUsuario } from '../datos/ajustes';

/**
 * Borradores en Gmail con la API oficial (users.drafts.create): el reporte.eml
 * del cliente se sube tal cual, con las imágenes inline, y queda en
 * «Borradores» de la cuenta conectada.
 *
 * Credenciales OAuth (cliente «App de escritorio» o «Web» de Google Cloud con
 * la Gmail API habilitada): GMAIL_CLIENT_ID / GMAIL_CLIENT_SECRET, o el
 * archivo data/gmail-credenciales.json tal como lo descarga Google Cloud.
 * Redirect autorizado: http://localhost:<API_PORT>/api/gmail/callback
 */

const RUTA_CREDENCIALES = join(DATA_DIR, 'gmail-credenciales.json');
const RUTA_TOKEN = join(DATA_DIR, 'gmail-token.json');
const ALCANCE = 'https://www.googleapis.com/auth/gmail.compose';
export const REDIRECT_GMAIL = process.env['GMAIL_REDIRECT'] || `http://localhost:${PUERTO}/api/gmail/callback`;

interface Credenciales {
  clientId: string;
  clientSecret: string;
}
interface Token {
  refresh_token: string;
  access_token?: string;
  vence?: number;
  cuenta?: string;
}

async function credenciales(): Promise<Credenciales | null> {
  const id = process.env['GMAIL_CLIENT_ID'];
  const secreto = process.env['GMAIL_CLIENT_SECRET'];
  if (id && secreto) return { clientId: id, clientSecret: secreto };
  if (!existsSync(RUTA_CREDENCIALES)) return null;
  const j = JSON.parse(await readFile(RUTA_CREDENCIALES, 'utf-8'));
  const c = j.installed ?? j.web ?? j;
  return c?.client_id && c?.client_secret ? { clientId: c.client_id, clientSecret: c.client_secret } : null;
}

async function leerToken(): Promise<Token | null> {
  if (!existsSync(RUTA_TOKEN)) return null;
  return JSON.parse(await readFile(RUTA_TOKEN, 'utf-8'));
}

export async function estadoGmail(): Promise<{ configurado: boolean; conectado: boolean; cuenta: string | null }> {
  const t = await leerToken();
  // Conectado solo si es la misma cuenta que se cargó en Nuevo reporte.
  const elegida = gmailUsuario().toLowerCase();
  const misma = !t?.cuenta || !elegida || t.cuenta.toLowerCase() === elegida;
  return { configurado: !!(await credenciales()), conectado: !!t?.refresh_token && misma, cuenta: t?.cuenta ?? null };
}

/** URL de consentimiento de Google. `cuenta` sugiere con qué mail entrar. */
export async function urlConexionGmail(cuenta?: string): Promise<string> {
  const c = await credenciales();
  if (!c) throw new Error('Faltan las credenciales de Google (data/gmail-credenciales.json o GMAIL_CLIENT_ID/SECRET).');
  const q = new URLSearchParams({
    client_id: c.clientId,
    redirect_uri: REDIRECT_GMAIL,
    response_type: 'code',
    scope: `${ALCANCE} email`,
    access_type: 'offline',
    prompt: 'consent',
  });
  if (cuenta) q.set('login_hint', cuenta);
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

async function pedirToken(cuerpo: Record<string, string>): Promise<{ access_token: string; expires_in: number; refresh_token?: string; id_token?: string }> {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(cuerpo),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`Google rechazó el acceso: ${j.error_description ?? j.error ?? r.status}`);
  return j;
}

/** Cambia el código del callback por los tokens y los guarda. */
export async function completarConexionGmail(codigo: string): Promise<void> {
  const c = (await credenciales())!;
  const j = await pedirToken({
    code: codigo,
    client_id: c.clientId,
    client_secret: c.clientSecret,
    redirect_uri: REDIRECT_GMAIL,
    grant_type: 'authorization_code',
  });
  const anterior = await leerToken();
  const refresh = j.refresh_token ?? anterior?.refresh_token;
  if (!refresh) throw new Error('Google no devolvió el permiso permanente: volvé a conectar.');
  let cuenta: string | undefined;
  try {
    cuenta = JSON.parse(Buffer.from(j.id_token!.split('.')[1], 'base64url').toString()).email;
  } catch {
    cuenta = undefined;
  }
  const token: Token = { refresh_token: refresh, access_token: j.access_token, vence: Date.now() + j.expires_in * 1000, cuenta };
  await writeFile(RUTA_TOKEN, JSON.stringify(token), 'utf-8');
}

/** Guarda el JSON de credenciales que se descarga de Google Cloud (subido desde la app). */
export async function guardarCredenciales(json: unknown): Promise<void> {
  const j = json as { installed?: Record<string, string>; web?: Record<string, string>; client_id?: string; client_secret?: string };
  const c = j?.installed ?? j?.web ?? j;
  if (!c?.client_id || !c?.client_secret) throw new Error('Ese archivo no es el JSON de credenciales OAuth de Google (falta client_id o client_secret).');
  await writeFile(RUTA_CREDENCIALES, JSON.stringify(json), 'utf-8');
}

export async function desconectarGmail(): Promise<void> {
  await rm(RUTA_TOKEN, { force: true });
}

async function accesoVigente(): Promise<string> {
  const t = await leerToken();
  if (!t?.refresh_token) throw new Error('Gmail no está conectado: tocá «Conectar Gmail».');
  if (t.access_token && t.vence && t.vence - 60_000 > Date.now()) return t.access_token;
  const c = await credenciales();
  if (!c) throw new Error('Faltan las credenciales de Google.');
  const j = await pedirToken({
    refresh_token: t.refresh_token,
    client_id: c.clientId,
    client_secret: c.clientSecret,
    grant_type: 'refresh_token',
  });
  await writeFile(RUTA_TOKEN, JSON.stringify({ ...t, access_token: j.access_token, vence: Date.now() + j.expires_in * 1000 }), 'utf-8');
  return j.access_token;
}

/** Sube un .eml como borrador. Devuelve el id y el link para abrirlo en Gmail. */
export async function crearBorrador(eml: string): Promise<{ id: string; url: string }> {
  const acceso = await accesoVigente();
  // X-Unsent es para Outlook; From lo pone Gmail con la cuenta conectada.
  const limpio = eml.replace(/^X-Unsent: 1\r\n/m, '').replace(/^From: .*\r\n/m, '');
  const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts', {
    method: 'POST',
    headers: { Authorization: `Bearer ${acceso}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { raw: Buffer.from(limpio, 'utf-8').toString('base64url') } }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`Gmail no aceptó el borrador: ${j.error?.message ?? r.status}`);
  const { cuenta } = await estadoGmail();
  const usuario = cuenta ? `?authuser=${encodeURIComponent(cuenta)}` : '';
  return { id: j.id, url: `https://mail.google.com/mail/${usuario}#drafts?compose=${j.message?.id ?? ''}` };
}
