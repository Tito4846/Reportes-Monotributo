import { Routes } from '@angular/router';
import { NuevoReporte } from './features/nuevo/nuevo-reporte';
import { Ejecuciones } from './features/ejecuciones/ejecuciones';
import { Clientes } from './features/clientes/clientes';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'nuevo' },
  { path: 'nuevo', component: NuevoReporte, title: 'Nuevo reporte · Reportes Monotributo' },
  { path: 'ejecuciones', component: Ejecuciones, title: 'Ejecuciones · Reportes Monotributo' },
  { path: 'ejecuciones/:id', component: Ejecuciones, title: 'Ejecución · Reportes Monotributo' },
  { path: 'clientes', component: Clientes, title: 'Clientes · Reportes Monotributo' },
  // Direcciones viejas
  { path: 'reportes', redirectTo: 'nuevo' },
  { path: '**', redirectTo: 'nuevo' },
];
