import { RenderMode, ServerRoute } from '@angular/ssr';

export const serverRoutes: ServerRoute[] = [
  {
    // La pantalla depende de la API local (clientes, estado del proceso),
    // así que se renderiza en el navegador.
    path: '**',
    renderMode: RenderMode.Client,
  },
];
