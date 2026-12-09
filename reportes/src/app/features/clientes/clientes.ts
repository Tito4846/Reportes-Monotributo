import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { CuitPipe } from '../../core/cuit';
import { mensajeDeError } from '../../core/services/api.service';
import { ClientesStore } from '../../core/services/clientes.store';
import { Encabezado } from '../../core/ui/encabezado';
import type { Cliente } from '../../core/models';
import { ClienteForm } from './cliente-form';
import { leerClientesJson } from './clientes-json';
import { idDeFicha, leerCorreosAcont } from '../../core/correos-acont';

type Filtro = 'todos' | 'con_ficha' | 'a_buscar' | 'sin_mail';

/**
 * Clientes, con la misma disposición que en control-fct: listado con filtros a
 * la izquierda y, a la derecha, el resumen o el cliente que se está editando.
 */
@Component({
  selector: 'app-clientes',
  imports: [NgTemplateOutlet, CuitPipe, Encabezado, ClienteForm],
  template: `
    <app-encabezado titulo="Clientes" bajada="Con nombre y CUIT alcanza." />

    @if (guardadoRecien(); as g) {
      <div class="mf-aviso mf-aviso-ok flex items-start gap-3" role="status">
        <span class="flex-1">Se guardó {{ g }}.</span>
        <button type="button" class="mf-icono-btn !h-7 !w-7" (click)="guardadoRecien.set(null)" aria-label="Cerrar">✕</button>
      </div>
    }
    @if (avisoJson(); as a) {
      <div class="mf-aviso flex items-start gap-3" [class.mf-aviso-ok]="a.nivel === 'ok'" [class.mf-aviso-error]="a.nivel === 'error'" role="status">
        <div class="flex-1">@for (m of a.mensajes; track $index) { <p class="!m-0">{{ m }}</p> }</div>
        <button type="button" class="mf-icono-btn !h-7 !w-7" (click)="avisoJson.set(null)" aria-label="Cerrar">✕</button>
      </div>
    }

    <!-- Lista a la izquierda; a la derecha el resumen o el cliente que se está editando -->
    <div class="cl-grilla rm-llenar" [class.cl-grilla-con-panel]="anchoGrande()">
      <section class="mf-panel" aria-labelledby="t-lista">
        <div class="mf-panel-titulo">
          <h2 id="t-lista">Listado</h2>
          <span class="mf-sub">{{ visibles().length }} de {{ store.lista().length }}</span>
          <div class="mf-filtros">
            <input class="mf-input !w-64" type="search" [value]="busqueda()" (input)="busqueda.set($any($event.target).value)" placeholder="Buscar nombre, CUIT o mail…" aria-label="Buscar cliente" />
            @if (!anchoGrande()) { <button type="button" class="mf-btn mf-btn-chico" (click)="abrir(null)">+ Nuevo</button> }
          </div>
        </div>

        <!-- Filtros de un clic, con su cantidad -->
        <div class="cl-filtros" role="group" aria-label="Filtrar clientes">
          @for (f of filtros(); track f.id) {
            <button type="button" class="cl-filtro" [class.activo]="filtro() === f.id" [class.cl-filtro-alerta]="f.alerta && f.cantidad > 0"
              [attr.aria-pressed]="filtro() === f.id" (click)="filtro.set(f.id)">
              {{ f.texto }} <span class="cl-filtro-num">{{ f.cantidad }}</span>
            </button>
          }
        </div>

        <div class="mf-scroll rm-tabla-scroll">
          <table class="mf-tabla">
            <thead>
              <tr>
                <th>Cliente</th>
                <th>CUIT</th>
                <th>Mail</th>
                <th>Ficha en Acont</th>
                <th><span class="sr-only">Acciones</span></th>
              </tr>
            </thead>
            <tbody>
              @for (c of visibles(); track c.cuit) {
                <tr class="mf-fila" [class.mf-fila-activa]="formAbierto() && editando()?.cuit === c.cuit" (click)="abrir(c)">
                  <td class="max-w-[18rem] truncate font-semibold" [title]="c.nombre">{{ c.nombre }}</td>
                  <td class="mono whitespace-nowrap">{{ c.cuit | cuit }}</td>
                  <td class="max-w-[16rem] truncate" [title]="c.email ?? ''">
                    @if (c.email) { {{ c.email }} } @else { <span class="mf-badge mf-badge-aviso" title="El mail se arma para el estudio">Sin mail</span> }
                  </td>
                  <td>
                    @if (c.url_ficha) {
                      <a class="mf-badge mf-badge-ok no-underline" [href]="c.url_ficha" target="_blank" rel="noopener" (click)="$event.stopPropagation()" title="Abrir la ficha en Acont">Ubicada ↗</a>
                    } @else {
                      <span class="mf-badge mf-badge-acento" title="El bot la busca por CUIT al generar el reporte">Se busca sola</span>
                    }
                  </td>
                  <td class="num">
                    <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" (click)="$event.stopPropagation(); abrir(c)" [attr.aria-label]="'Editar ' + c.nombre">Editar</button>
                  </td>
                </tr>
              } @empty {
                <tr>
                  <td colspan="5" class="mf-tenue">
                    @if (store.cargando()) {
                      Cargando clientes…
                    } @else if (busqueda() || filtro() !== 'todos') {
                      Nada que mostrar con esos filtros.
                    } @else {
                      <div class="cf-vacio !my-2">
                        <strong>Todavía no hay clientes</strong>
                        <p>Con nombre y CUIT alcanza.</p>
                        <button type="button" class="mf-btn" (click)="abrir(null)">+ Cargar el primero</button>
                      </div>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </section>

      @if (anchoGrande()) {
        <aside class="cl-lado" aria-label="Detalle del cliente">
          @if (formAbierto()) {
            <app-cliente-form [enPanel]="true" [(abierto)]="formAbierto" [cliente]="editando()" (guardado)="guardadoRecien.set($event)" />
          } @else {
            <section class="mf-panel cl-resumen" aria-labelledby="t-resumen-cl">
              <h2 id="t-resumen-cl">Resumen</h2>
              <dl>
                <div><dt>Clientes</dt><dd>{{ store.lista().length }}</dd></div>
                <div><dt>Con ficha ubicada</dt><dd class="cl-ok">{{ store.conFicha() }}</dd></div>
                <div><dt>Ficha a buscar</dt><dd>{{ store.lista().length - store.conFicha() }}</dd></div>
                <div><dt>Sin mail</dt><dd [class.cl-mal]="store.sinMail() > 0">{{ store.sinMail() }}</dd></div>
              </dl>
              <p class="mf-tenue m-0 text-sm">Tocá uno para editarlo.</p>
              <button type="button" class="mf-btn w-full" (click)="abrir(null)">+ Nuevo cliente</button>
            </section>
            <ng-container *ngTemplateOutlet="cuadroAcont" />
            <ng-container *ngTemplateOutlet="cuadroJson" />
          }
        </aside>
      }
    </div>

    @if (!anchoGrande()) {
      <ng-container *ngTemplateOutlet="cuadroAcont" />
      <ng-container *ngTemplateOutlet="cuadroJson" />
    }

    <!-- Pegar clientes en JSON: se ve qué detectó y se guarda con «Cargar». -->
    <!-- Traer de Acont: el bot entra con el CUIT y la clave del estudio y carga todos sus clientes. -->
    <ng-template #cuadroAcont>
      <section class="mf-panel cl-json" aria-labelledby="t-acont">
        <header class="cl-json-cab">
          <span class="cl-json-icono" aria-hidden="true">⇣</span>
          <div>
            <h2 id="t-acont">Traer de Acont</h2>
            <p>Carga todos los clientes del estudio con su ficha.</p>
          </div>
        </header>
        <form class="flex flex-col gap-2" (submit)="$event.preventDefault(); traerDeAcont()" novalidate>
          <input class="mf-input mono" inputmode="numeric" autocomplete="username" placeholder="CUIT del estudio" aria-label="CUIT del estudio"
            [value]="cuitEstudio()" (input)="cuitEstudio.set($any($event.target).value)" [disabled]="trayendo()" />
          <input class="mf-input" type="password" autocomplete="current-password" placeholder="Contraseña de Acont" aria-label="Contraseña de Acont"
            [value]="claveAcont()" (input)="claveAcont.set($any($event.target).value)" [disabled]="trayendo()" />
          <button type="submit" class="mf-btn mf-btn-chico inline-flex items-center justify-center gap-2" [disabled]="trayendo() || !puedeTraer()" [attr.aria-busy]="trayendo()">
            @if (trayendo()) {
              <span class="inline-block h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden="true"></span>
              Trayendo clientes…
            } @else {
              Traer clientes
            }
          </button>
          <span class="mf-tenue text-xs">{{ trayendo() ? 'Se abre Chrome: no lo cierres.' : 'La contraseña no se guarda.' }}</span>
        </form>
      </section>
    </ng-template>

    <ng-template #cuadroJson>
      <section class="mf-panel cl-json" aria-labelledby="t-json">
        <header class="cl-json-cab">
          <span class="cl-json-icono" aria-hidden="true">{{ '{ }' }}</span>
          <div>
            <h2 id="t-json">Cargar desde JSON</h2>
            <p>Pegá uno o varios clientes.</p>
          </div>
        </header>
        <textarea class="cl-json-texto" rows="5" spellcheck="false" autocomplete="off"
          placeholder='{"clientes": [{"nombre": "Pérez, Juan", "cuit": "20123456789", "email": "juan@mail.com"}]}'
          aria-label="JSON de clientes" aria-describedby="cl-json-estado" [value]="json()" (input)="json.set($any($event.target).value)"
          [disabled]="importando()"></textarea>
        <div id="cl-json-estado" class="cl-json-estado" aria-live="polite">
          @if (correosPegados(); as cp) {
            <span>Mails de Acont: <b>{{ cp.total }}</b> fichas · <b>{{ cp.coinciden }}</b> de tus clientes.</span>
          } @else if (lecturaJson(); as l) {
            @if (l.error) {
              <span class="cl-json-mal">{{ l.error }}</span>
            } @else {
              <ul class="cl-json-detectados">
                @for (c of l.clientes; track c.cuit) {
                  <li>
                    <span class="cl-json-nombre" [title]="c.nombre">{{ c.nombre }}</span>
                    <span class="mf-badge" [class.mf-badge-acento]="!c.existe" [class.mf-badge-aviso]="c.existe">{{ c.existe ? 'Se actualiza' : 'Nuevo' }}</span>
                  </li>
                }
              </ul>
            }
          } @else {
            <span class="mf-tenue">Si el CUIT existe, se actualiza.</span>
          }
        </div>
        <div class="cl-json-pie">
          @if (json()) {
            <button type="button" class="mf-btn-link" (click)="json.set('')" [disabled]="importando()">Limpiar</button>
          }
          <button type="button" class="mf-btn" (click)="importarJson()" [disabled]="(!lecturaJson()?.clientes?.length && !correosPegados()) || importando()">
            {{ importando() ? 'Guardando…' : textoCargar() }}
          </button>
        </div>
      </section>
    </ng-template>

    @if (!anchoGrande()) {
      <app-cliente-form [(abierto)]="formAbierto" [cliente]="editando()" (guardado)="guardadoRecien.set($event)" />
    }
  `,
})
export class Clientes {
  protected readonly store = inject(ClientesStore);

