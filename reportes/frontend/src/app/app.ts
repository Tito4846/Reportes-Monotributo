import { Component, OnInit, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AvisosService } from './core/services/avisos.service';
import { ClientesStore } from './core/services/clientes.store';
import { ProcesoStore } from './core/services/proceso.store';
import { ApiService, mensajeDeError } from './core/services/api.service';
import { Icono } from './ui/icono';
import { VERSION } from './version';

/** Estructura de la app: barra superior con la navegación, la pantalla y las notificaciones. */
@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Icono],
  templateUrl: './app.html',
})
export class App implements OnInit {
  protected readonly clientes = inject(ClientesStore);
  protected readonly proc = inject(ProcesoStore);
  protected readonly avisos = inject(AvisosService);
  private readonly api = inject(ApiService);
  protected readonly version = VERSION;
  /** Versión nueva publicada en GitHub (solo en la app instalada). */
  protected readonly nueva = signal<string | null>(null);
  protected readonly notas = signal('');
  protected readonly actualizando = signal(false);

  ngOnInit(): void {
    this.clientes.cargar().catch((e) => this.avisos.error(e));
    this.proc.iniciarConsulta();
    this.buscarActualizacion();
    // Si la app queda abierta todo el día, se vuelve a fijar cada tanto.
    setInterval(() => this.buscarActualizacion(), 3 * 60 * 60_000);
  }

  private async buscarActualizacion() {
    try {
      const r = await firstValueFrom(this.api.buscarActualizacion());
      this.nueva.set(r.nueva ?? null);
      this.notas.set(r.notas ?? '');
    } catch {
      // Sin internet o sin servidor: se reintenta más tarde.
    }
  }

  /** Baja e instala la versión nueva; cuando el servidor vuelve, recarga la app. */
  protected async actualizar() {
    const nueva = this.nueva();
    if (!nueva || this.actualizando()) return;
    if (this.proc.corriendo()) {
      this.avisos.mostrar('alerta', 'Hay un reporte en curso: actualizá cuando termine.');
      return;
    }
    this.actualizando.set(true);
    try {
      await firstValueFrom(this.api.instalarActualizacion());
    } catch (e) {
      this.actualizando.set(false);
      this.avisos.error(e);
      return;
    }
    // El instalador apaga el servidor, reemplaza los archivos y lo vuelve a levantar.
    const fin = Date.now() + 4 * 60_000;
    while (Date.now() < fin) {
      await new Promise((r) => setTimeout(r, 2500));
      const r = await firstValueFrom(this.api.buscarActualizacion(true)).catch(() => null);
      if (r && r.actual === nueva) {
        location.reload();
        return;
      }
    }
    this.actualizando.set(false);
    this.avisos.mostrar('error', 'La actualización tardó demasiado. Cerrá la app y volvé a abrirla desde el acceso directo.');
  }
}
