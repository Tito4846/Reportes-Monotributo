import { existsSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DATA_DIR, NOMBRE_REMITENTE_GRUPO, PUERTO, REMITENTE_GMAIL } from '../config';

/**
 * Borradores en Gmail con la API oficial (users.drafts.create): el mail del
 * cliente se sube con las imágenes inline y queda en «Borradores» de la
 * casilla elegida, sin abrir ninguna ventana.
 *
 * Se pueden conectar varias casillas (un permiso por cada una, desde tu Chrome
 * normal); cada borrador va a la casilla elegida en la app.
 *
 * Credenciales OAuth (cliente «App de escritorio» de Google Cloud con la Gmail
 * API habilitada): el JSON que descarga Google Cloud, subido desde la app
 * (queda en data/gmail-credenciales.json), o GMAIL_CLIENT_ID / GMAIL_CLIENT_SECRET.
 */

const RUTA_CREDENCIALES = join(DATA_DIR, 'gmail-credenciales.json');
/** Un permiso por casilla: { "casilla@dominio": Token }. */
const RUTA_TOKENS = join(DATA_DIR, 'gmail-tokens.json');
/** Versión anterior: un solo permiso. Se pasa a RUTA_TOKENS la primera vez. */
const RUTA_TOKEN_VIEJO = join(DATA_DIR, 'gmail-token.json');
const ALCANCES = [
  // Crear borradores (nunca se usa messages.send).
  'https://www.googleapis.com/auth/gmail.compose',
  // Leer el perfil (qué casilla quedó autenticada).
  'https://www.googleapis.com/auth/gmail.readonly',
  // Alias «Enviar como» y sus firmas.
  'https://www.googleapis.com/auth/gmail.settings.basic',
];

/** Los alcances que le faltan a un permiso ('' = no se sabe: se toma como completo). */
function alcancesFaltantes(otorgados: string | undefined): string[] {
  if (!otorgados) return [];
  const tiene = new Set(otorgados.split(/\s+/));
  return ALCANCES.filter((a) => !tiene.has(a));
}
const nombreAlcance = (a: string) => a.replace('https://www.googleapis.com/auth/', '');
export const REDIRECT_GMAIL = process.env['GMAIL_REDIRECT'] || `http://localhost:${PUERTO}/api/gmail/callback`;

interface Credenciales {
  clientId: string;
  clientSecret: string;
}
interface Token {
  refresh_token: string;
  access_token?: string;
  vence?: number;
  /** Alcances otorgados (los devuelve Google al renovar). */
  alcances?: string;
}
type Tokens = Record<string, Token>;

export interface EstadoGmailApi {
  /** ¿Está cargado el archivo de credenciales de Google Cloud? */
  configurado: boolean;
  /** Casillas con permiso para dejar borradores. */
  cuentas: string[];
  /** Direcciones que se pueden elegir: las casillas conectadas y sus «Enviar como». */
  direcciones: string[];
}

const normal = (c: string) => c.trim().toLowerCase();

async function credenciales(): Promise<Credenciales | null> {
  const id = process.env['GMAIL_CLIENT_ID'];
  const secreto = process.env['GMAIL_CLIENT_SECRET'];
  if (id && secreto) return { clientId: id, clientSecret: secreto };
  if (!existsSync(RUTA_CREDENCIALES)) return null;
  const j = JSON.parse(await readFile(RUTA_CREDENCIALES, 'utf-8'));
  const c = j.installed ?? j.web ?? j;
  return c?.client_id && c?.client_secret ? { clientId: c.client_id, clientSecret: c.client_secret } : null;
}

async function leerTokens(): Promise<Tokens> {
  if (existsSync(RUTA_TOKENS)) return JSON.parse(await readFile(RUTA_TOKENS, 'utf-8'));
  if (existsSync(RUTA_TOKEN_VIEJO)) {
    const t = JSON.parse(await readFile(RUTA_TOKEN_VIEJO, 'utf-8')) as Token & { cuenta?: string };
    if (t.cuenta && t.refresh_token) return { [normal(t.cuenta)]: { refresh_token: t.refresh_token } };
  }
  return {};
}

