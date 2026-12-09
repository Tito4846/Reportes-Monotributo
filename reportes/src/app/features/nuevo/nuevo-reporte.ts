import { Component, ElementRef, PLATFORM_ID, computed, inject, signal, viewChild } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { CuitPipe, formatearCuit, limpiarCuit } from '../../core/cuit';
import { AvisosService } from '../../core/services/avisos.service';
import { ClientesStore } from '../../core/services/clientes.store';
import { ProcesoStore } from '../../core/services/proceso.store';
import { mensajeDeError } from '../../core/services/api.service';
import { Encabezado } from '../../core/ui/encabezado';
import type { Cliente } from '../../core/models';

/** Lo que se recuerda del último reporte (nunca la contraseña). */
interface Recordado {
  cuits: string[];
  cuitEstudio: string;
  fecha: string;
}

const CLAVE_RECORDADO = 'rm-ultimo-reporte';
const ORDINALES = ['1er', '2do', '3er', '4to', '5to', '6to', '7mo', '8vo', '9no'];

/**
 * «Nuevo reporte», con el diseño de «Nuevo control» de control-fct: a la
 * izquierda los clientes (disponibles y a procesar, en orden); a la derecha el
 * acceso a Acont y «Generar reportes», siempre a la vista. Lo que pasa después
 * se sigue en Ejecuciones.
 */
