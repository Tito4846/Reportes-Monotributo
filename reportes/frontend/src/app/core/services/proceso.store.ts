import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import type { EstadoSistema, Proceso, ResumenEjecucion, SolicitudProceso } from '@shared/models';

/**
 * Estado del procesamiento (corre en el servidor) y el historial de
 * ejecuciones. Mientras hay una en curso consulta el avance cada 2 segundos.
 */
@Injectable({ providedIn: 'root' })
export class ProcesoStore {
  private readonly api = inject(ApiService);
  private timer?: ReturnType<typeof setInterval>;

  /** La ejecución en memoria del servidor (la última que se lanzó). */
  readonly proceso = signal<Proceso | null>(null);
  /** Chrome, carpeta de salida y Gmail (GET /api/estado). */
  readonly sistema = signal<EstadoSistema | null>(null);
  /** Historial, de la más nueva a la más vieja. */
  readonly ejecuciones = signal<ResumenEjecucion[]>([]);
  readonly cargoHistorial = signal(false);

  readonly corriendo = computed(() => this.proceso()?.estado === 'corriendo');

  iniciarConsulta() {
    this.api.estado().subscribe({ next: (s) => this.sistema.set(s), error: () => {} });
    this.consultar();
    void this.recargarHistorial();
  }

  /** Lanza una ejecución y devuelve su id. */
  async iniciar(s: SolicitudProceso): Promise<string> {
    const p = await firstValueFrom(this.api.iniciarProceso(s));
    this.proceso.set(p);
    this.sondear();
    void this.recargarHistorial();
    return p.id!;
  }

  async recargarHistorial() {
    try {
      this.ejecuciones.set(await firstValueFrom(this.api.listarEjecuciones()));
    } catch {
      // Sin servidor: queda la lista que había.
    } finally {
      this.cargoHistorial.set(true);
    }
  }

  async eliminar(id: string) {
    this.ejecuciones.set(await firstValueFrom(this.api.eliminarEjecucion(id)));
  }

  private consultar() {
    this.api.estadoProceso().subscribe({
      next: (p) => {
        const antes = this.proceso();
        this.proceso.set(p);
        if (p.estado === 'corriendo') this.sondear();
        else {
          clearInterval(this.timer);
          this.timer = undefined;
        }
        // Avanzó o terminó: el historial también cambia.
        if (antes && (antes.procesados !== p.procesados || antes.estado !== p.estado)) void this.recargarHistorial();
      },
      error: () => {},
    });
  }

  private sondear() {
    if (this.timer) return;
    this.timer = setInterval(() => this.consultar(), 2000);
  }
}