  protected readonly busqueda = signal('');
  protected readonly filtro = signal<Filtro>('todos');
  /** Pantalla ancha: el cliente se edita en el panel de la derecha, no en una ventana. */
  protected readonly anchoGrande = signal(typeof matchMedia !== 'undefined' && matchMedia('(min-width: 1024px)').matches);
  protected readonly formAbierto = signal(false);
  protected readonly editando = signal<Cliente | null>(null);
  protected readonly guardadoRecien = signal<string | null>(null);
  protected readonly avisoJson = signal<{ nivel: 'ok' | 'error'; mensajes: string[] } | null>(null);

  protected readonly visibles = computed(() => {
    const q = this.busqueda().trim().toLocaleLowerCase('es');
    const digitos = q.replace(/\D/g, '');
    return this.store
      .lista()
      .filter((c) => {
        const f = this.filtro();
        if (f === 'con_ficha') return !!c.url_ficha;
        if (f === 'a_buscar') return !c.url_ficha;
        if (f === 'sin_mail') return !c.email;
        return true;
      })
      .filter(
        (c) =>
          !q ||
          c.nombre.toLocaleLowerCase('es').includes(q) ||
          (c.email ?? '').toLocaleLowerCase('es').includes(q) ||
          (digitos.length >= 3 && c.cuit.includes(digitos)),
      );
  });