async function guardarTokens(t: Tokens): Promise<void> {
  await writeFile(RUTA_TOKENS, JSON.stringify(t, null, 2), 'utf-8');
}

export async function estadoGmail(): Promise<EstadoGmailApi> {
  const cuentas = Object.keys(await leerTokens()).sort();
  const todas = new Set(cuentas);
  for (const c of cuentas) {
    const lista = await direccionesGuardadas(c).catch((): DireccionEnviarComo[] => []);
    for (const d of lista) if (aceptada(d)) todas.add(normal(d.sendAsEmail));
  }
  return { configurado: !!(await credenciales()), cuentas, direcciones: [...todas].sort() };
}

/** ¿Esa casilla tiene permiso para dejar borradores? */
export async function cuentaConectada(cuenta: string): Promise<boolean> {
  return !!(await leerTokens())[normal(cuenta)]?.refresh_token;
}

/** URL del permiso de Google. `cuenta` sugiere con qué casilla entrar. */
export async function urlConexionGmail(cuenta?: string): Promise<string> {
  const c = await credenciales();
  if (!c) throw new Error('Falta configurar Gmail: cargá el archivo de credenciales de Google.');
  const q = new URLSearchParams({
    client_id: c.clientId,
    redirect_uri: REDIRECT_GMAIL,
    response_type: 'code',
    scope: ALCANCES.join(' '),
    access_type: 'offline',
    prompt: 'consent select_account',
  });
  if (cuenta) {
    // login_hint le sugiere esa casilla a Google; state la trae de vuelta para verificarla.
    q.set('login_hint', cuenta);
    q.set('state', normal(cuenta));
  }
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

async function pedirToken(cuerpo: Record<string, string>): Promise<{ access_token: string; expires_in: number; refresh_token?: string; scope?: string }> {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(cuerpo),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`Google rechazó el acceso: ${j.error_description ?? j.error ?? r.status}`);
  return j;
}

