import { Component, ElementRef, computed, effect, inject, model, signal, untracked, viewChild } from '@angular/core';
import { idDeFicha, leerCorreosAcont } from '@shared/correos-acont';
import { mensajeDeError } from '../../core/services/api.service';
import { AvisosService } from '../../core/services/avisos.service';
import { ClientesStore } from '../../core/services/clientes.store';
import { Icono } from '../../ui/icono';
import { leerClientesJson } from './clientes-json';

/**
 * Importar clientes pegando JSON: clientes (formato clientes.json, una lista o
 * uno solo) o la respuesta de Acont con los mails (`correos_clientes`).
 */
@Component({
  selector: 'app-importar-clientes',
  imports: [Icono],
  templateUrl: './importar-clientes.html',
})
export class ImportarClientes {
  private readonly store = inject(ClientesStore);
  private readonly avisos = inject(AvisosService);
  private readonly dialogo = viewChild.required<ElementRef<HTMLDialogElement>>('dialogo');

  readonly abierto = model(false);
  protected readonly error = signal<string | null>(null);
  protected readonly json = signal('');
  protected readonly importando = signal(false);

  constructor() {
    effect(() => {
      const abierto = this.abierto();
      const d = this.dialogo().nativeElement;
      untracked(() => {
        if (abierto && !d.open) {
          this.error.set(null);
          d.showModal();
        }
        if (!abierto && d.open) d.close();
      });
    });
  }

  protected cerrar() {
    if (!this.importando()) this.abierto.set(false);
  }

  /** Lo pegado es la respuesta de Acont con los mails (correos_clientes). */
  protected readonly correosPegados = computed(() => {
    const t = this.json().trim();
    if (!t.includes('correos_clientes')) return null;
    try {
      const datos = JSON.parse(t) as unknown;
      const correos = leerCorreosAcont(datos);
      if (!correos) return null;
      const ids = new Set(this.store.lista().map((c) => idDeFicha(c.url_ficha)).filter(Boolean));
      return { datos, total: Object.keys(correos).length, coinciden: Object.keys(correos).filter((id) => ids.has(id)).length };
    } catch {
      return null;
    }
  });

  protected readonly lecturaJson = computed(() => {
    if (!this.json().trim() || this.correosPegados()) return null;
    try {
      const cuits = new Set(this.store.lista().map((c) => c.cuit));
      const clientes = leerClientesJson(this.json()).map((c) => ({ ...c, existe: cuits.has(c.cuit) }));
      return { clientes, error: null };
    } catch (e) {
      return { clientes: [], error: mensajeDeError(e) };
    }
  });

  protected readonly textoCargar = computed(() => {
    if (this.correosPegados()) return 'Cargar mails';
    const n = this.lecturaJson()?.clientes.length ?? 0;
    return n > 1 ? `Cargar ${n} clientes` : 'Cargar cliente';
  });

  protected async importarJson(): Promise<void> {
    if (this.importando()) return;
    this.importando.set(true);
    this.error.set(null);
    try {
      const cp = this.correosPegados();
      if (cp) {
        const r = await this.store.correosAcont(cp.datos);
        const m = [`Se cargó el mail de ${r.asignados.length} ${r.asignados.length === 1 ? 'cliente' : 'clientes'}${r.asignados.length ? ': ' + r.asignados.join(', ') : ''}.`];
        if (r.soloEstudio) m.push(`${r.soloEstudio} tienen en Acont el mail del estudio: siguen sin mail propio.`);
        if (r.sinCliente) m.push(`${r.sinCliente} son de fichas que no coinciden con ningún cliente de la lista.`);
        this.avisos.mostrar('ok', m, 'Mails cargados');
      } else {
        const r = await this.store.importar(leerClientesJson(this.json()));
        this.avisos.mostrar('ok', [
          ...(r.agregados.length ? [`Se agregó: ${r.agregados.join(', ')}.`] : []),
          ...(r.actualizados.length ? [`Se actualizó: ${r.actualizados.join(', ')}.`] : []),
        ], 'Clientes cargados');
      }
      this.json.set('');
      this.abierto.set(false);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.importando.set(false);
    }
  }
}
