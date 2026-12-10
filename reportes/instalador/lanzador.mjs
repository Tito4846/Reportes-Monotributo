// Arranque de la app instalada: el acceso directo ejecuta este archivo con el
// Node que viene incluido (en una consola minimizada que se cierra enseguida).
// Levanta el servidor en esta PC (solo accesible desde
// ella) y abre la app en una ventana de Chrome. La ventana usa el Chrome normal
// del usuario, así los enlaces a Gmail abren con su sesión. El servidor queda
// andando en segundo plano: al volver a abrir la app solo se abre otra ventana.
import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { format } from 'node:util';

const AQUI = import.meta.dirname;
const PUERTO = Number(process.env.API_PORT || 4123);
const URL_APP = `http://localhost:${PUERTO}/`;
const BASE = join(process.env.LOCALAPPDATA || AQUI, 'Reportes Monotributo');
const CARPETA_DATOS = process.env.DATA_DIR || join(BASE, 'data');

mkdirSync(BASE, { recursive: true });
mkdirSync(CARPETA_DATOS, { recursive: true });

// Todo lo que imprime el servidor queda en registro.log (no hay consola).
const registro = createWriteStream(join(BASE, 'registro.log'), { flags: 'a' });
for (const nivel of ['log', 'info', 'warn', 'error']) {
  console[nivel] = (...args) => registro.write(`[${new Date().toLocaleString('es-AR')}] ${format(...args)}\n`);
}
process.on('uncaughtException', (e) => console.error('Error no controlado:', e));
process.on('unhandledRejection', (e) => console.error('Promesa rechazada:', e));

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

async function pedir(ruta) {
  try {
    const r = await fetch(`http://127.0.0.1:${PUERTO}${ruta}`, { signal: AbortSignal.timeout(1500) });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

/** ¿Ya hay una copia de la app corriendo en el puerto? */
const appViva = async () => (await pedir('/api/estado')) !== null;

function rutaChrome() {
  const bases = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA];
  for (const b of bases) {
    const r = b && join(b, 'Google', 'Chrome', 'Application', 'chrome.exe');
    if (r && existsSync(r)) return r;
  }
  return null;
}

/** Abre la app en una ventana de Chrome (o en el navegador si no hay Chrome). */
function abrirVentana() {
  const chrome = rutaChrome();
  if (!chrome) {
    // Sin Chrome el bot no funciona igual, pero al menos se ve la app y su aviso.
    spawn('cmd', ['/c', 'start', '', URL_APP], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    return;
  }
  spawn(chrome, [`--app=${URL_APP}`, '--window-size=1366,860'], { detached: true, stdio: 'ignore' }).unref();
}

/** Modo servidor: corre oculto y en segundo plano (lo lanza `principal`). */
async function servidor() {
  process.env.DATA_DIR = CARPETA_DATOS;
  process.env.FRONTEND_DIR = join(AQUI, 'web');
  process.env.API_PORT = String(PUERTO);
  process.env.API_HOST = '127.0.0.1';
  // La versión instalada: con ella el servidor busca actualizaciones en GitHub.
  try {
    process.env.APP_VERSION = JSON.parse(readFileSync(join(AQUI, 'package.json'), 'utf-8')).version;
  } catch {}
  console.log(`Iniciando Reportes Monotributo (datos en ${CARPETA_DATOS})`);
  await import(pathToFileURL(join(AQUI, 'servidor.mjs')).href);
}

async function principal() {
  if (!(await appViva())) {
    // Arranca el servidor en otro proceso, oculto y que sigue al cerrar esta consola.
    spawn(process.execPath, [join(AQUI, 'lanzador.mjs'), '--servidor'], {
      cwd: AQUI,
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
    }).unref();
    for (let i = 0; i < 80 && !(await appViva()); i++) await esperar(250);
    if (!(await appViva())) {
      console.error(`El servidor no respondió en el puerto ${PUERTO}.`);
      return registro.end(() => process.exit(1));
    }
  }
  // Después de una actualización solo se levanta el servidor: la ventana abierta se recarga sola.
  if (!process.argv.includes('--sin-ventana')) abrirVentana();
  setTimeout(() => registro.end(() => process.exit(0)), 1500);
}

const modoServidor = process.argv.includes('--servidor');
(modoServidor ? servidor() : principal()).catch((e) => {
  console.error('No se pudo iniciar la app:', e);
  registro.end(() => process.exit(1));
});