/** La casilla a la que pertenece un acceso (users.getProfile). */
async function casillaDelAcceso(acceso: string): Promise<string> {
  const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
    headers: { Authorization: `Bearer ${acceso}` },
    signal: AbortSignal.timeout(10_000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Gmail no respondió con qué casilla se entró: ${j.error?.message ?? r.status}`);
  return normal(String(j.emailAddress ?? ''));
}

/**
 * Cambia el código del permiso por los tokens y los guarda para esa casilla.
 * VERIFICACIÓN OBLIGATORIA: si se pidió una casilla (`esperada`) y Google dio
 * permiso con otra, no se guarda nada y se avisa. Devuelve la casilla.
 */
export async function completarConexionGmail(codigo: string, esperada?: string): Promise<string> {
  const c = await credenciales();
  if (!c) throw new Error('Falta configurar Gmail: cargá el archivo de credenciales de Google.');
  const j = await pedirToken({
    code: codigo,
    client_id: c.clientId,
    client_secret: c.clientSecret,
    redirect_uri: REDIRECT_GMAIL,
    grant_type: 'authorization_code',
  });
  const faltan = alcancesFaltantes(j.scope);
  if (faltan.length) {
    throw new Error(`En Google no se tildaron todos los permisos (falta ${faltan.map(nombreAlcance).join(', ')}). Tocá «Conectar» de nuevo y dejá todo tildado.`);
  }
  const cuenta = await casillaDelAcceso(j.access_token);
  if (!cuenta) throw new Error('Google no dijo qué casilla se conectó: volvé a intentar.');
  if (esperada && cuenta !== normal(esperada)) {
    throw new Error(`Sesión iniciada en ${cuenta}, pero debe ser ${normal(esperada)}. Volvé a tocar «Conectar» y elegí esa casilla en Google.`);
  }
  const tokens = await leerTokens();
  const refresh = j.refresh_token ?? tokens[cuenta]?.refresh_token;
  if (!refresh) throw new Error('Google no devolvió el permiso permanente: volvé a conectar.');
  tokens[cuenta] = { refresh_token: refresh, access_token: j.access_token, vence: Date.now() + j.expires_in * 1000, alcances: j.scope ?? ALCANCES.join(' ') };
  await guardarTokens(tokens);
  return cuenta;
}

/** Guarda el JSON de credenciales que se descarga de Google Cloud (subido desde la app). */
export async function guardarCredenciales(json: unknown): Promise<void> {
  const j = json as { installed?: Record<string, string>; web?: Record<string, string>; client_id?: string; client_secret?: string };
  const c = j?.installed ?? j?.web ?? j;
  if (!c?.client_id || !c?.client_secret) throw new Error('Ese archivo no es el JSON de credenciales OAuth de Google (falta client_id o client_secret).');
  await writeFile(RUTA_CREDENCIALES, JSON.stringify(json), 'utf-8');
}

/** Quita el permiso de una casilla (o de todas). */
export async function desconectarGmail(cuenta?: string): Promise<void> {
  if (cuenta) verificadas.delete(normal(cuenta));
  else verificadas.clear();
  direcciones.clear();
  if (!cuenta) {
    await rm(RUTA_TOKENS, { force: true });
    await rm(RUTA_TOKEN_VIEJO, { force: true });
    return;
  }
  const tokens = await leerTokens();
  delete tokens[normal(cuenta)];
  await guardarTokens(tokens);
}

async function accesoVigente(cuenta: string): Promise<string> {
  const clave = normal(cuenta);
  const tokens = await leerTokens();
  const t = tokens[clave];
  if (!t?.refresh_token) throw new Error(`La casilla ${clave} no está conectada: tocá «Conectar» y dale permiso.`);
  // Un permiso sin alcances anotados (anterior a esta versión) se renueva para comprobarlos.
  if (t.access_token && t.vence && t.vence - 60_000 > Date.now() && t.alcances) return t.access_token;
  const c = await credenciales();
  if (!c) throw new Error('Falta configurar Gmail: cargá el archivo de credenciales de Google.');
  const j = await pedirToken({
    refresh_token: t.refresh_token,
    client_id: c.clientId,
    client_secret: c.clientSecret,
    grant_type: 'refresh_token',
  }).catch(async (e: Error) => {
    if (!/invalid_grant|expired|revoked/i.test(e.message)) throw e;
    // Vencido o revocado y sin poder renovarse: se borra para volver a pedir el permiso.
    await desconectarGmail(clave);
    throw new Error(`El permiso de ${clave} venció: volvé a tocar «Conectar».`);
  });
  // Permiso viejo con menos accesos de los que hoy usa la app: se borra para pedirlo de nuevo.
  const faltan = alcancesFaltantes(j.scope);
  if (faltan.length) {
    await desconectarGmail(clave);
    throw new Error(`El permiso de ${clave} no tiene todos los accesos (falta ${faltan.map(nombreAlcance).join(', ')}): volvé a tocar «Conectar».`);
  }
  tokens[clave] = { ...t, access_token: j.access_token, vence: Date.now() + j.expires_in * 1000, alcances: j.scope ?? t.alcances ?? ALCANCES.join(' ') };
  await guardarTokens(tokens);
  return j.access_token;
}

interface DireccionEnviarComo {
  sendAsEmail: string;
  displayName?: string;
  isDefault?: boolean;
  isPrimary?: boolean;
  signature?: string;
  verificationStatus?: string;
}

/** Las direcciones «Enviar como» de la casilla (la propia incluida), con su nombre y firma. */
export async function direccionesDe(cuenta: string): Promise<DireccionEnviarComo[]> {
  const acceso = await accesoVigente(cuenta);
  const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs', {
    headers: { Authorization: `Bearer ${acceso}` },
    signal: AbortSignal.timeout(10_000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Gmail no devolvió las direcciones de la casilla: ${j.error?.message ?? r.status}`);
  return j.sendAs ?? [];
}

