import type { BorradorGmail, Proceso } from '@shared/models';
import { EMAIL_CC } from '../config';
import { gmailUsuario, modoPrueba } from '../datos/ajustes';
import { emlParaBorrador } from '../datos/ejecuciones';
import { crearBorrador, destinoDelBorrador, estadoGmail } from './gmail-api';

/**
 * Borradores de Gmail para los reportes (Gmail API, users.drafts.create; nunca
 * se envía nada):
 * - «De»: no se fuerza; Gmail pone la casilla del operador que dio el permiso.
 * - «Para»: el mail del cliente (en modo prueba, la casilla del operador).
 * - «Cc»: siempre monotributistas@estudiopiccinini.com.ar (EMAIL_CC).
 * - Asunto «Reporte del estado del monotributo {Mes} - {Apellido, Nombre}».
 * - HTML del reporte con los gráficos PNG inline (cid:, multipart/related) y la firma.
 */

/** ¿Se pueden crear borradores ahora? Devuelve el motivo si no. */
export async function motivoSinBorradores(): Promise<string | null> {
  const cuenta = gmailUsuario();
  if (!cuenta) return 'no hay casilla elegida para los borradores';
  const { configurado, direcciones } = await estadoGmail();
  if (!configurado) return 'falta configurar Gmail (credenciales de Google)';
  if (!direcciones.includes(cuenta)) return `la casilla ${cuenta} no está conectada`;
  return null;
}

/** Crea el borrador del cliente en la casilla elegida. Tira error si no se pudo. */
export async function crearBorradorCliente(p: Proceso, cuit: string): Promise<BorradorGmail> {
  const cuenta = gmailUsuario();
  if (!cuenta) throw new Error('Elegí la casilla de Gmail donde guardar los borradores.');
  const { configurado } = await estadoGmail();
  if (!configurado) throw new Error('Falta configurar Gmail: tocá «Configurar Gmail» en Ejecuciones.');
  // La casilla elegida, o una conectada que la tenga en «Enviar como».
  const destino = await destinoDelBorrador(cuenta);
  const prueba = modoPrueba();
  const eml = await emlParaBorrador(p, cuit, destino.firma, destino.remitente, {
    cc: EMAIL_CC,
    para: prueba ? destino.casilla : undefined,
  });
  if (!eml) throw new Error('El mail de ese cliente no está.');
  const { id, url } = await crearBorrador(eml, destino.casilla);
  return { id, casilla: destino.casilla, url, prueba, cuando: new Date().toISOString() };
}
