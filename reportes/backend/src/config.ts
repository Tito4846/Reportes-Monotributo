import { join, resolve } from 'node:path';

/** Carpeta del backend (backend/), sin importar desde dónde se lo lance. */
const RAIZ_BACKEND = resolve(import.meta.dirname, '..');

/** Puerto de la API (y de la app compilada). Se cambia con API_PORT. */
export const PUERTO = Number(process.env['API_PORT'] || 4000);

/** Dirección donde escucha el servidor. La app instalada usa 127.0.0.1 (solo esta PC). */
export const HOST = process.env['API_HOST'] || undefined;

/** La app de Angular compilada (`npm run build`); si existe, el backend también la sirve. */
export const CARPETA_FRONTEND = resolve(
  process.env['FRONTEND_DIR'] || join(RAIZ_BACKEND, '..', 'frontend', 'dist', 'browser'),
);

/**
 * Carpeta donde se guardan los datos locales (clientes.json, el perfil de
 * Chrome del bot y las capturas). Se puede cambiar con DATA_DIR.
 */
export const DATA_DIR = resolve(process.env['DATA_DIR'] || join(RAIZ_BACKEND, 'data'));

export const RUTA_CLIENTES = join(DATA_DIR, 'clientes.json');
export const CARPETA_PERFIL_BOT = join(DATA_DIR, 'Perfil_Bot');
/** Una subcarpeta por ejecución (su id) y, adentro, una por cliente. */
export const CARPETA_SALIDA_DEFAULT = join(DATA_DIR, 'salida');
/** Historial: un .json por ejecución con sus resultados y su registro. */
export const CARPETA_EJECUCIONES = join(DATA_DIR, 'ejecuciones');

/** Datos del estudio contable (remitente del mail y destino si el cliente no tiene mail). */
export const EMAIL_ESTUDIO = process.env['EMAIL_ESTUDIO'] || 'julian.sidders@estudiopiccinini.com.ar';
/** A quién va el reporte de un cliente que no tiene mail propio. */
export const EMAIL_SIN_MAIL = process.env['EMAIL_SIN_MAIL'] || 'monotributistas@estudiopiccinini.com.ar';
export const EMAIL_CC = process.env['EMAIL_CC'] || 'monotributistas@estudiopiccinini.com.ar';
/** Nombres que se muestran en «De» (alias del grupo) y en «Cc» del borrador. */
export const NOMBRE_REMITENTE_GRUPO = process.env['NOMBRE_REMITENTE'] || 'Monotributo - Piccinini & Asociados SA';
export const NOMBRE_CC = process.env['NOMBRE_CC'] || 'Monotributistas - Piccinini y Asociados SA';
/**
 * Remitente («De») que el bot elige en el borrador de Gmail. Tiene que estar
 * configurado en la cuenta como «Enviar como». Vacío (REMITENTE_GMAIL=) = el de la cuenta.
 */
export const REMITENTE_GMAIL = (process.env['REMITENTE_GMAIL'] ?? 'monotributistas@estudiopiccinini.com.ar').trim().toLowerCase();

/**
 * Acont: acont.com.ar es el sitio institucional; el login de estudios y las
 * fichas de clientes viven en la app (www.acont.app). Se pueden cambiar con
 * ACONT_SITIO / ACONT_APP / ACONT_URL_CLIENTES sin tocar el código del bot.
 */
export const ACONT_SITIO = (process.env['ACONT_SITIO'] || 'https://acont.com.ar').replace(/\/$/, '');
export const ACONT_APP = (process.env['ACONT_APP'] || 'https://www.acont.app').replace(/\/$/, '');
export const URL_LOGIN_ACONT = `${ACONT_APP}/estudio/login/`;
/** Consola del estudio (adonde lleva Acont al entrar). */
export const URL_CONSOLA_ACONT = `${ACONT_APP}/estudio/consola/`;
/** «Gestión Clientes»: ahí el bot busca a cada cliente con el buscador y entra a «Ver ficha». */
export const URL_CLIENTES_ACONT = process.env['ACONT_URL_CLIENTES'] || `${ACONT_APP}/estudio/consola/gestion-clientes/`;

/** Dominios aceptados para la URL de la ficha de un cliente. */
export const DOMINIOS_ACONT = ['acont.app', 'acont.com.ar'];

/** Archivos que deja el bot en la carpeta de cada cliente. */
export const ARCHIVOS_REPORTE = {
  estado: 'informe_estado.png',
  grafico: 'grafico_facturacion.png',
  deuda: 'deuda.png',
  mail: 'reporte.eml',
} as const;

/** Datos del mail (destinatarios, asunto y HTML con cid:) para subirlo a Gmail. */
export const ARCHIVO_DATOS_MAIL = 'mail.json';
