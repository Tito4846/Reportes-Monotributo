import { Pipe, PipeTransform } from '@angular/core';
import type { Cliente } from '@shared/models';

/** «Servicios» → «Serv.», venta de bienes → «Bienes», como lo abrevia Acont. */
export function abreviarActividad(actividad: string | undefined): string {
  const a = (actividad ?? '').trim();
  if (!a) return '';
  if (/servic/i.test(a)) return 'Serv.';
  if (/bien|venta|comerc/i.test(a)) return 'Bienes';
  return a;
}

/** Etiqueta de la categoría del cliente: «Categoría E · Serv.» (vacía si no la tiene). */
export function textoCategoria(c: Pick<Cliente, 'categoria' | 'actividad'>): string {
  if (!c.categoria) return '';
  const act = abreviarActividad(c.actividad);
  return `Categoría ${c.categoria}${act ? ' · ' + act : ''}`;
}

@Pipe({ name: 'categoria' })
export class CategoriaPipe implements PipeTransform {
  transform(c: Pick<Cliente, 'categoria' | 'actividad'>): string {
    return textoCategoria(c);
  }
}
