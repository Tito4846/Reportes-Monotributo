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

  /** El servidor (en esta PC) aprieta Ctrl+V en Gmail cuando se abre. */
  pegarMail() {
    return this.http.post<void>('/api/mail/pegar', {});
  }
}

/** El problema en una frase que entienda quien usa la app. */
export function mensajeDeError(e: unknown): string {
  return explicar(e).detalle;
}