@Component({
  selector: 'app-nuevo-reporte',
  imports: [Encabezado, CuitPipe, RouterLink],
  host: { '(document:keydown.control.enter)': 'generar()' },
  template: `
    <div class="flex flex-col gap-3">
      <app-encabezado titulo="Nuevo reporte" bajada="Elegí los clientes: el bot entra a Acont, busca la ficha de cada uno por su CUIT y arma el mail con las capturas.">
        @if (proc.corriendo()) {
          <a [routerLink]="['/ejecuciones', proc.proceso()?.id]" class="mf-badge mf-badge-ok no-underline"><span class="mf-punto mf-latido" aria-hidden="true"></span>Reporte en curso · ver</a>
        }
      </app-encabezado>

      @if (avisoUltimo(); as aviso) {
        <div class="nc-recordado" role="status">
          <span aria-hidden="true">↺</span>
          <span class="min-w-0 flex-1">{{ aviso }}</span>
          <button type="button" class="mf-btn mf-btn-suave mf-btn-mini" (click)="empezarDeCero()">Empezar de cero</button>
          <button type="button" class="mf-icono-btn !h-7 !w-7" (click)="avisoUltimo.set(null)" aria-label="Cerrar aviso">✕</button>
        </div>
      }

      <div class="nc-grilla">
        <!-- 1. Clientes -->
        <section class="mf-panel !py-3" aria-labelledby="t-clientes">
          <div class="mf-panel-titulo !mb-2">
            <h2 id="t-clientes" class="!text-lg"><span class="mf-paso-num" aria-hidden="true">1</span>Clientes</h2>
            <a routerLink="/clientes" class="mf-btn mf-btn-suave mf-btn-mini ml-auto">
              <svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4 12.5-12.5z" /></svg>
              Administrar
            </a>
          </div>

          <div class="grid gap-2 md:grid-cols-2">
            <!-- Disponibles -->
            <div class="mf-lista">
              <div class="mf-lista-cab">
                <span>Disponibles ({{ disponibles().length }})</span>
                <button type="button" class="mf-btn mf-btn-suave mf-btn-mini" (click)="sumarVisibles()" [disabled]="!disponibles().length">
                  Sumar {{ busqueda() ? 'encontrados' : 'todos' }}
                </button>
              </div>
              <div class="p-1.5">
                <input class="mf-input" type="search" [value]="busqueda()" (input)="busqueda.set($any($event.target).value)"
                  (keydown.enter)="alEnter($event)" placeholder="Buscar nombre o CUIT…" aria-label="Buscar cliente" />
              </div>
              <ul class="nc-lista-alta m-0 list-none overflow-y-auto px-1.5 pb-1.5" aria-label="Clientes disponibles">
                @for (c of disponibles(); track c.cuit; let primero = $first) {
                  <li>
                    <button type="button" class="mf-item !py-1" [class.nc-destacado]="primero && !!busqueda()" (click)="sumar(c.cuit)" [attr.aria-label]="'Sumar ' + c.nombre">
                      <span class="min-w-0 flex-1" [title]="c.nombre">
                        <span class="nc-nombre font-semibold">{{ c.nombre }}</span>
                        <span class="mono mf-tenue block text-xs">{{ c.cuit | cuit }}</span>
                      </span>
                      <span class="text-acento" aria-hidden="true">+</span>
                    </button>
                  </li>
                } @empty {
                  <li class="mf-tenue px-2 py-3 text-center text-sm">
                    @if (!clientes.cargando() && !clientes.lista().length) {
                      <strong class="block text-texto">Todavía no cargaste clientes</strong>
                      Con el nombre y el CUIT alcanza: la ficha en Acont la encuentra el bot.
                      <a routerLink="/clientes" class="mf-btn mf-btn-chico mt-2">Cargar el primero →</a>
                    } @else {
                      {{ clientes.cargando() ? 'Cargando…' : busqueda() ? 'Sin resultados.' : 'Todos sumados.' }}
                    }
                  </li>
                }
              </ul>
            </div>

            <!-- A procesar -->
            <div class="mf-lista" [style.border-color]="intentado() && !elegidos().length ? 'var(--color-error)' : null">
              <div class="mf-lista-cab">
                <span class="text-texto" title="Se procesan en este orden. Al lado de cada uno dice qué reporte del mes le toca.">A procesar ({{ elegidos().length }})</span>
                <button type="button" class="mf-btn mf-btn-peligro mf-btn-mini" (click)="vaciar()" [disabled]="!elegidos().length">Vaciar</button>
              </div>
              <ol class="nc-lista-alta m-0 list-none space-y-0.5 overflow-y-auto p-1.5" aria-label="Clientes a procesar, en orden">
                @for (c of elegidos(); track c.cuit; let i = $index, primero = $first, ultimo = $last) {
                  <li class="mf-item mf-item-elegido !py-1 flex-wrap">
                    <span class="mono w-5 shrink-0 text-center text-xs font-bold text-acento">{{ i + 1 }}</span>
                    <span class="nc-nombre min-w-[4.5rem] flex-1 font-semibold" [title]="c.nombre">{{ c.nombre }}</span>
                    @if (!c.email) {
                      <span class="mf-badge shrink-0" title="No tiene mail cargado: el mail se arma para el estudio">Sin mail</span>
                    }
                    @if (etiquetaReporte(c.cuit); as e) {
                      <span class="mf-badge shrink-0" [class.mf-badge-aviso]="e.repetido" [class.mf-badge-ok]="!e.repetido" [title]="e.titulo">{{ e.texto }}</span>
                    }
                    <button type="button" class="mf-icono-btn" (click)="mover(i, -1)" [disabled]="primero" [attr.aria-label]="'Subir ' + c.nombre">▴</button>
                    <button type="button" class="mf-icono-btn" (click)="mover(i, 1)" [disabled]="ultimo" [attr.aria-label]="'Bajar ' + c.nombre">▾</button>
                    <button type="button" class="mf-icono-btn mf-icono-btn-peligro" (click)="quitar(c.cuit)" [attr.aria-label]="'Quitar ' + c.nombre">✕</button>
                  </li>
                } @empty {
                  <li class="mf-tenue px-2 py-6 text-center text-sm">Tocá un cliente de «Disponibles» para sumarlo.</li>
                }
              </ol>
            </div>
          </div>
        </section>

        <!-- Columna derecha -->
        <div class="nc-lado">
          <!-- 2. Acceso a Acont -->
          <section class="mf-panel !py-3" aria-labelledby="t-acceso">
            <div class="mf-panel-titulo !mb-2">
              <h2 id="t-acceso" class="!text-lg"><span class="mf-paso-num" aria-hidden="true">2</span>Acceso a Acont</h2>
            </div>
            <div class="flex flex-col gap-3">
              <label class="mf-campo">
                <span class="mf-campo-etiqueta">CUIT del estudio</span>
                <input #campoCuit class="mf-input mono" inputmode="numeric" autocomplete="username" [value]="cuitEstudio()"
                  (input)="cuitEstudio.set($any($event.target).value)" (blur)="formatearCuitEstudio()" placeholder="30-12345678-9"
                  [attr.aria-invalid]="intentado() && !cuitValido()" />
              </label>
              <label class="mf-campo">
                <span class="mf-campo-etiqueta">Contraseña de Acont</span>
                <span class="relative block">
                  <input #campoClave class="mf-input pr-16" [type]="verClave() ? 'text' : 'password'" autocomplete="current-password"
                    [value]="password()" (input)="password.set($any($event.target).value)"
                    [attr.aria-invalid]="intentado() && !password()" />
                  <button type="button" class="mf-btn-link absolute inset-y-0 right-3 text-xs" (click)="verClave.update((v) => !v)" [attr.aria-pressed]="verClave()">
                    {{ verClave() ? 'Ocultar' : 'Ver' }}
                  </button>
                </span>
              </label>
              <p class="mf-tenue m-0 text-xs">
                La contraseña no se guarda: se usa solo para este reporte. El CUIT del estudio queda recordado en esta PC.
              </p>
            </div>
          </section>

          <!-- 3. Cómo sigue -->
          <section class="mf-panel !py-3" aria-labelledby="t-despues">
            <div class="mf-panel-titulo !mb-2">
              <h2 id="t-despues" class="!text-lg"><span class="mf-paso-num" aria-hidden="true">3</span>Mail a Gmail</h2>
            </div>
            <p class="mf-tenue m-0 text-sm">
              Cuando termina, en <a routerLink="/ejecuciones" class="mf-btn-link">Ejecuciones</a> ves el mail de cada cliente y lo subís a Gmail
              @if (proc.sistema(); as s) {
                @if (s.cuentaGmail) { con la cuenta <strong class="text-texto">{{ s.cuentaGmail }}</strong> }
              }
              con un clic: se copia con las capturas y se pega solo.
            </p>
          </section>

          <!-- Generar: resumen de lo que se va a hacer y lo que falta -->
          <div class="mf-panel nc-ejecutar">
            <div class="min-w-0 flex-1">
              <p class="m-0 text-sm">
                <strong class="text-texto">{{ elegidos().length || 'Ningún' }} {{ elegidos().length === 1 || !elegidos().length ? 'cliente' : 'clientes' }}</strong>
                <span class="mf-tenue"> · capturas y mail de {{ mes }}</span>
              </p>
              @if (faltan().length) {
                <p class="nc-falta m-0 mt-1 text-xs" [class.nc-falta-fuerte]="intentado()">
                  Para generar falta:
                  @for (f of faltan(); track f.texto) {
                    <button type="button" class="nc-falta-chip" (click)="irA(f.a)">{{ f.texto }}</button>
                  }
                </p>
              }
            </div>
            <button type="button" class="mf-btn mf-btn-grande nc-boton inline-flex items-center justify-center gap-2" (click)="generar()"
              [disabled]="enviando() || proc.corriendo()" [attr.aria-busy]="enviando() || proc.corriendo()">
              @if (enviando() || proc.corriendo()) {
                <span class="inline-block h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden="true"></span>
              }
              {{ enviando() ? 'Iniciando…' : proc.corriendo() ? 'Reporte en curso…' : 'Generar reportes' }}
            </button>
            <span class="nc-atajo mf-tenue" aria-hidden="true"><kbd>Ctrl</kbd> + <kbd>Enter</kbd></span>
          </div>
        </div>
      </div>
    </div>
  `,
})
export class NuevoReporte {
  protected readonly clientes = inject(ClientesStore);
  protected readonly proc = inject(ProcesoStore);
  private readonly avisos = inject(AvisosService);
  private readonly router = inject(Router);
  private readonly enNavegador = isPlatformBrowser(inject(PLATFORM_ID));

