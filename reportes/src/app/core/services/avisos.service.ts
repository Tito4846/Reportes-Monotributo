import { Injectable, signal } from '@angular/core';

export interface Aviso {
  nivel: 'ok' | 'error' | 'alerta';
  texto: string;
}

/** Avisos cortos que se muestran arriba de la pantalla (ver app.html). */
@Injectable({ providedIn: 'root' })
export class AvisosService {
  readonly actual = signal<Aviso | null>(null);
  private timer?: ReturnType<typeof setTimeout>;

  mostrar(nivel: Aviso['nivel'], texto: string) {
    clearTimeout(this.timer);
    this.actual.set({ nivel, texto });
    if (nivel === 'ok') this.timer = setTimeout(() => this.cerrar(), 5000);
  }

  cerrar() {
    this.actual.set(null);
  }
}
