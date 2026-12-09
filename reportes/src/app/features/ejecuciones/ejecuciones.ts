import { Component, ElementRef, PLATFORM_ID, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { DomSanitizer, type SafeHtml } from '@angular/platform-browser';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import { CuitPipe } from '../../core/cuit';
import { subirAGmail } from '../../core/gmail';
import { ApiService, mensajeDeError } from '../../core/services/api.service';
import { AvisosService } from '../../core/services/avisos.service';
import { ProcesoStore } from '../../core/services/proceso.store';
import { Encabezado } from '../../core/ui/encabezado';
import type { ArchivoReporte, MailParaGmail, Proceso, ResultadoCliente, ResumenEjecucion } from '../../core/models';

const CLAVE_SUBIDOS = 'rm-subidos-gmail';

/**
 * «Ejecuciones»: el historial de reportes generados. A la izquierda la lista;
 * a la derecha la elegida, con su avance en vivo, los resultados por cliente,
 * el mail de cada uno (verlo y subirlo a Gmail) y el registro del bot.
 */
@Component({
  selector: 'app-ejecuciones',
  imports: [Encabezado, CuitPipe, RouterLink],
  template: `
    <div class="flex flex-col gap-3">
      <app-encabezado titulo="Ejecuciones" bajada="Cada reporte generado queda acá: el resultado de cada cliente, sus capturas y el mail para subir a Gmail.">
        <a routerLink="/nuevo" class="mf-btn mf-btn-chico">+ Nuevo reporte</a>
      </app-encabezado>

      <div class="ej-grilla">
        <!-- Historial -->
        <section class="mf-panel !p-0 overflow-hidden" aria-labelledby="t-historial">
          <div class="mf-lista-cab !rounded-none">
            <span id="t-historial">Historial ({{ proc.ejecuciones().length }})</span>
          </div>
          <ul class="ej-lista m-0 list-none overflow-y-auto p-1.5" aria-label="Ejecuciones">
            @for (e of proc.ejecuciones(); track e.id) {
              <li>
                <a class="mf-item ej-item no-underline" [routerLink]="['/ejecuciones', e.id]" [class.mf-item-elegido]="e.id === idElegido()"
                  [attr.aria-current]="e.id === idElegido() ? 'page' : null">
                  <span class="min-w-0 flex-1">
                    <span class="flex items-center gap-2">
                      <strong class="text-sm">{{ fecha(e.inicio) }}</strong>
                      <span class="mf-tenue text-xs">{{ hora(e.inicio) }}</span>
                    </span>
                    <span class="mf-tenue block truncate text-xs" [title]="nombres(e)">{{ nombres(e) }}</span>
                  </span>
                  @switch (e.estado) {
                    @case ('corriendo') { <span class="mf-badge mf-badge-acento shrink-0"><span class="mf-punto mf-latido" aria-hidden="true"></span>En curso</span> }
                    @case ('error') { <span class="mf-badge mf-badge-error shrink-0">Cortada</span> }
                    @default {
                      <span class="mf-badge shrink-0" [class.mf-badge-ok]="!e.conError" [class.mf-badge-aviso]="e.conError">{{ e.listos }}/{{ e.total }}</span>
                    }
                  }
                </a>
              </li>
            } @empty {
              <li class="mf-tenue px-2 py-6 text-center text-sm">
                {{ proc.cargoHistorial() ? 'Todavía no generaste reportes.' : 'Cargando…' }}
              </li>
            }
          </ul>
        </section>

        <!-- Detalle -->
        @if (ej(); as p) {
          <section class="mf-panel flex min-w-0 flex-col gap-4" aria-labelledby="t-detalle">
            <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
              <h2 id="t-detalle" class="m-0 text-lg font-extrabold">Reporte del {{ fecha(p.inicio) }} · {{ hora(p.inicio) }}</h2>
              @switch (p.estado) {
                @case ('corriendo') { <span class="mf-badge mf-badge-acento"><span class="mf-punto mf-latido" aria-hidden="true"></span>En curso</span> }
                @case ('terminado') { <span class="mf-badge mf-badge-ok">Terminada</span> }
                @case ('error') { <span class="mf-badge mf-badge-error">Se cortó</span> }
              }
              @if (p.actual) { <span class="mf-sub">Procesando: <b>{{ p.actual }}</b></span> }
              @if (p.estado !== 'corriendo') {
                <button type="button" class="mf-btn mf-btn-peligro mf-btn-mini ml-auto" (click)="eliminar(p)">Borrar</button>
              }
            </div>

            @if (p.estado === 'corriendo') {
              <div class="flex items-center gap-3">
                <div class="mf-barra flex-1"><div class="mf-barra-relleno" [style.width.%]="p.total ? (p.procesados / p.total) * 100 : 0"></div></div>
                <span class="mono text-sm">{{ p.procesados }} / {{ p.total }}</span>
              </div>
            }

            <div class="mf-cards">
              <div class="mf-card"><span class="mf-card-etiq">Clientes</span><span class="mf-card-num">{{ p.total }}</span></div>
              <div class="mf-card" [class.mf-card-ok]="cuenta().listos > 0"><span class="mf-card-etiq">Reportes listos</span><span class="mf-card-num">{{ cuenta().listos }}</span></div>
              <div class="mf-card" [class.mf-card-alerta]="cuenta().error > 0"><span class="mf-card-etiq">Con error</span><span class="mf-card-num">{{ cuenta().error }}</span></div>
              <div class="mf-card"><span class="mf-card-etiq">Con deuda</span><span class="mf-card-num">{{ cuenta().deuda }}</span></div>
              <div class="mf-card" [class.mf-card-ok]="cuenta().listos > 0 && cuenta().subidos === cuenta().listos">
                <span class="mf-card-etiq">Subidos a Gmail</span><span class="mf-card-num">{{ cuenta().subidos }}</span>
              </div>
            </div>

            @if (p.resultados.length) {
              <div class="mf-scroll">
                <table class="mf-tabla">
                  <thead>
                    <tr>
                      <th>Cliente</th><th class="num">Facturado</th><th>Categoría</th><th>Riesgo</th><th class="num">Deuda</th><th>Mail</th><th>Archivos</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (r of p.resultados; track r.cuit) {
                      <tr>
                        <td><b>{{ r.nombre }}</b><br /><span class="mono mf-tenue text-xs">{{ r.cuit | cuit }}</span></td>
                        @if (r.ok) {
                          <td class="num">{{ r.facturado ?? '—' }}</td>
                          <td>{{ r.categoria ?? '—' }}<span class="mf-tenue block text-xs">{{ r.limite }}</span></td>
                          <td>{{ r.riesgo ?? '—' }}</td>
                          <td class="num">
                            @if (r.deuda) { <span class="mf-badge mf-badge-aviso">{{ r.deuda }}</span> } @else { <span class="mf-tenue">Sin deuda</span> }
                          </td>
                          <td class="!whitespace-normal">
                            <div class="flex flex-wrap items-center gap-1.5">
                              <button type="button" class="mf-btn mf-btn-suave mf-btn-mini" (click)="verMail(p, r)">Ver mail</button>
                              <button type="button" class="mf-btn mf-btn-mini ej-gmail" (click)="subir(p, r)" [disabled]="subiendo() === r.cuit"
                                [title]="r.mail?.para ? 'Abre Gmail con un mail a ' + r.mail?.para : 'Abre Gmail con el mail copiado'">
                                {{ subiendo() === r.cuit ? 'Copiando…' : '✉ Subir a Gmail' }}
                              </button>
                              @if (subido(p, r)) { <span class="mf-badge mf-badge-ok" title="Ya lo subiste a Gmail desde esta PC">Subido ✓</span> }
                            </div>
                            @if (r.mail?.para) { <span class="mf-tenue mt-1 block text-xs">Para {{ r.mail?.para }}</span> }
                          </td>
                          <td class="!whitespace-normal">
                            <div class="flex flex-wrap gap-1.5">
                              @for (a of r.archivos ?? []; track a) {
                                <a class="mf-badge mf-badge-acento no-underline" [href]="urlArchivo(p, r, a)"
                                  [attr.download]="a === 'mail' ? 'reporte - ' + r.nombre + '.eml' : null" target="_blank" rel="noopener">{{ etiquetas[a] }}</a>
                              }
                            </div>
                            @for (av of r.avisos ?? []; track $index) {
                              <div class="mf-aviso-chico mt-1 max-w-xs">⚠ {{ av }}</div>
                            }
                          </td>
                        } @else {
                          <td colspan="6" class="!whitespace-normal">
                            <span class="mf-badge mf-badge-error">No se pudo</span>
                            <span class="mf-ayuda ml-2">{{ r.error }}</span>
                          </td>
                        }
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            } @else if (p.estado === 'corriendo') {
              <p class="mf-tenue m-0 text-sm">Entrando a Acont… los resultados aparecen acá a medida que sale cada cliente.</p>
            }

            <details class="rm-log" [open]="p.estado === 'error'">
              <summary>Registro del bot ({{ p.log.length }} líneas)</summary>
              <pre>{{ p.log.join('\\n') }}</pre>
            </details>
          </section>
        } @else {
          <section class="mf-panel cf-vacio">
            @if (cargando()) {
              <p class="m-0">Cargando…</p>
            } @else if (idElegido()) {
              <p class="m-0"><strong>Esa ejecución no existe.</strong> Elegí otra del historial.</p>
            } @else {
              <p class="m-0"><strong>Todavía no hay reportes.</strong></p>
              <p class="mf-tenue m-0 mt-1">Generá el primero desde «Nuevo reporte»: el avance y los mails aparecen acá.</p>
              <a routerLink="/nuevo" class="mf-btn mf-btn-chico mt-3">Nuevo reporte →</a>
            }
          </section>
        }
      </div>
    </div>

    <!-- Ver mail -->
    <dialog #dialogo class="mf-dialogo w-[min(52rem,calc(100vw-2rem))]" aria-labelledby="t-mail" (close)="mail.set(null)">
      @if (mail(); as m) {
        <div class="flex max-h-[85vh] flex-col">
          <div class="flex items-start gap-3 border-b border-borde px-5 py-3">
            <div class="min-w-0 flex-1">
              <h2 id="t-mail" class="m-0 text-base font-extrabold">{{ m.mail.asunto }}</h2>
              <dl class="ej-meta m-0 mt-1 text-sm">
                <dt>De</dt><dd>{{ m.mail.cuenta }}</dd>
                <dt>Para</dt><dd>{{ m.mail.para }}</dd>
                @if (m.mail.cc) { <dt>CC</dt><dd>{{ m.mail.cc }}</dd> }
              </dl>
            </div>
            <button type="button" class="mf-icono-btn" (click)="cerrarMail()" aria-label="Cerrar">✕</button>
          </div>
          <iframe class="ej-vista min-h-0 flex-1" sandbox="" title="Vista previa del mail" [srcdoc]="m.vista"></iframe>
          <div class="flex flex-wrap items-center justify-end gap-2 border-t border-borde px-5 py-3">
            <span class="mf-tenue mr-auto text-xs">
              {{ proc.sistema()?.pegadoAutomatico ? 'Se copia con las capturas y se pega solo en Gmail.' : 'Se copia con las capturas: en Gmail presioná Ctrl + V.' }}
            </span>
            <a class="mf-btn mf-btn-suave mf-btn-chico" [href]="m.eml" [attr.download]="'reporte - ' + m.r.nombre + '.eml'">Descargar .eml</a>
            <button type="button" class="mf-btn mf-btn-chico ej-gmail" (click)="subir(m.p, m.r)" [disabled]="subiendo() === m.r.cuit">✉ Subir a Gmail</button>
          </div>
        </div>
      }
    </dialog>
  `,
})
export class Ejecuciones {
  protected readonly proc = inject(ProcesoStore);
  private readonly api = inject(ApiService);
  private readonly avisos = inject(AvisosService);
  private readonly router = inject(Router);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly enNavegador = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly dialogo = viewChild<ElementRef<HTMLDialogElement>>('dialogo');

  protected readonly idElegido = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id'))), { initialValue: null });

  /** Una del historial (las que no son la que corre en el servidor). */
  private readonly delDisco = signal<Proceso | null>(null);
  protected readonly cargando = signal(false);
  protected readonly subiendo = signal<string | null>(null);
  protected readonly mail = signal<{ p: Proceso; r: ResultadoCliente; mail: MailParaGmail; vista: SafeHtml; eml: string } | null>(null);
  /** «idEjecucion/cuit» de los mails ya subidos a Gmail desde esta PC. */
  private readonly subidos = signal<ReadonlySet<string>>(new Set());
  private readonly cacheMails = new Map<string, MailParaGmail>();

  protected readonly etiquetas: Record<ArchivoReporte, string> = {
    estado: 'Estado',
    grafico: 'Gráfico',
    deuda: 'Deuda',
    mail: '.eml',
  };

  /** La elegida: la del servidor (en vivo) si es esa; si no, la leída del historial. */
  protected readonly ej = computed<Proceso | null>(() => {
    const id = this.idElegido();
    const vivo = this.proc.proceso();
    if (id && vivo?.id === id) return vivo;
    const d = this.delDisco();
    return d && d.id === id ? d : null;
  });

  protected readonly cuenta = computed(() => {
    const p = this.ej();
    const rs = p?.resultados ?? [];
    return {
      listos: rs.filter((r) => r.ok).length,
      error: rs.filter((r) => !r.ok).length,
      deuda: rs.filter((r) => r.deuda).length,
      subidos: p ? rs.filter((r) => r.ok && this.subidos().has(`${p.id}/${r.cuit}`)).length : 0,
    };
  });

  constructor() {
    if (this.enNavegador) {
      try {
        this.subidos.set(new Set(JSON.parse(localStorage.getItem(CLAVE_SUBIDOS) ?? '[]') as string[]));
      } catch {
        // Lista rota: se empieza de cero.
      }
    }

    // Sin id: la más nueva del historial.
    effect(() => {
      const id = this.idElegido();
      const primera = this.proc.ejecuciones()[0];
      if (!id && primera) void this.router.navigate(['/ejecuciones', primera.id], { replaceUrl: true });
    });

    // Con id que no es la que corre: se lee del servidor.
    effect(() => {
      const id = this.idElegido();
      const vivo = this.proc.proceso();
      if (!id || vivo?.id === id) return;
      untracked(() => void this.cargar(id));
    });
  }

  private async cargar(id: string) {
    if (this.delDisco()?.id === id) return;
    this.cargando.set(true);
    try {
      this.delDisco.set(await firstValueFrom(this.api.ejecucion(id)));
    } catch {
      this.delDisco.set(null);
    } finally {
      this.cargando.set(false);
    }
  }

  protected fecha(iso: string | null): string {
    return iso ? new Date(iso).toLocaleDateString('es-AR', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }) : '—';
  }

  protected hora(iso: string | null): string {
    return iso ? new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false }) : '';
  }

  protected nombres(e: ResumenEjecucion): string {
    if (!e.clientes.length) return e.estado === 'corriendo' ? 'Empezando…' : 'Sin resultados';
    return e.clientes.map((c) => c.nombre).join(', ');
  }

  protected urlArchivo(p: Proceso, r: ResultadoCliente, a: ArchivoReporte): string {
    return `/api/ejecuciones/${encodeURIComponent(p.id!)}/archivo/${r.cuit}/${a}`;
  }

  protected subido(p: Proceso, r: ResultadoCliente): boolean {
    return this.subidos().has(`${p.id}/${r.cuit}`);
  }

  private async traerMail(p: Proceso, r: ResultadoCliente): Promise<MailParaGmail> {
    const clave = `${p.id}/${r.cuit}`;
    let m = this.cacheMails.get(clave);
    if (!m) {
      m = await firstValueFrom(this.api.mailGmail(p.id!, r.cuit));
      this.cacheMails.set(clave, m);
    }
    return m;
  }

  protected async verMail(p: Proceso, r: ResultadoCliente) {
    try {
      const m = await this.traerMail(p, r);
      this.mail.set({
        p,
        r,
        mail: m,
        // HTML propio (lo arma el servidor), en un iframe sin permisos.
        vista: this.sanitizer.bypassSecurityTrustHtml(`<body style="margin:16px">${m.html}</body>`),
        eml: this.urlArchivo(p, r, 'mail'),
      });
      const d = this.dialogo()?.nativeElement;
      if (d && !d.open) d.showModal();
    } catch (e) {
      this.avisos.mostrar('error', mensajeDeError(e));
    }
  }

  protected cerrarMail() {
    this.dialogo()?.nativeElement.close();
  }

  protected async subir(p: Proceso, r: ResultadoCliente) {
    this.subiendo.set(r.cuit);
    try {
      const m = await this.traerMail(p, r);
      const pegar = this.proc.sistema()?.pegadoAutomatico ? () => firstValueFrom(this.api.pegarMail()) : undefined;
      const res = await subirAGmail(m, pegar);
      this.avisos.mostrar(res.ok ? 'ok' : 'alerta', res.texto);
      if (res.ok) {
        const nuevos = new Set(this.subidos()).add(`${p.id}/${r.cuit}`);
        this.subidos.set(nuevos);
        localStorage.setItem(CLAVE_SUBIDOS, JSON.stringify([...nuevos].slice(-500)));
      }
    } catch (e) {
      this.avisos.mostrar('error', mensajeDeError(e));
    } finally {
      this.subiendo.set(null);
    }
  }

  protected async eliminar(p: Proceso) {
    if (!confirm(`¿Borrar el reporte del ${this.fecha(p.inicio)} ${this.hora(p.inicio)}? Se borran también sus capturas y mails.`)) return;
    try {
      await this.proc.eliminar(p.id!);
      this.delDisco.set(null);
      const otra = this.proc.ejecuciones()[0];
      await this.router.navigate(otra ? ['/ejecuciones', otra.id] : ['/ejecuciones'], { replaceUrl: true });
      this.avisos.mostrar('ok', 'Reporte borrado.');
    } catch (e) {
      this.avisos.mostrar('error', mensajeDeError(e));
    }
  }
}