  private readonly campoCuit = viewChild<ElementRef<HTMLInputElement>>('campoCuit');
  private readonly campoClave = viewChild<ElementRef<HTMLInputElement>>('campoClave');

  protected readonly cuitEstudio = signal('');
  protected readonly password = signal('');
  protected readonly verClave = signal(false);
  protected readonly busqueda = signal('');
  protected readonly intentado = signal(false);
  protected readonly enviando = signal(false);
  protected readonly avisoUltimo = signal<string | null>(null);
  /** CUIT de los clientes a procesar, en orden. */
  private readonly orden = signal<string[]>([]);

  protected readonly mes = new Date().toLocaleDateString('es-AR', { month: 'long', year: 'numeric' });

  protected readonly elegidos = computed(() => {
    const porCuit = new Map(this.clientes.lista().map((c) => [c.cuit, c]));
    return this.orden().map((c) => porCuit.get(c)).filter((c): c is Cliente => !!c);
  });

  protected readonly disponibles = computed(() => {
    const ya = new Set(this.orden());
    const f = this.busqueda().toLowerCase().trim();
    const fDig = limpiarCuit(f);
    return this.clientes
      .lista()
      .filter((c) => !ya.has(c.cuit))
      .filter((c) => !f || c.nombre.toLowerCase().includes(f) || (!!fDig && c.cuit.includes(fDig)));
  });

  protected readonly cuitValido = computed(() => limpiarCuit(this.cuitEstudio()).length === 11);

  protected readonly faltan = computed(() => {
    const f: { texto: string; a: 'cuit' | 'clave' | 'clientes' }[] = [];
    if (!this.elegidos().length) f.push({ texto: 'elegir clientes', a: 'clientes' });
    if (!this.cuitValido()) f.push({ texto: 'CUIT del estudio', a: 'cuit' });
    if (!this.password()) f.push({ texto: 'contraseña de Acont', a: 'clave' });
    return f;
  });

