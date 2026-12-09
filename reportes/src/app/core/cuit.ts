import { Pipe, PipeTransform } from '@angular/core';

/** 20173187727 → 20-17318772-7 (solo para mostrar; se guarda sin guiones). */
export function formatearCuit(cuit: string): string {
  const d = (cuit ?? '').replace(/\D/g, '');
  return d.length === 11 ? `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}` : cuit;
}

export function limpiarCuit(cuit: string): string {
  return (cuit ?? '').replace(/\D/g, '');
}

@Pipe({ name: 'cuit' })
export class CuitPipe implements PipeTransform {
  transform(cuit: string): string {
    return formatearCuit(cuit);
  }
}