// Las direcciones «Enviar como» no cambian seguido: se guardan unos minutos por casilla.
const direcciones = new Map<string, { cuando: number; lista: DireccionEnviarComo[] }>();

async function direccionesGuardadas(casilla: string) {
  const previa = direcciones.get(casilla);
  if (previa && Date.now() - previa.cuando < 10 * 60_000) return previa.lista;
  const lista = await direccionesDe(casilla);
  direcciones.set(casilla, { cuando: Date.now(), lista });
  return lista;
}

/**
 * La casilla conectada donde quedan los borradores para la dirección elegida
 * en la app: esa misma si está conectada, o una conectada que la tenga como
 * «Enviar como».
 */
export async function casillaParaBorradores(direccion: string): Promise<string> {
  const elegida = normal(direccion);
  const conectadas = Object.keys(await leerTokens());
  if (conectadas.includes(elegida)) return elegida;
  for (const casilla of conectadas) {
    const lista = await direccionesGuardadas(casilla).catch((): DireccionEnviarComo[] => []);
    if (lista.some((d) => normal(d.sendAsEmail) === elegida && aceptada(d))) return casilla;
  }
  throw new Error(
    `La casilla ${elegida} no está conectada: tocá «Conectar» y dale permiso (o agregala como «Enviar como» en una casilla conectada).`,
  );
}

const aceptada = (d: DireccionEnviarComo) => !d.verificationStatus || d.verificationStatus === 'accepted';

/** Resultado del diagnóstico de la casilla antes de crear borradores. */
export interface ConfiguracionGmail {
  /** Casilla autenticada (users.getProfile). */
  operador: string;
  /** Encabezado «De» del borrador. */
  remitente: string;
  /** true: «De» es el alias del grupo (caso A); false: fallback a la casilla del operador (caso B). */
  grupoActivo: boolean;
  /** Firma HTML que va al final del mail ('' si no hay). */
  firma: string;
  /** Advertencia para el registro y la pantalla (caso B). */
  aviso?: string;
}

/**
 * Diagnóstico previo (verificar_configuracion_gmail):
 * 1. users.getProfile → la casilla del operador autenticado.
 * 2. settings.sendAs.list → todos los alias y sus firmas.
 * 3. Caso A: el grupo (monotributistas@) está como «Enviar como» y aceptado →
 *    «De: Monotributo - Piccinini & Asociados SA <monotributistas@…>».
 *    Caso B: no está → aviso y «De» = la casilla del operador (el borrador se crea igual).
 * 4. Firma: la del alias del grupo; si está vacía, la de la casilla del operador.
 */
export async function verificarConfiguracionGmail(casilla: string, grupo = REMITENTE_GMAIL): Promise<ConfiguracionGmail> {
  const acceso = await accesoVigente(casilla);
  const operador = await casillaDelAcceso(acceso);
  if (operador !== normal(casilla)) await verificarCasilla(casilla, acceso); // borra el permiso y avisa
  verificadas.add(operador);
  direcciones.delete(operador);
  const lista = await direccionesGuardadas(operador);
  const propia = lista.find((d) => normal(d.sendAsEmail) === operador) ?? lista.find((d) => d.isPrimary);
  const firmaOperador = propia?.signature?.trim() ?? '';

  const alias = grupo ? lista.find((d) => normal(d.sendAsEmail) === normal(grupo)) : undefined;
  if (alias && aceptada(alias)) {
    return {
      operador,
      remitente: `"${NOMBRE_REMITENTE_GRUPO.replace(/"/g, '')}" <${normal(grupo)}>`,
      grupoActivo: true,
      firma: alias.signature?.trim() || firmaOperador,
    };
  }
  const aviso = !grupo
    ? undefined
    : alias
      ? `${grupo} está en «Enviar como» de ${operador} pero sin verificar (${alias.verificationStatus}): los borradores salen De ${operador} hasta que se confirme.`
      : `${grupo} no está en «Enviar como» de ${operador}. Agregalo en Gmail › Configuración › Cuentas e importación › Enviar mensaje como. Mientras tanto los borradores salen De ${operador}.`;
  return { operador, remitente: propia?.displayName?.trim() ? `"${propia.displayName.trim().replace(/"/g, '')}" <${operador}>` : operador, grupoActivo: false, firma: firmaOperador, aviso };
}