  /** Reportes que ya salieron bien este mes, por CUIT (del historial). */
  private readonly reportesDelMes = computed(() => {
    const ahora = new Date();
    const cuenta = new Map<string, number>();
    for (const e of this.proc.ejecuciones()) {
      const d = e.inicio ? new Date(e.inicio) : null;
      if (!d || d.getMonth() !== ahora.getMonth() || d.getFullYear() !== ahora.getFullYear()) continue;
      for (const c of e.clientes) if (c.ok) cuenta.set(c.cuit, (cuenta.get(c.cuit) ?? 0) + 1);
    }
    return cuenta;
  });

  constructor() {
    if (!this.enNavegador) return;
    try {
      const r = JSON.parse(localStorage.getItem(CLAVE_RECORDADO) ?? 'null') as Recordado | null;
      if (r) {
        this.cuitEstudio.set(r.cuitEstudio ? formatearCuit(r.cuitEstudio) : '');
        if (r.cuits?.length) {
          this.orden.set(r.cuits);
          const fecha = new Date(r.fecha).toLocaleDateString('es-AR', { day: 'numeric', month: 'numeric' });
          this.avisoUltimo.set(
            `Se cargó lo del último reporte (${fecha}): ${r.cuits.length} ${r.cuits.length === 1 ? 'cliente' : 'clientes'}. Cambiá lo que necesites.`,
          );
        }
      }
    } catch {
      // Recordado roto: se empieza de cero.
    }
  }

  protected etiquetaReporte(cuit: string): { texto: string; repetido: boolean; titulo: string } | null {
    const hechos = this.reportesDelMes().get(cuit) ?? 0;
    const texto = `${ORDINALES[hechos] ?? `${hechos + 1}°`} reporte`;
    return hechos
      ? { texto, repetido: true, titulo: `Ya se le armó ${hechos === 1 ? 'un reporte' : hechos + ' reportes'} este mes: queda en otra carpeta y no pisa los anteriores.` }
      : { texto, repetido: false, titulo: 'Primer reporte del mes para este cliente.' };
  }

  protected sumar(cuit: string) {
    this.orden.update((o) => (o.includes(cuit) ? o : [...o, cuit]));
  }

  protected sumarVisibles() {
    const nuevos = this.disponibles().map((c) => c.cuit);
    this.orden.update((o) => [...o, ...nuevos]);
    this.busqueda.set('');
  }

  protected alEnter(ev: Event) {
    ev.preventDefault();
    const primero = this.disponibles()[0];
    if (primero && this.busqueda()) {
      this.sumar(primero.cuit);
      this.busqueda.set('');
    }
  }

  protected quitar(cuit: string) {
    this.orden.update((o) => o.filter((c) => c !== cuit));
  }

  protected vaciar() {
    this.orden.set([]);
  }

  protected mover(i: number, paso: number) {
    // Se mueve sobre los elegidos que existen (un CUIT borrado de Clientes no cuenta).
    const lista = this.elegidos().map((c) => c.cuit);
    const j = i + paso;
    if (j < 0 || j >= lista.length) return;
    [lista[i], lista[j]] = [lista[j], lista[i]];
    this.orden.set(lista);
  }

  protected empezarDeCero() {
    this.orden.set([]);
    this.avisoUltimo.set(null);
  }

  protected formatearCuitEstudio() {
    if (this.cuitValido()) this.cuitEstudio.set(formatearCuit(limpiarCuit(this.cuitEstudio())));
  }

  protected irA(a: 'cuit' | 'clave' | 'clientes') {
    if (a === 'cuit') this.campoCuit()?.nativeElement.focus();
    else if (a === 'clave') this.campoClave()?.nativeElement.focus();
    else document.querySelector<HTMLInputElement>('input[aria-label="Buscar cliente"]')?.focus();
  }

  protected async generar() {
    if (this.enviando() || this.proc.corriendo()) return;
    this.intentado.set(true);
    const falta = this.faltan()[0];
    if (falta) {
      this.irA(falta.a);
      return;
    }
    const cuits = this.elegidos().map((c) => c.cuit);
    const cuitEstudio = limpiarCuit(this.cuitEstudio());
    this.enviando.set(true);
    try {
      const id = await this.proc.iniciar({ cuitEstudio, password: this.password(), cuits });
      localStorage.setItem(CLAVE_RECORDADO, JSON.stringify({ cuits, cuitEstudio, fecha: new Date().toISOString() } satisfies Recordado));
      this.avisos.cerrar();
      await this.router.navigate(['/ejecuciones', id]);
    } catch (e) {
      this.avisos.mostrar('error', mensajeDeError(e));
    } finally {
      this.enviando.set(false);
    }
  }
}
