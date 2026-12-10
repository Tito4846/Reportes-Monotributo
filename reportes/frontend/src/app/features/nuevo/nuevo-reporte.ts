import { Component, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { CuitPipe, formatearCuit, limpiarCuit } from '../../core/cuit';
import { CategoriaPipe } from '../../core/categoria';
import { AvisosService } from '../../core/services/avisos.service';
import { ClientesStore } from '../../core/services/clientes.store';
import { ProcesoStore } from '../../core/services/proceso.store';
import { ApiService, mensajeDeError } from '../../core/services/api.service';
import { CLAVE_GMAIL } from '../../core/gmail';
import { Encabezado } from '../../ui/encabezado';
import { Icono } from '../../ui/icono';
import type { Cliente } from '@shared/models';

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
  imports: [Encabezado, Icono, CuitPipe, CategoriaPipe, RouterLink],
  host: { class: 'nr-pantalla', '(document:keydown.control.enter)': 'generar()' },
  templateUrl: './nuevo-reporte.html',
})
export class NuevoReporte {
  protected readonly clientes = inject(ClientesStore);
  protected readonly proc = inject(ProcesoStore);
  private readonly avisos = inject(AvisosService);
  private readonly router = inject(Router);

  private readonly campoCuit = viewChild<ElementRef<HTMLInputElement>>('campoCuit');
  private readonly campoClave = viewChild<ElementRef<HTMLInputElement>>('campoClave');
  private readonly campoGmail = viewChild<ElementRef<HTMLInputElement>>('campoGmail');

  protected readonly cuitEstudio = signal('');
  protected readonly password = signal('');
  /** Tu Gmail: de ahí sale el mail y ahí quedan los borradores (se guarda en el servidor). */
  protected readonly gmail = signal(localStorage.getItem(CLAVE_GMAIL) ?? '');
  private readonly api = inject(ApiService);
  private guardadoGmail?: ReturnType<typeof setTimeout>;
  protected readonly gmailValido = computed(() => /^[^@\s,]+@[^@\s,]+\.[^@\s,]+$/.test(this.gmail().trim()));
  protected readonly verClave = signal(false);
  protected readonly busqueda = signal('');
  protected readonly intentado = signal(false);
  protected readonly enviando = signal(false);
  protected readonly avisoUltimo = signal<string | null>(null);
  /** CUIT de los clientes a procesar, en orden. */
  private readonly orden = signal<string[]>([]);

  protected readonly mes = mayuscula(new Date().toLocaleDateString('es-AR', { month: 'long', year: 'numeric' }));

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
    const f: { texto: string; a: 'cuit' | 'clave' | 'clientes' | 'gmail' }[] = [];
    if (!this.elegidos().length) f.push({ texto: 'elegir clientes', a: 'clientes' });
    if (!this.cuitValido()) f.push({ texto: 'CUIT del estudio', a: 'cuit' });
    if (!this.password()) f.push({ texto: 'contraseña de Acont', a: 'clave' });
    if (!this.gmailValido()) f.push({ texto: 'tu Gmail', a: 'gmail' });
    return f;
  });

  /** La lista de lo que hace falta, con lo que ya está tildado. */
  protected readonly pasos = computed(() => {
    const n = this.elegidos().length;
    return [
      { a: 'clientes' as const, listo: n > 0, texto: n ? `${n} ${n === 1 ? 'cliente elegido' : 'clientes elegidos'}` : 'Elegir los clientes' },
      { a: 'cuit' as const, listo: this.cuitValido(), texto: this.cuitValido() ? 'CUIT del estudio' : 'Completar el CUIT del estudio' },
      { a: 'clave' as const, listo: !!this.password(), texto: this.password() ? 'Contraseña de Acont' : 'Ingresar la contraseña de Acont' },
      { a: 'gmail' as const, listo: this.gmailValido(), texto: this.gmailValido() ? 'Tu Gmail' : 'Completar tu Gmail' },
    ];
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
    // El Gmail guardado en el servidor (GET /api/estado → cuentaGmail).
    effect(() => {
      const c = this.proc.sistema()?.cuentaGmail;
      if (c && !this.gmail()) untracked(() => this.gmail.set(c));
    });
    // Se guarda solo: en esta PC al instante y en el servidor apenas se deja de escribir.
    effect(() => {
      const g = this.gmail().trim();
      if (!this.gmailValido()) return;
      localStorage.setItem(CLAVE_GMAIL, g);
      clearTimeout(this.guardadoGmail);
      this.guardadoGmail = setTimeout(() => {
        if (g !== untracked(() => this.proc.sistema()?.cuentaGmail)) this.api.guardarCuentaGmail(g).subscribe({ error: () => undefined });
      }, 800);
    });
    try {
      const r = JSON.parse(localStorage.getItem(CLAVE_RECORDADO) ?? 'null') as Recordado | null;
      if (r) {
        this.cuitEstudio.set(r.cuitEstudio ? formatearCuit(r.cuitEstudio) : '');
        if (r.cuits?.length) {
          this.orden.set(r.cuits);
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

  protected irA(a: 'cuit' | 'clave' | 'clientes' | 'gmail') {
    if (a === 'gmail') return this.campoGmail()?.nativeElement.focus();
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
      const id = await this.proc.iniciar({ cuitEstudio, password: this.password(), cuits, gmail: this.gmail().trim() });
      localStorage.setItem(CLAVE_RECORDADO, JSON.stringify({ cuits, cuitEstudio, fecha: new Date().toISOString() } satisfies Recordado));
      this.avisos.cerrar();
      await this.router.navigate(['/ejecuciones', id]);
    } catch (e) {
      this.avisos.error(e);
    } finally {
      this.enviando.set(false);
    }
  }
}

function mayuscula(t: string): string {
  return t.charAt(0).toUpperCase() + t.slice(1);
}
