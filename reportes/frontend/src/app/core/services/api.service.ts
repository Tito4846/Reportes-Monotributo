import { HttpClient } from '@angular/common/http';
import { explicar } from '../explicar';
import { Injectable, inject } from '@angular/core';
import type {
  Cliente,
  EstadoSistema,
  MailParaGmail,
  Proceso,
  ResultadoImportacion,
  ResumenEjecucion,
  ResultadoCorreosAcont,
  SolicitudProceso,
} from '@shared/models';

/** Llamadas a la API del servidor (src/server/api.ts). */
@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);

  listarClientes() {
    return this.http.get<Cliente[]>('/api/clientes');
  }

  crearCliente(c: Cliente) {
    return this.http.post<Cliente[]>('/api/clientes', c);
  }

  actualizarCliente(cuitOriginal: string, c: Cliente) {
    return this.http.put<Cliente[]>(`/api/clientes/${encodeURIComponent(cuitOriginal)}`, c);
  }

  traerClientesAcont(cuitEstudio: string, password: string) {
    return this.http.post<ResultadoImportacion & { leidos: number }>('/api/clientes/traer-acont', { cuitEstudio, password });
  }

  importarClientes(lista: Partial<Cliente>[]) {
    return this.http.post<ResultadoImportacion>('/api/clientes/importar', lista);
  }

  /** Completa mails con los correos de Acont (la respuesta con `correos_clientes`). */
  correosAcont(datos: unknown) {
    return this.http.post<ResultadoCorreosAcont>('/api/clientes/correos-acont', datos);
  }

  eliminarCliente(cuit: string) {
    return this.http.delete<Cliente[]>(`/api/clientes/${encodeURIComponent(cuit)}`);
  }

  estado() {
    return this.http.get<EstadoSistema>('/api/estado');
  }

  /** ¿Hay una versión nueva de la app instalada? (en desarrollo, nunca) */
  buscarActualizacion(forzar = false) {
    return this.http.get<{ actual: string; nueva?: string; notas?: string }>(`/api/actualizacion${forzar ? '?forzar=1' : ''}`);
  }

  instalarActualizacion() {
    return this.http.post<{ version: string }>('/api/actualizacion/instalar', {});
  }

  estadoProceso() {
    return this.http.get<Proceso>('/api/proceso');
  }

  iniciarProceso(s: SolicitudProceso) {
    return this.http.post<Proceso>('/api/proceso', s);
  }

  listarEjecuciones() {
    return this.http.get<ResumenEjecucion[]>('/api/ejecuciones');
  }

  ejecucion(id: string) {
    return this.http.get<Proceso>(`/api/ejecuciones/${encodeURIComponent(id)}`);
  }

  eliminarEjecucion(id: string) {
    return this.http.delete<ResumenEjecucion[]>(`/api/ejecuciones/${encodeURIComponent(id)}`);
  }

  /** El mail de un cliente con las imágenes adentro, para verlo y subirlo a Gmail. */
  mailGmail(id: string, cuit: string) {
    return this.http.get<MailParaGmail>(`/api/ejecuciones/${encodeURIComponent(id)}/mail/${encodeURIComponent(cuit)}`);
  }

  cancelarProceso() {
    return this.http.post<Proceso>('/api/proceso/cancelar', {});
  }

  /** Sube el JSON de credenciales OAuth de Google Cloud. */
  credencialesGmail(json: unknown) {
    return this.http.post<{ ok: boolean }>('/api/gmail/credenciales', json);
  }

  /** Guarda en el servidor el Gmail de «Nuevo reporte». */
  guardarCuentaGmail(gmail: string) {
    return this.http.put<{ cuenta: string | null }>('/api/gmail/cuenta', { gmail });
  }

  /** Gmail API: ¿hay credenciales y cuenta conectada? */
  estadoGmail() {
    return this.http.get<{ configurado: boolean; conectado: boolean; cuenta: string | null }>('/api/gmail/estado');
  }

  /** Sube el mail del cliente a Borradores de Gmail (Gmail API). */
  borradorGmail(id: string, cuit: string) {
    return this.http.post<{ id: string; url: string }>(
      `/api/ejecuciones/${encodeURIComponent(id)}/borrador/${encodeURIComponent(cuit)}`,
      {},
    );
  }

  /** El servidor (en esta PC) aprieta Ctrl+V en Gmail cuando se abre. */
  pegarMail() {
    return this.http.post<void>('/api/mail/pegar', {});
  }
}

/** El problema en una frase que entienda quien usa la app. */
export function mensajeDeError(e: unknown): string {
  return explicar(e).detalle;
}