  protected readonly filtros = computed(() => {
    const total = this.store.lista().length;
    const conFicha = this.store.conFicha();
    return [
      { id: 'todos' as const, texto: 'Todos', cantidad: total, alerta: false },
      { id: 'con_ficha' as const, texto: 'Con ficha ubicada', cantidad: conFicha, alerta: false },
      { id: 'a_buscar' as const, texto: 'Ficha a buscar', cantidad: total - conFicha, alerta: false },
      { id: 'sin_mail' as const, texto: 'Sin mail', cantidad: this.store.sinMail(), alerta: true },
    ];
  });

  constructor() {
    if (typeof matchMedia !== 'undefined') {
      const consulta = matchMedia('(min-width: 1024px)');
      const cambiar = (e: MediaQueryListEvent) => this.anchoGrande.set(e.matches);
      consulta.addEventListener('change', cambiar);
      inject(DestroyRef).onDestroy(() => consulta.removeEventListener('change', cambiar));
    }
  }

  protected abrir(c: Cliente | null): void {
    this.editando.set(c);
    this.guardadoRecien.set(null);
    // Reabrir aunque ya esté abierto, para que tome el cliente nuevo.
    this.formAbierto.set(false);
    queueMicrotask(() => this.formAbierto.set(true));
  }

  // ---------- Traer de Acont ----------
  protected readonly cuitEstudio = signal(cuitRecordado());
  protected readonly claveAcont = signal('');
  protected readonly trayendo = signal(false);
  protected readonly puedeTraer = computed(() => this.cuitEstudio().replace(/\D/g, '').length === 11 && !!this.claveAcont());

