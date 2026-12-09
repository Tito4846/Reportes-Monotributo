import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import type { Cliente, ResultadoCorreosAcont, ResultadoImportacion, ResultadoTraerAcont } from '../models';

/** Lista de clientes y la selección para procesar, compartidas entre pantallas. */
@Injectable({ providedIn: 'root' })
export class ClientesStore {
  private readonly api = inject(ApiService);

  readonly lista = signal<Cliente[]>([]);
  readonly cargando = signal(true);
  readonly seleccion = signal<ReadonlySet<string>>(new Set());

  readonly seleccionados = computed(() => this.lista().filter((c) => this.seleccion().has(c.cuit)));
  /** Ya tienen la ficha de Acont ubicada (la encontró el bot). */
  readonly conFicha = computed(() => this.lista().filter((c) => !!c.url_ficha).length);
  readonly sinMail = computed(() => this.lista().filter((c) => !c.email).length);

  async cargar() {
    this.cargando.set(true);
    try {
      this.lista.set(await firstValueFrom(this.api.listarClientes()));
    } finally {
      this.cargando.set(false);
    }
  }

  async guardar(c: Cliente, cuitOriginal: string | null) {
    const lista = await firstValueFrom(
      cuitOriginal ? this.api.actualizarCliente(cuitOriginal, c) : this.api.crearCliente(c),
    );
    this.lista.set(lista);
    if (cuitOriginal && cuitOriginal !== c.cuit && this.seleccion().has(cuitOriginal)) {
      this.marcar(cuitOriginal, false);
      this.marcar(c.cuit, true);
    }
  }

  async importar(lista: Partial<Cliente>[]): Promise<ResultadoImportacion> {
    const r = await firstValueFrom(this.api.importarClientes(lista));
    this.lista.set(r.lista);
    return r;
  }

  async traerDeAcont(cuitEstudio: string, password: string): Promise<ResultadoTraerAcont> {
    const r = await firstValueFrom(this.api.traerDeAcont(cuitEstudio, password));
    this.lista.set(r.lista);
    return r;
  }

  async correosAcont(datos: unknown): Promise<ResultadoCorreosAcont> {
    const r = await firstValueFrom(this.api.correosAcont(datos));
    this.lista.set(r.lista);
    return r;
  }

  async eliminar(cuit: string) {
    this.lista.set(await firstValueFrom(this.api.eliminarCliente(cuit)));
    this.marcar(cuit, false);
  }

  marcar(cuit: string, marcado: boolean) {
    this.seleccion.update((s) => {
      const n = new Set(s);
      if (marcado) n.add(cuit);
      else n.delete(cuit);
      return n;
    });
  }

  marcarVarios(cuits: string[]) {
    this.seleccion.update((s) => new Set([...s, ...cuits]));
  }

  limpiar() {
    this.seleccion.set(new Set());
  }
}
