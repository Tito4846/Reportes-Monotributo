import { CategoriaPipe } from '../../core/categoria';
import { ClientesStore } from '../../core/services/clientes.store';
import { CLAVE_GMAIL, CUENTA_ESTUDIO, cuentasConocidas, recordarCuenta, urlBorradores } from '../../core/gmail';
import { Component, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { DomSanitizer, type SafeHtml } from '@angular/platform-browser';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import { CuitPipe } from '../../core/cuit';
import { explicar } from '../../core/explicar';
import { ApiService, mensajeDeError, type EstadoGmailApi } from '../../core/services/api.service';
import { AvisosService } from '../../core/services/avisos.service';
import { ProcesoStore } from '../../core/services/proceso.store';
import { Encabezado } from '../../ui/encabezado';
import { Icono } from '../../ui/icono';
import type { ArchivoReporte, MailParaGmail, Proceso, ResultadoCliente, ResumenEjecucion } from '@shared/models';

const CLAVE_SUBIDOS = 'rm-subidos-gmail';

/** Márgenes y tipografía de la vista previa (dentro del iframe). */
const estiloVista = '<style>html,body{margin:0}body{padding:28px 32px 36px;color:#1f2937;line-height:1.6}img{border:1px solid #e2e5ea;border-radius:6px;margin:6px 0}</style>';

/**
 * «Ejecuciones»: el historial de reportes generados. A la izquierda la lista;
 * a la derecha la elegida, con su avance en vivo, los resultados por cliente,
 * el mail de cada uno (verlo y subirlo a Gmail). Los errores generales se muestran con la última línea del registro.
 */
@Component({
  selector: 'app-ejecuciones',
  imports: [Encabezado, Icono, CuitPipe, CategoriaPipe, RouterLink],
  templateUrl: './ejecuciones.html',
})
export class Ejecuciones {
  protected readonly proc = inject(ProcesoStore);
  private readonly api = inject(ApiService);
  private readonly avisos = inject(AvisosService);
  private readonly router = inject(Router);

  protected readonly idElegido = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id'))), { initialValue: null });

  /** Una del historial (las que no son la que corre en el servidor). */
  private readonly delDisco = signal<Proceso | null>(null);
  /** La hora «[20:45:25] » con la que empieza cada línea del registro. */
  protected readonly explicar = explicar;
  protected readonly ultimaHora = /^\[[\d:]+\]\s*/;
  protected readonly cargando = signal(false);
  protected readonly subiendo = signal<string | null>(null);
  /** «idEjecucion/cuit» de los mails ya subidos a Gmail desde esta PC. */
  private readonly subidos = signal<ReadonlySet<string>>(new Set());
  private readonly cacheMails = new Map<string, MailParaGmail>();
  private readonly mailsPedidos = new Map<string, Promise<MailParaGmail>>();
  private readonly sanitizer = inject(DomSanitizer);
  private readonly clientes = inject(ClientesStore);
  /** Datos actuales del cliente (categoría, actividad, ficha) para la tarjeta del resultado. */
  protected clienteDe(cuit: string) {
    return this.clientes.lista().find((c) => c.cuit === cuit) ?? null;
  }
  /** Casilla donde se guardan los borradores (la misma de «Nuevo reporte»). */
  private readonly cuentaElegida = signal(localStorage.getItem(CLAVE_GMAIL) || '');
  protected readonly cuentaGmail = computed(() => this.cuentaElegida() || this.proc.sistema()?.cuentaGmail || CUENTA_ESTUDIO);
  protected readonly cuentas = computed(() => [...new Set([this.cuentaGmail(), ...cuentasConocidas(), ...(this.gmailApi()?.direcciones ?? [])])]);

  /** Cambia la casilla de los borradores («Otra casilla…» la pide). */
  protected async cambiarCuenta(valor: string, select: HTMLSelectElement) {
    let c = valor;
    if (c === '__otra') {
      c = (prompt('¿En qué casilla de Gmail querés guardar los borradores?', '') ?? '').trim().toLowerCase();
      if (!/^[^@\s,]+@[^@\s,]+\.[^@\s,]+$/.test(c)) {
        select.value = this.cuentaGmail();
        if (c) this.avisos.mostrar('error', 'Ese no es un mail válido.');
        return;
      }
    }
    try {
      await firstValueFrom(this.api.guardarCuentaGmail(c));
      localStorage.setItem(CLAVE_GMAIL, c);
      recordarCuenta(c);
      this.cuentaElegida.set(c);
      const s = this.proc.sistema();
      if (s) this.proc.sistema.set({ ...s, cuentaGmail: c });
      this.avisos.mostrar('ok', `Los borradores se guardan en ${c}.`);
    } catch (e) {
      select.value = this.cuentaGmail();
      this.avisos.error(e);
    }
  }

  /** Borradores del Gmail de «Nuevo reporte». */
  protected readonly urlBorradores = computed(() => urlBorradores(this.proc.sistema()?.cuentaGmail));
  private readonly dialogoVista = viewChild.required<ElementRef<HTMLDialogElement>>('dialogoVista');

  /** El reporte que se está mirando en la vista previa. */
  protected readonly vista = signal<{ p: Proceso; r: ResultadoCliente; mail: MailParaGmail; html: SafeHtml } | null>(null);
  protected readonly abriendoVista = signal<string | null>(null);

  /** Lo que Acont no mostró llega como «[Límite de categoría]»: eso no se muestra. */
  protected definido(v: string | null | undefined): boolean {
    return !!v && !/^\[.*\]$/.test(v.trim());
  }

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

  // ---------- Gmail: credenciales y casillas conectadas ----------

  protected readonly gmailApi = signal<EstadoGmailApi | null>(null);
  /** ¿La casilla elegida tiene permiso para dejar borradores? */
  protected readonly conectada = computed(() => !!this.gmailApi()?.direcciones?.includes(this.cuentaGmail().toLowerCase()));
  /** La elegida es un «Enviar como» de otra casilla conectada (no una casilla propia). */
  protected readonly esAlias = computed(() => this.conectada() && !this.gmailApi()?.cuentas.includes(this.cuentaGmail().toLowerCase()));
  protected readonly conectando = signal(false);
  /** Modo prueba: «Para» la casilla del operador en lugar del cliente. */
  protected readonly modoPrueba = signal(false);

  protected async cambiarModoPrueba(activo: boolean) {
    try {
      this.modoPrueba.set((await firstValueFrom(this.api.guardarModoPruebaGmail(activo))).activo);
      if (activo) this.avisos.mostrar('alerta', 'Modo prueba: los borradores van dirigidos a tu casilla, no a los clientes.');
    } catch (e) {
      this.avisos.error(e);
    }
  }
  private readonly dialogoGmail = viewChild.required<ElementRef<HTMLDialogElement>>('dialogoGmail');

  private async refrescarGmail() {
    try {
      this.gmailApi.set(await firstValueFrom(this.api.estadoGmail()));
      this.modoPrueba.set((await firstValueFrom(this.api.modoPruebaGmail())).activo);
    } catch {
      // Sin servidor: se reintenta al volver a la pantalla.
    }
  }

  protected abrirConfigGmail() {
    this.dialogoGmail().nativeElement.showModal();
  }

  protected cerrarConfigGmail() {
    this.dialogoGmail().nativeElement.close();
  }

  /** Carga el JSON de credenciales que se descarga de Google Cloud. */
  protected async cargarCredenciales(input: HTMLInputElement) {
    const archivo = input.files?.[0];
    input.value = '';
    if (!archivo) return;
    try {
      const json = JSON.parse(await archivo.text());
      this.gmailApi.set(await firstValueFrom(this.api.credencialesGmail(json)));
      this.avisos.mostrar('ok', 'Credenciales de Google cargadas. Ahora conectá la casilla.');
      this.cerrarConfigGmail();
    } catch (e) {
      this.avisos.error(e instanceof SyntaxError ? new Error('Ese archivo no es un JSON válido.') : e);
    }
  }

  /** Abre el permiso de Google para la casilla elegida y espera a que vuelva conectada. */
  protected async conectar() {
    const cuenta = this.cuentaGmail();
    window.open(`/api/gmail/conectar?cuenta=${encodeURIComponent(cuenta)}`, '_blank');
    this.conectando.set(true);
    try {
      const fin = Date.now() + 5 * 60_000;
      while (Date.now() < fin) {
        await new Promise((r) => setTimeout(r, 2500));
        await this.refrescarGmail();
        if (this.conectada()) {
          this.avisos.mostrar('ok', `${cuenta} conectada: los borradores se guardan solos ahí.`);
          return;
        }
      }
    } finally {
      this.conectando.set(false);
    }
  }

  protected async desconectar() {
    const cuenta = this.cuentaGmail();
    if (!confirm(`¿Quitar el permiso de ${cuenta}? Para volver a usarla vas a tener que conectarla de nuevo.`)) return;
    try {
      this.gmailApi.set(await firstValueFrom(this.api.desconectarGmail(cuenta)));
    } catch (e) {
      this.avisos.error(e);
    }
  }

  constructor() {
    void this.refrescarGmail();
    try {
      this.subidos.set(new Set(JSON.parse(localStorage.getItem(CLAVE_SUBIDOS) ?? '[]') as string[]));
    } catch {
      // Lista rota: se empieza de cero.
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

  /** Ejecuciones ya leídas: al volver a una se muestra al instante y se actualiza por detrás. */
  private readonly cacheEjecuciones = new Map<string, Proceso>();
  private readonly pedidas = new Map<string, Promise<Proceso>>();

  private pedirEjecucion(id: string): Promise<Proceso> {
    let pr = this.pedidas.get(id);
    if (!pr) {
      pr = firstValueFrom(this.api.ejecucion(id)).then((p) => (this.cacheEjecuciones.set(id, p), p));
      pr.finally(() => this.pedidas.delete(id)).catch(() => undefined);
      this.pedidas.set(id, pr);
    }
    return pr;
  }

  /** Precarga una ejecución (al pasar el mouse por el historial). */
  protected precargar(id: string): void {
    if (!this.cacheEjecuciones.has(id) && this.proc.proceso()?.id !== id) void this.pedirEjecucion(id).catch(() => undefined);
  }

  /** Precarga el mail de un cliente (al pasar el mouse por «Ver»). */
  protected precargarMail(p: Proceso, r: ResultadoCliente): void {
    void this.traerMail(p, r).catch(() => undefined);
  }

  private async cargar(id: string) {
    if (this.delDisco()?.id === id) return;
    const guardada = this.cacheEjecuciones.get(id);
    if (guardada) this.delDisco.set(guardada);
    else this.cargando.set(true);
    try {
      const p = await this.pedirEjecucion(id);
      if (this.idElegido() === id) this.delDisco.set(p);
    } catch {
      if (!guardada) this.delDisco.set(null);
    } finally {
      this.cargando.set(false);
    }
  }

  protected fecha(iso: string | null): string {
    return iso ? new Date(iso).toLocaleDateString('es-AR', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }) : '—';
  }

  /** Día del mes («08») y mes corto («dic») para la tarjetita de la fecha. */
  protected dia(iso: string | null): string {
    return iso ? new Date(iso).toLocaleDateString('es-AR', { day: '2-digit' }) : '—';
  }

  protected mesCorto(iso: string | null): string {
    return iso ? new Date(iso).toLocaleDateString('es-AR', { month: 'short' }).replace('.', '') : '';
  }

  protected fechaLarga(iso: string | null): string {
    return iso ? new Date(iso).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' }) : '—';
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

  /** Ya está en Borradores: lo creó el reporte (draft_id) o se subió desde esta PC. */
  protected subido(p: Proceso, r: ResultadoCliente): boolean {
    return !!r.borrador?.id || this.subidos().has(`${p.id}/${r.cuit}`);
  }

  protected tituloSubido(r: ResultadoCliente): string {
    const b = r.borrador;
    return b?.id
      ? `Borrador en ${b.casilla}${b.prueba ? ' (modo prueba: para la casilla del operador)' : ''} · id ${b.id}. Tocá para crearlo de nuevo.`
      : 'Ya lo subiste a Gmail desde esta PC. Tocá para subirlo de nuevo.';
  }

  private async traerMail(p: Proceso, r: ResultadoCliente): Promise<MailParaGmail> {
    const clave = `${p.id}/${r.cuit}`;
    let m = this.cacheMails.get(clave);
    if (!m) {
      let pr = this.mailsPedidos.get(clave);
      if (!pr) {
        pr = firstValueFrom(this.api.mailGmail(p.id!, r.cuit));
        this.mailsPedidos.set(clave, pr);
        pr.finally(() => this.mailsPedidos.delete(clave)).catch(() => undefined);
      }
      m = await pr;
      this.cacheMails.set(clave, m);
    }
    return m;
  }

  protected async verVista(p: Proceso, r: ResultadoCliente) {
    this.abriendoVista.set(r.cuit);
    try {
      const mail = await this.traerMail(p, r);
      // El mail lo arma el servidor (datos escapados); el iframe va sin scripts.
      const html = this.sanitizer.bypassSecurityTrustHtml(estiloVista + mail.html);
      this.vista.set({ p, r, mail, html });
      this.dialogoVista().nativeElement.showModal();
    } catch (e) {
      this.avisos.error(e);
    } finally {
      this.abriendoVista.set(null);
    }
  }

  protected cerrarVista() {
    this.dialogoVista().nativeElement.close();
  }

  /** El iframe crece con el mail, así se lee con un solo scroll. */
  protected ajustarAlto(ev: Event) {
    const f = ev.target as HTMLIFrameElement;
    const doc = f.contentDocument;
    if (!doc) return;
    const medir = () => (f.style.height = `${doc.documentElement.scrollHeight}px`);
    medir();
    // Las capturas tardan un poco en dibujarse: se vuelve a medir con cada una.
    doc.querySelectorAll('img').forEach((img) => img.addEventListener('load', medir));
  }

  /** Los avisos del bot sin la parte técnica entre paréntesis. */
  protected avisoSimple(texto: string): string {
    return texto.replace(/\s*\([^)]*(timeout|locator|waitFor|exceeded|selector|Error)[^)]*\)/gi, '').trim();
  }

  protected async subir(p: Proceso, r: ResultadoCliente) {
    if (this.subiendoTodos()) return;
    this.subiendo.set(r.cuit);
    try {
      // El servidor lo deja directo en Borradores de Gmail.
      const b = await firstValueFrom(this.api.borradorGmail(p.id!, r.cuit));
      r.borrador = b;
      this.avisos.mostrar('ok', `Borrador de ${r.nombre} guardado en ${b.casilla}${b.prueba ? ' (modo prueba)' : ''}.`);
      if (b.grupoActivo === false) {
        this.avisos.mostrar('alerta', `Salió De ${b.remitente}: monotributistas@ no está en «Enviar como» de ${b.casilla} (Gmail › Configuración › Cuentas e importación › Enviar mensaje como).`);
      }
      this.marcarSubido(p, r);
    } catch (e) {
      this.avisos.error(e);
      void this.refrescarGmail();
    } finally {
      this.subiendo.set(null);
    }
  }

  /** Avance de «Subir todos a Borradores» (null si no está corriendo). */
  protected readonly subiendoTodos = signal<{ hechos: number; total: number } | null>(null);

  /** Los clientes con mail listo que todavía no se subieron desde esta PC. */
  protected pendientesDeSubir(p: Proceso): ResultadoCliente[] {
    return p.resultados.filter((r) => r.ok && r.archivos?.includes('mail') && !this.subido(p, r));
  }

  /** Sube a Borradores, uno tras otro, todos los que faltan. */
  protected async subirTodos(p: Proceso) {
    const lista = this.pendientesDeSubir(p);
    if (!lista.length || this.subiendoTodos() || this.subiendo()) return;
    this.subiendoTodos.set({ hechos: 0, total: lista.length });
    try {
      // Un solo pedido: el servidor revisa la casilla y el alias una vez y crea todos.
      const res = await firstValueFrom(this.api.borradoresGmail(p.id!, lista.map((r) => r.cuit)));
      p.borradores = res;
      const porCuit = new Map(res.creados.map((c) => [c.cuit, c.draftId]));
      const errores = new Map(res.errores.map((e) => [e.cuit, e.error]));
      for (const r of lista) {
        const id = porCuit.get(r.cuit);
        if (id) {
          r.borrador = { id, casilla: res.cuenta, prueba: res.prueba, remitente: res.remitente, grupoActivo: res.grupoActivo, cuando: new Date().toISOString() };
          this.marcarSubido(p, r);
        } else if (errores.has(r.cuit)) {
          r.borrador = { id: '', casilla: res.cuenta, cuando: new Date().toISOString(), error: errores.get(r.cuit) };
        }
      }
      if (res.creados.length) {
        this.avisos.mostrar('ok', `${res.creados.length} ${res.creados.length === 1 ? 'borrador guardado' : 'borradores guardados'} en ${res.cuenta}${res.prueba ? ' (modo prueba)' : ''}.`);
      }
      if (res.aviso) this.avisos.mostrar('alerta', res.aviso);
      if (res.errores.length) {
        this.avisos.mostrar('error', res.errores.map((e) => `${e.nombre}: ${e.error}`));
      }
    } catch (e) {
      this.avisos.error(e);
      void this.refrescarGmail();
    } finally {
      this.subiendoTodos.set(null);
    }
  }

  protected readonly cancelando = signal(false);

  protected async cancelar() {
    if (!confirm('¿Cancelar el reporte en curso? Los clientes que ya terminaron quedan guardados.')) return;
    this.cancelando.set(true);
    try {
      await firstValueFrom(this.api.cancelarProceso());
      this.avisos.mostrar('ok', 'Reporte cancelado.');
    } catch (e) {
      this.avisos.error(e);
    } finally {
      this.cancelando.set(false);
    }
  }

  private marcarSubido(p: Proceso, r: ResultadoCliente) {
    const nuevos = new Set(this.subidos()).add(`${p.id}/${r.cuit}`);
    this.subidos.set(nuevos);
    localStorage.setItem(CLAVE_SUBIDOS, JSON.stringify([...nuevos].slice(-500)));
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
      this.avisos.error(e);
    }
  }
}
