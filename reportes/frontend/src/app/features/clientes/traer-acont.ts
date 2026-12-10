import { Component, inject, signal } from '@angular/core';
import { mensajeDeError } from '../../core/services/api.service';
import { AvisosService } from '../../core/services/avisos.service';
import { ClientesStore } from '../../core/services/clientes.store';

/** «Traer de Acont»: el bot entra con la cuenta del estudio y suma todos los clientes de Gestión Clientes. */
@Component({
  selector: 'app-traer-acont',
  templateUrl: './traer-acont.html',
})
export class TraerAcont {
  private readonly store = inject(ClientesStore);
  private readonly avisos = inject(AvisosService);

  protected readonly abierto = signal(false);
  protected readonly cuit = signal(cuitRecordado());
  protected readonly password = signal('');
  protected readonly trayendo = signal(false);
  protected readonly error = signal<string | null>(null);

  protected async traer(): Promise<void> {
    if (this.trayendo()) return;
    if (this.cuit().replace(/\D/g, '').length !== 11 || !this.password()) {
      this.error.set('Completá el CUIT del estudio y la contraseña de Acont.');
      return;
    }
    this.trayendo.set(true);
    this.error.set(null);
    try {
      const r = await this.store.traerDeAcont(this.cuit(), this.password());
      this.avisos.mostrar('ok', [
        `Se leyeron ${r.leidos} clientes en Acont.`,
        `${r.agregados.length} nuevos · ${r.actualizados.length} ya estaban.`,
        'También quedaron guardados en data/clientes-acont.json.',
      ], 'Clientes traídos de Acont');
      this.password.set('');
      this.abierto.set(false);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.trayendo.set(false);
    }
  }
}

function cuitRecordado(): string {
  try {
    const r = JSON.parse(localStorage.getItem('rm-ultimo-reporte') ?? 'null') as { cuitEstudio?: string } | null;
    const d = (r?.cuitEstudio ?? '').replace(/\D/g, '');
    return d.length === 11 ? `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}` : '';
  } catch {
    return '';
  }
}
