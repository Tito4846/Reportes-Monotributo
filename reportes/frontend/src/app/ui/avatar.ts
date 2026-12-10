import { Component, computed, input } from '@angular/core';

/** Cuadradito con las iniciales del cliente; el color sale del nombre (siempre el mismo). */
@Component({
  selector: 'app-avatar',
  host: {
    class: 'avatar',
    'aria-hidden': 'true',
    '[class.avatar-sm]': "tam() === 'sm'",
    '[class.avatar-lg]': "tam() === 'lg'",
    '[style.--tono]': 'tono()',
  },
  template: '{{ iniciales() }}',
})
export class Avatar {
  readonly nombre = input.required<string>();
  readonly tam = input<'sm' | 'md' | 'lg'>('md');

  protected readonly iniciales = computed(() => {
    const palabras = this.nombre()
      .replace(/[^\p{L}\s]/gu, ' ')
      .split(/\s+/)
      .filter((p) => p.length > 1 || /\p{Lu}/u.test(p));
    const letras = palabras.slice(0, 2).map((p) => p[0]);
    return (letras.join('') || this.nombre().slice(0, 2)).toUpperCase();
  });

  protected readonly tono = computed(() => {
    let h = 0;
    for (const ch of this.nombre()) h = (h * 31 + ch.charCodeAt(0)) % 360;
    return h;
  });
}