  protected async traerDeAcont() {
    if (!this.puedeTraer() || this.trayendo()) return;
    this.trayendo.set(true);
    this.avisoJson.set(null);
    try {
      const r = await this.store.traerDeAcont(this.cuitEstudio().replace(/\D/g, ''), this.claveAcont());
      const partes = [`Se leyeron ${r.encontrados} clientes de Acont`];
      partes.push(r.agregados.length ? `${r.agregados.length} nuevos` : 'ninguno nuevo');
      if (r.conFicha.length) partes.push(`${r.conFicha.length} con la ficha ubicada`);
      if (r.conMail.length) partes.push(`${r.conMail.length} con mail`);
      this.avisoJson.set({ nivel: 'ok', mensajes: [partes.join(' · ') + '.'] });
      this.claveAcont.set('');
    } catch (e) {
      this.avisoJson.set({ nivel: 'error', mensajes: [mensajeDeError(e)] });
    } finally {
      this.trayendo.set(false);
    }
  }

  // ---------- Cargar desde JSON ----------
  protected readonly json = signal('');
  protected readonly importando = signal(false);

  /** Lo pegado es la respuesta de Acont con los mails (correos_clientes). */
  protected readonly correosPegados = computed(() => {
    const t = this.json().trim();
    if (!t.includes('correos_clientes')) return null;
    try {
      const correos = leerCorreosAcont(JSON.parse(t));
      if (!correos) return null;
      const ids = new Set(this.store.lista().map((c) => idDeFicha(c.url_ficha)).filter(Boolean));
      return { datos: JSON.parse(t) as unknown, total: Object.keys(correos).length, coinciden: Object.keys(correos).filter((id) => ids.has(id)).length };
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
    this.avisoJson.set(null);
    try {
      const cp = this.correosPegados();
      if (cp) {
        const r = await this.store.correosAcont(cp.datos);
        const m = [`Se cargó el mail de ${r.asignados.length} ${r.asignados.length === 1 ? 'cliente' : 'clientes'}${r.asignados.length ? ': ' + r.asignados.join(', ') : ''}.`];
        if (r.soloEstudio) m.push(`${r.soloEstudio} tienen en Acont el mail del estudio: siguen sin mail propio.`);
        if (r.sinCliente) m.push(`${r.sinCliente} son de clientes que todavía no están en la lista: se completan al traerlos de Acont.`);
        this.avisoJson.set({ nivel: 'ok', mensajes: m });
        this.json.set('');
        return;
      }
      const r = await this.store.importar(leerClientesJson(this.json()));
      const mensajes = [
        ...(r.agregados.length ? [`Se agregó: ${r.agregados.join(', ')}.`] : []),
        ...(r.actualizados.length ? [`Se actualizó: ${r.actualizados.join(', ')}.`] : []),
      ];
      this.avisoJson.set({ nivel: 'ok', mensajes });
      this.json.set('');
    } catch (e) {
      this.avisoJson.set({ nivel: 'error', mensajes: [mensajeDeError(e)] });
    } finally {
      this.importando.set(false);
    }
  }
}

/** El CUIT del estudio que quedó del último reporte (Nuevo reporte lo recuerda). */
function cuitRecordado(): string {
  try {
    const r = JSON.parse(globalThis.localStorage?.getItem('rm-ultimo-reporte') ?? 'null') as { cuitEstudio?: string } | null;
    const c = r?.cuitEstudio ?? '';
    return c.length === 11 ? `${c.slice(0, 2)}-${c.slice(2, 10)}-${c.slice(10)}` : c;
  } catch {
    return '';
  }
}
