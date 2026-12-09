import { Component, ElementRef, effect, inject, input, model, output, signal, untracked, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { formatearCuit, limpiarCuit } from '../../core/cuit';
import { mensajeDeError } from '../../core/services/api.service';
import { ClientesStore } from '../../core/services/clientes.store';
import type { Cliente } from '../../core/models';

/**
 * Alta y edición de un cliente (igual que en control-fct). En pantallas anchas
 * va en el panel de la derecha (`enPanel`), al lado de la lista; en las
 * chicas, en un <dialog>. Solo pide nombre, CUIT y mail: la ficha de Acont la
 * encuentra el bot por CUIT.
 */
@Component({
  selector: 'app-cliente-form',
  imports: [NgTemplateOutlet],
  template: `
    @if (enPanel()) {
      @if (abierto()) {
        <section class="mf-panel cl-form-panel" aria-labelledby="t-cliente-form">
          <ng-container *ngTemplateOutlet="contenido" />
        </section>
      }
    } @else {
      <dialog #dialogo (close)="abierto.set(false)" aria-labelledby="t-cliente-form" class="mf-dialogo w-[min(36rem,calc(100vw-2rem))]">
        <ng-container *ngTemplateOutlet="contenido" />
      </dialog>
    }

    <ng-template #contenido>
      <form (submit)="$event.preventDefault(); guardar()" novalidate>
        <header class="mf-panel-titulo !mb-0 border-b border-borde px-5 py-4">
          <div class="min-w-0 flex-1">
            <h2 id="t-cliente-form">{{ cliente() ? 'Editar cliente' : 'Nuevo cliente' }}</h2>
            <span class="mf-sub">Con el CUIT el bot encuentra solo su ficha en Acont.</span>
          </div>
          <button type="button" class="mf-icono-btn" (click)="abierto.set(false)" aria-label="Cerrar">✕</button>
        </header>

        <div class="cl-form-cuerpo flex flex-col gap-4 overflow-y-auto px-5 py-4">
          <label class="mf-campo">
            <span>Nombre o razón social</span>
            <input class="mf-input" name="nombre" [value]="nombre()" (input)="nombre.set($any($event.target).value)"
              [attr.aria-invalid]="intentado() && !nombre().trim()" placeholder="Como querés que figure en el mail" />
            <small class="mf-ayuda">Va en el saludo y el asunto del mail, y es el nombre de su carpeta.</small>
          </label>

          <label class="mf-campo">
            <span>CUIT</span>
            <input class="mf-input mono" name="cuit" inputmode="numeric" [value]="cuit()" (input)="cuit.set($any($event.target).value)"
              (blur)="cuit.set(formatear(cuit()))" placeholder="20-12345678-9" [attr.aria-invalid]="intentado() && cuitInvalido()" />
            <small class="mf-ayuda">El mismo con el que el cliente figura en Acont.</small>
          </label>

          <label class="mf-campo">
            <span>Mail del cliente <em>(opcional)</em></span>
            <input class="mf-input" type="email" name="email" autocomplete="email" [value]="email()" (input)="email.set($any($event.target).value)"
              placeholder="cliente@mail.com" [attr.aria-invalid]="intentado() && mailInvalido()" />
            <small class="mf-ayuda">A quién va dirigido el mail del reporte. Si lo dejás vacío, se arma para el estudio.</small>
          </label>

          @if (cliente()?.url_ficha; as url) {
            <div class="mf-aviso mf-aviso-ok !py-2.5 text-sm">
              <strong>Ficha en Acont ubicada.</strong>
              <p class="flex flex-wrap items-center gap-x-3">
                <a class="mf-btn-link !min-h-0 !p-0" [href]="url" target="_blank" rel="noopener">Abrir ficha ↗</a>
                <button type="button" class="mf-btn-link !min-h-0 !p-0 !text-[var(--color-tenue)]" (click)="olvidarFicha.set(!olvidarFicha())">
                  {{ olvidarFicha() ? 'Se va a volver a buscar ✓' : 'Volver a buscarla' }}
                </button>
              </p>
            </div>
          } @else if (cliente()) {
            <p class="mf-ayuda m-0">La ficha en Acont se busca sola la primera vez que se genere su reporte.</p>
          }

          @if (error(); as e) {
            <div class="mf-aviso mf-aviso-error" role="alert"><strong>No se pudo guardar.</strong><p>{{ e }}</p></div>
          }
        </div>

        <footer class="flex items-center gap-2 border-t border-borde px-5 py-4">
          @if (cliente()) {
            <button type="button" class="mf-btn mf-btn-peligro mf-btn-chico" (click)="eliminar()" [disabled]="guardando()">Eliminar</button>
          }
          <span class="flex-1"></span>
          <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" (click)="abierto.set(false)">Cancelar</button>
          <button type="submit" class="mf-btn mf-btn-chico" [disabled]="guardando()">{{ guardando() ? 'Guardando…' : 'Guardar' }}</button>
        </footer>
      </form>
    </ng-template>
  `,
})
export class ClienteForm {
  private readonly store = inject(ClientesStore);
  private readonly dialogo = viewChild<ElementRef<HTMLDialogElement>>('dialogo');

  /** En el panel de la derecha (pantalla ancha) o en un diálogo. */
  readonly enPanel = input(false);
  readonly abierto = model(false);
  /** null = cliente nuevo. */
  readonly cliente = input<Cliente | null>(null);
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