/** Casillas ya verificadas en esta sesión del servidor (no se pregunta en cada borrador). */
const verificadas = new Set<string>();

/**
 * VERIFICACIÓN OBLIGATORIA antes de usar el permiso: comprueba a qué casilla
 * pertenece. Si es otra, borra ese permiso (para obligar a conectar la casilla
 * correcta) y avisa.
 */
async function verificarCasilla(cuenta: string, acceso: string): Promise<void> {
  const clave = normal(cuenta);
  if (verificadas.has(clave)) return;
  const real = await casillaDelAcceso(acceso);
  if (real !== clave) {
    await desconectarGmail(clave);
    throw new Error(`Sesión iniciada en ${real || 'otra casilla'}, pero debe ser ${clave}. Se quitó ese permiso: tocá «Conectar» y elegí ${clave}.`);
  }
  verificadas.add(clave);
}

/** Sube un .eml como borrador en la casilla. Devuelve el id y el link para abrirlo. */
export async function crearBorrador(eml: string, cuenta: string): Promise<{ id: string; url: string }> {
  const acceso = await accesoVigente(cuenta);
  await verificarCasilla(cuenta, acceso);
  // X-Unsent es para Outlook. «From»: el alias del grupo (caso A) o la casilla del operador (caso B).
  const limpio = eml.replace(/^X-Unsent: 1\r\n/m, '');
  const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts', {
    method: 'POST',
    headers: { Authorization: `Bearer ${acceso}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { raw: Buffer.from(limpio, 'utf-8').toString('base64url') } }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`Gmail no aceptó el borrador: ${j.error?.message ?? r.status}`);
  return { id: j.id, url: `https://mail.google.com/mail/?authuser=${encodeURIComponent(normal(cuenta))}#drafts` };
}

/**
 * Al iniciar el servidor: pregunta a Gmail (users.getProfile) a qué casilla
 * pertenece cada permiso guardado y lo deja en el registro, para confirmar en
 * qué «Borradores» van a quedar los mails. Si el acceso venció, se renueva solo.
 */
export async function informarCasillasGmail(log: (m: string) => void = console.log): Promise<void> {
  if (!(await credenciales())) {
    log('Gmail: sin credenciales de Google (data/gmail-credenciales.json); los borradores no se crean solos.');
    return;
  }
  const cuentas = Object.keys(await leerTokens());
  if (!cuentas.length) {
    log('Gmail: ninguna casilla conectada todavía (Ejecuciones › Conectar).');
    return;
  }
  for (const cuenta of cuentas) {
    try {
      const real = await casillaDelAcceso(await accesoVigente(cuenta));
      if (real === cuenta) verificadas.add(cuenta);
      log(real === cuenta ? `Gmail: conectado a ${real}: los borradores se guardan en su bandeja «Borradores».` : `Gmail: el permiso guardado para ${cuenta} es de ${real}: volvé a conectar ${cuenta}.`);
    } catch (e) {
      log(`Gmail: no se pudo verificar ${cuenta}: ${(e as Error).message}`);
    }
  }
}
