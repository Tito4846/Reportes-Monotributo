import type { BorradorGmail, Proceso, ResultadoCliente, ResumenBorradores } from '@shared/models';
import { EMAIL_CC, NOMBRE_CC } from '../config';
import { gmailUsuario, modoPrueba } from '../datos/ajustes';
import { emlParaBorrador } from '../datos/ejecuciones';
import { casillaParaBorradores, crearBorrador, estadoGmail, verificarConfiguracionGmail, type ConfiguracionGmail } from './gmail-api';

/**
 * Borradores de Gmail para los reportes (Gmail API, users.drafts.create; nunca
 * se usa messages.send):
 * - «De»: el alias del grupo (Monotributo - Piccinini & Asociados SA
 *   <monotributistas@…>) si la casilla lo tiene en «Enviar como»; si no,
 *   la casilla del operador, con un aviso (ver verificarConfiguracionGmail).
 * - «Para»: el mail del cliente (en modo prueba, la casilla del operador).
 * - «Cc»: Monotributistas - Piccinini y Asociados SA <monotributistas@…>.
 * - Asunto «Reporte del estado del monotributo {Mes} - {Apellido, Nombre}».
 * - HTML del reporte + firma, con los gráficos PNG inline (cid:, multipart/related).
 */

/** Lo que se prepara una vez por lote: casilla, diagnóstico y modo prueba. */
export interface PreparacionBorradores {
  config: ConfiguracionGmail;
  prueba: boolean;
}

/** ¿Se pueden crear borradores ahora? Devuelve el motivo si no. */
export async function motivoSinBorradores(): Promise<string | null> {
  const cuenta = gmailUsuario();
  if (!cuenta) return 'no hay casilla elegida para los borradores';
  const { configurado, direcciones } = await estadoGmail();
  if (!configurado) return 'falta configurar Gmail (credenciales de Google)';
  if (!direcciones.includes(cuenta)) return `la casilla ${cuenta} no está conectada`;
  return null;
}

/** Casilla elegida + diagnóstico del alias y la firma. Tira error si no se puede. */
export async function prepararBorradores(): Promise<PreparacionBorradores> {
  const cuenta = gmailUsuario();
  if (!cuenta) throw new Error('Elegí la casilla de Gmail donde guardar los borradores.');
  if (!(await estadoGmail()).configurado) throw new Error('Falta configurar Gmail: tocá «Configurar Gmail» en Ejecuciones.');
  const config = await verificarConfiguracionGmail(await casillaParaBorradores(cuenta));
  return { config, prueba: modoPrueba() };
}

/** Crea el borrador de un cliente con lo ya preparado. Tira error si no se pudo. */
export async function borradorConPreparacion(p: Proceso, cuit: string, prep: PreparacionBorradores): Promise<BorradorGmail> {
  const { config, prueba } = prep;
  const eml = await emlParaBorrador(p, cuit, config.firma, config.remitente, {
    cc: `"${NOMBRE_CC.replace(/"/g, '')}" <${EMAIL_CC}>`,
    para: prueba ? config.operador : undefined,
  });
  if (!eml) throw new Error('El mail de ese cliente no está.');
  const { id, url } = await crearBorrador(eml, config.operador);
  return { id, casilla: config.operador, url, prueba, remitente: config.remitente, grupoActivo: config.grupoActivo, cuando: new Date().toISOString() };
}

/** Un solo cliente (botón «Subir a Gmail»). */
export async function crearBorradorCliente(p: Proceso, cuit: string): Promise<BorradorGmail> {
  return borradorConPreparacion(p, cuit, await prepararBorradores());
}

/** Resumen del lote a partir de lo que quedó en cada resultado. */
export function resumirBorradores(prep: PreparacionBorradores, resultados: ResultadoCliente[]): ResumenBorradores {
  const con = resultados.filter((r) => r.borrador);
  return {
    cuenta: prep.config.operador,
    remitente: prep.config.remitente,
    grupoActivo: prep.config.grupoActivo,
    prueba: prep.prueba,
    ...(prep.config.aviso ? { aviso: prep.config.aviso } : {}),
    creados: con.filter((r) => r.borrador!.id).map((r) => ({ cuit: r.cuit, nombre: r.nombre, draftId: r.borrador!.id })),
    errores: con.filter((r) => !r.borrador!.id).map((r) => ({ cuit: r.cuit, nombre: r.nombre, error: r.borrador!.error ?? 'Error desconocido' })),
  };
}

/**
 * Lote: crea el borrador de cada cliente indicado (los que tienen reporte).
 * Si falla uno, queda anotado en su resultado y sigue con el siguiente.
 */
export async function crearBorradoresLote(p: Proceso, cuits: string[], log: (m: string) => void = console.log): Promise<ResumenBorradores> {
  const prep = await prepararBorradores();
  if (prep.config.aviso) log(`⚠ ${prep.config.aviso}`);
  const lote: ResultadoCliente[] = [];
  for (const cuit of cuits) {
    const r = p.resultados.find((x) => x.cuit === cuit && x.ok);
    if (!r) continue;
    lote.push(r);
    try {
      r.borrador = await borradorConPreparacion(p, cuit, prep);
      log(`✉ Borrador de ${r.nombre} en ${r.borrador.casilla} · id ${r.borrador.id}`);
    } catch (e) {
      r.borrador = { id: '', casilla: prep.config.operador, cuando: new Date().toISOString(), error: (e as Error).message };
      log(`✖ No se pudo crear el borrador de ${r.nombre}: ${r.borrador.error}`);
    }
  }
  return resumirBorradores(prep, lote);
}
