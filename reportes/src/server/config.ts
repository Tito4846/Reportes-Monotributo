import { join, resolve } from 'node:path';

/**
 * Carpeta donde se guardan los datos locales (clientes.json, el perfil de
 * Chrome del bot y las capturas). Se puede cambiar con DATA_DIR.
 */
export const DATA_DIR = resolve(process.env['DATA_DIR'] || join(process.cwd(), 'data'));

export const RUTA_CLIENTES = join(DATA_DIR, 'clientes.json');
export const CARPETA_PERFIL_BOT = join(DATA_DIR, 'Perfil_Bot');
/** Una subcarpeta por ejecución (su id) y, adentro, una por cliente. */
export const CARPETA_SALIDA_DEFAULT = join(DATA_DIR, 'salida');
/** Historial: un .json por ejecución con sus resultados y su registro. */
export const CARPETA_EJECUCIONES = join(DATA_DIR, 'ejecuciones');

/** Datos del estudio contable (remitente del mail y destino si el cliente no tiene mail). */
export const EMAIL_ESTUDIO = process.env['EMAIL_ESTUDIO'] || 'julian.sidders@estudiopiccinini.com.ar';
export const EMAIL_CC = process.env['EMAIL_CC'] || 'monotributistas@estudiopiccinini.com.ar';

/**
 * Acont: acont.com.ar es el sitio institucional; el login de estudios y las
 * fichas de clientes viven en la app (www.acont.app). Se pueden cambiar con
 * ACONT_SITIO / ACONT_APP / ACONT_URL_CLIENTES sin tocar el código del bot.
 */
export const ACONT_SITIO = (process.env['ACONT_SITIO'] || 'https://acont.com.ar').replace(/\/$/, '');
export const ACONT_APP = (process.env['ACONT_APP'] || 'https://www.acont.app').replace(/\/$/, '');
export const URL_LOGIN_ACONT = `${ACONT_APP}/estudio/login/`;
/** Listado de clientes del estudio: ahí el bot busca la ficha de cada uno por CUIT. */
export const URL_CLIENTES_ACONT = process.env['ACONT_URL_CLIENTES'] || `${ACONT_APP}/estudio/clientes/`;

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
