import { Injectable, signal } from '@angular/core';
import { explicar } from '../explicar';

export type NivelAviso = 'ok' | 'error' | 'alerta';

export interface Aviso {
  id: number;
  nivel: NivelAviso;
  titulo: string;
  lineas: string[];
}

const TITULOS: Record<NivelAviso, string> = {
  ok: 'Listo',
  error: 'No se pudo completar',
  alerta: 'Tené en cuenta',
};

/**
 * Notificaciones flotantes (abajo a la derecha). Las de éxito y alerta se van
 * solas; las de error quedan hasta que se cierran.
 */
@Injectable({ providedIn: 'root' })
export class AvisosService {
  readonly lista = signal<Aviso[]>([]);
  private siguiente = 1;

  mostrar(nivel: NivelAviso, texto: string | string[], titulo = TITULOS[nivel]) {
    const id = this.siguiente++;
    const lineas = (Array.isArray(texto) ? texto : [texto]).filter(Boolean);
    // Como mucho tres a la vez: se va la más vieja.
    this.lista.update((l) => [...l.slice(-2), { id, nivel, titulo, lineas }]);
    setTimeout(() => this.cerrar(id), nivel === 'ok' ? 4000 : nivel === 'alerta' ? 8000 : 15000);
  }

  /** Un error contado en criollo: qué pasó y qué hacer. */
  error(e: unknown) {
    const { titulo, detalle } = explicar(e);
    this.mostrar('error', detalle, titulo);
  }

  cerrar(id?: number) {
    this.lista.update((l) => (id === undefined ? [] : l.filter((a) => a.id !== id)));
  }
}
