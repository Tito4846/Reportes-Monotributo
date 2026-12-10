import { Pipe, PipeTransform } from '@angular/core';
import { formatearCuit } from '@shared/cuit';

export { formatearCuit, limpiarCuit } from '@shared/cuit';

/** Muestra el CUIT con guiones: `{{ c.cuit | cuit }}`. */
@Pipe({ name: 'cuit' })
export class CuitPipe implements PipeTransform {
  transform(cuit: string): string {
    return formatearCuit(cuit);
  }
}
