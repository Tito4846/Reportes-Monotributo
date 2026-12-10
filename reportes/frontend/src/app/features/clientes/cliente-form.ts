import { Component, ElementRef, effect, inject, input, model, output, signal, untracked, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Icono } from '../../ui/icono';
import { Avatar } from '../../ui/avatar';
import { formatearCuit, limpiarCuit } from '../../core/cuit';
import { mensajeDeError } from '../../core/services/api.service';
import { ClientesStore } from '../../core/services/clientes.store';
import type { Cliente } from '@shared/models';

/**
 * Alta y edición de un cliente: en el panel de la derecha de Clientes (`enPanel`)
 * o, en pantallas angostas, en un panel que se abre desde el costado.
 * Solo pide nombre, CUIT y mail: la ficha de Acont la encuentra el bot por CUIT.
 */
@Component({
  selector: 'app-cliente-form',
  imports: [NgTemplateOutlet, Icono, Avatar],
  templateUrl: './cliente-form.html',
})
export class ClienteForm {
  private readonly store = inject(ClientesStore);
  private readonly dialogo = viewChild<ElementRef<HTMLDialogElement>>('dialogo');

  readonly abierto = model(false);
  /** null = cliente nuevo. */
  readonly cliente = input<Cliente | null>(null);
  /** Se muestra dentro de la página (panel de la derecha) en vez de en una ventana. */
  readonly enPanel = input(false);
  readonly guardado = output<string>();

  protected readonly nombre = signal('');
  protected readonly cuit = signal('');
  protected readonly email = signal('');
  protected readonly olvidarFicha = signal(false);
  protected readonly intentado = signal(false);
  protected readonly guardando = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly formatear = formatearCuit;

  constructor() {
    // Cada vez que se abre (o cambia el cliente), se cargan sus datos.
    effect(() => {
      const abierto = this.abierto();
      const c = this.cliente();
      untracked(() => {
        if (abierto) {
          this.nombre.set(c?.nombre ?? '');
          this.cuit.set(c ? formatearCuit(c.cuit) : '');
          this.email.set(c?.email ?? '');
          this.olvidarFicha.set(false);
          this.intentado.set(false);
          this.error.set(null);
        }
        const d = this.dialogo()?.nativeElement;
        if (d && abierto && !d.open) d.showModal();
        if (d && !abierto && d.open) d.close();
      });
    });
  }

  protected cuitInvalido() {
    return limpiarCuit(this.cuit()).length !== 11;
  }

  protected mailInvalido() {
    const m = this.email().trim();
    return !!m && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m);
  }

  protected async guardar() {
    this.intentado.set(true);
    if (!this.nombre().trim() || this.cuitInvalido() || this.mailInvalido()) {
      this.error.set('Revisá los campos marcados: el CUIT tiene que tener 11 dígitos.');
      return;
    }
    const previo = this.cliente();
    const datos: Cliente = {
      nombre: this.nombre().trim(),
      cuit: limpiarCuit(this.cuit()),
      email: this.email().trim(),
    };
    // Se conserva la ficha encontrada, salvo que se pida buscarla de nuevo o cambie el CUIT.
    if (previo?.url_ficha && !this.olvidarFicha() && previo.cuit === datos.cuit) datos.url_ficha = previo.url_ficha;
    else if (previo) datos.url_ficha = '';

    this.guardando.set(true);
    this.error.set(null);
    try {
      await this.store.guardar(datos, previo?.cuit ?? null);
      this.guardado.emit(datos.nombre);
      this.abierto.set(false);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.guardando.set(false);
    }
  }

  protected async eliminar() {
    const c = this.cliente();
    if (!c || !confirm(`¿Eliminar a «${c.nombre}» de la lista de clientes?`)) return;
    this.guardando.set(true);
    try {
      await this.store.eliminar(c.cuit);
      this.abierto.set(false);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.guardando.set(false);
    }
  }
}
