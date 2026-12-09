import { Component, OnInit, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AvisosService } from './core/services/avisos.service';
import { ClientesStore } from './core/services/clientes.store';
import { ProcesoStore } from './core/services/proceso.store';
import { mensajeDeError } from './core/services/api.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  styleUrl: './app.css',
  templateUrl: './app.html',
})
export class App implements OnInit {
  protected readonly clientes = inject(ClientesStore);
  protected readonly proc = inject(ProcesoStore);
  protected readonly avisos = inject(AvisosService);

  /** Sitio de Acont (el bot entra por la app de estudios, ver src/server/config.ts). */
  protected readonly urlAcont = 'https://acont.com.ar/';

  ngOnInit(): void {
    this.clientes.cargar().catch((e) => this.avisos.mostrar('error', mensajeDeError(e)));
    this.proc.iniciarConsulta();
  }
}
