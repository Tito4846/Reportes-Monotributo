import { Component, input } from '@angular/core';

/** Título de cada pantalla, con una bajada y, a la derecha, las acciones (<ng-content>). */
@Component({
  selector: 'app-encabezado',
  host: { class: 'encabezado' },
  template: `
    <div class="min-w-0">
      <h1>{{ titulo() }}</h1>
      @if (bajada()) { <p>{{ bajada() }}</p> }
    </div>
    <div class="encabezado-acciones"><ng-content /></div>
  `,
})
export class Encabezado {
  readonly titulo = input.required<string>();
  readonly bajada = input('');
}
