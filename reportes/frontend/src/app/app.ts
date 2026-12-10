import { Component, OnInit, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AvisosService } from './core/services/avisos.service';
import { ClientesStore } from './core/services/clientes.store';
import { ProcesoStore } from './core/services/proceso.store';
import { mensajeDeError } from './core/services/api.service';
import { Icono } from './ui/icono';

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

  protected readonly avance = computed(() => {
    const p = this.proc.proceso();
    return p && p.total ? Math.round((p.procesados / p.total) * 100) : 0;
  });

  ngOnInit(): void {
    this.clientes.cargar().catch((e) => this.avisos.error(e));
    this.proc.iniciarConsulta();
  }
}
