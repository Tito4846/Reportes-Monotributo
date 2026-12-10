import { informarCasillasGmail } from './mail/gmail-api';
import express from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { CARPETA_FRONTEND, HOST, PUERTO } from './config';
import { api } from './rutas/api';
import { completarCategorias } from './datos/clientes.store';

/**
 * Servidor del generador de reportes: la API en /api (clientes, bot de Acont,
 * ejecuciones y mails) y, si el frontend está compilado, también la app.
 * En desarrollo el frontend corre aparte (ng serve) y le pide la API a este.
 */
const app = express();

app.use('/api', api);
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Esa ruta de la API no existe.' });
});

if (existsSync(join(CARPETA_FRONTEND, 'index.html'))) {
  app.use(express.static(CARPETA_FRONTEND, { index: false }));
  // Cualquier otra ruta es de la app de Angular.
  app.use((_req, res) => res.sendFile(join(CARPETA_FRONTEND, 'index.html')));
}

const alEscuchar = (error?: Error) => {
  if (error) throw error;
  console.log(`API de Reportes Monotributo en http://localhost:${PUERTO}`);
  // Los clientes procesados antes de que se guardara la categoría la toman de su último reporte.
  completarCategorias().catch((e) => console.error('No se pudo completar la categoría de los clientes:', e));
  // En qué casilla (users.getProfile) quedan los borradores.
  informarCasillasGmail().catch((e) => console.error('Gmail:', (e as Error).message));
};
if (HOST) app.listen(PUERTO, HOST, alEscuchar);
else app.listen(PUERTO, alEscuchar);
