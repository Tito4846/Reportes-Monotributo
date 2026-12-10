import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { CuitPipe } from '../../core/cuit';
import { CategoriaPipe } from '../../core/categoria';
import { AvisosService } from '../../core/services/avisos.service';
import { ClientesStore } from '../../core/services/clientes.store';
import { Encabezado } from '../../ui/encabezado';
import { Icono } from '../../ui/icono';
import { Avatar } from '../../ui/avatar';
import type { Cliente } from '@shared/models';
import { ClienteForm } from './cliente-form';
import { TraerAcont } from './traer-acont';
import { ImportarClientes } from './importar-clientes';

type Filtro = 'todos' | 'con_ficha' | 'a_buscar' | 'sin_mail';

/** Desde este ancho el cliente se edita en el panel de la derecha y no en una ventana. */
const ANCHO_PANEL = '(min-width: 1024px)';

/**
 * Clientes: el listado con filtros a la izquierda y, a la derecha, el resumen
 * con «Cargar desde JSON» o el cliente que se está editando.
 */
@Component({
  selector: 'app-clientes',
  imports: [CuitPipe, CategoriaPipe, Encabezado, Icono, Avatar, ClienteForm, ImportarClientes, TraerAcont],
  templateUrl: './clientes.html',
})
export class Clientes {
  protected readonly store = inject(ClientesStore);
  private readonly avisos = inject(AvisosService);

  protected readonly busqueda = signal('');
  protected readonly filtro = signal<Filtro>('todos');
  protected readonly formAbierto = signal(false);
  protected readonly editando = signal<Cliente | null>(null);
  protected readonly anchoGrande = signal(typeof matchMedia !== 'undefined' && matchMedia(ANCHO_PANEL).matches);

  constructor() {
    if (typeof matchMedia !== 'undefined') {
      const consulta = matchMedia(ANCHO_PANEL);
      const cambiar = (e: MediaQueryListEvent) => this.anchoGrande.set(e.matches);
      consulta.addEventListener('change', cambiar);
      inject(DestroyRef).onDestroy(() => consulta.removeEventListener('change', cambiar));
    }
  }

  protected readonly visibles = computed(() => {
    const q = this.busqueda().trim().toLocaleLowerCase('es');
    const digitos = q.replace(/\D/g, '');
    return this.store
      .lista()
      .filter((c) => {
        const f = this.filtro();
        if (f === 'con_ficha') return !!c.url_ficha;
        if (f === 'a_buscar') return !c.url_ficha;
        if (f === 'sin_mail') return !c.email;
        return true;
      })
      .filter(
        (c) =>
          !q ||
          c.nombre.toLocaleLowerCase('es').includes(q) ||
          (c.email ?? '').toLocaleLowerCase('es').includes(q) ||
          (digitos.length >= 3 && c.cuit.includes(digitos)),
      );
  });

  protected readonly filtros = computed(() => {
    const total = this.store.lista().length;
    const conFicha = this.store.conFicha();
    return [
      { id: 'todos' as const, texto: 'Todos', cantidad: total, alerta: false },
      { id: 'con_ficha' as const, texto: 'Ficha ubicada', cantidad: conFicha, alerta: false },
      { id: 'a_buscar' as const, texto: 'Ficha a buscar', cantidad: total - conFicha, alerta: false },
      { id: 'sin_mail' as const, texto: 'Sin mail', cantidad: this.store.sinMail(), alerta: true },
    ];
  });

  protected abrir(c: Cliente | null): void {
    this.editando.set(c);
    // Reabrir aunque ya esté abierto, para que tome el cliente nuevo.
    this.formAbierto.set(false);
    queueMicrotask(() => this.formAbierto.set(true));
  }

  protected guardado(nombre: string) {
    this.avisos.mostrar('ok', `Se guardó «${nombre}».`);
  }
}
