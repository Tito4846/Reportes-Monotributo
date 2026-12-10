import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Actualización automática de la app instalada: busca la última versión
 * publicada en GitHub Releases y, si es más nueva, baja el instalador y lo
 * corre en silencio. El instalador apaga este servidor, reemplaza los archivos
 * y lo vuelve a levantar (sin abrir otra ventana: la app se recarga sola).
 *
 * Solo funciona en la app instalada (el lanzador pasa APP_VERSION). En
 * desarrollo no hay actualizaciones.
 */

/** Repositorio de GitHub donde se publican las versiones. Se cambia con ACTUALIZACIONES_REPO. */
const REPO = process.env['ACTUALIZACIONES_REPO'] || 'Tito4846/Reportes-Monotributo';
const ARCHIVO = 'Instalar-Reportes-Monotributo.exe';
const VERSION_ACTUAL = process.env['APP_VERSION'] || '';

export interface EstadoActualizacion {
  /** Versión instalada ('' en desarrollo). */
  actual: string;
  /** Versión nueva disponible, si hay. */
  nueva?: string;
  /** Novedades de la versión nueva (texto de la release). */
  notas?: string;
}

interface Release {
  tag_name: string;
  body?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets: { name: string; browser_download_url: string }[];
}

const numeros = (v: string) => v.replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0);

/** ¿`a` es más nueva que `b`? (1.0.10 > 1.0.9) */
export function esMasNueva(a: string, b: string): boolean {
  const x = numeros(a);
  const y = numeros(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d > 0;
  }
  return false;
}

// GitHub limita las consultas sin cuenta: se guarda la respuesta un rato.
let cache: { cuando: number; release: Release | null } | null = null;
const VIGENCIA_MS = 30 * 60_000;

async function ultimaRelease(forzar = false): Promise<Release | null> {
  if (!forzar && cache && Date.now() - cache.cuando < VIGENCIA_MS) return cache.release;
  const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'reportes-monotributo' },
    signal: AbortSignal.timeout(10_000),
  });
  const release = r.status === 404 ? null : r.ok ? ((await r.json()) as Release) : null;
  if (!r.ok && r.status !== 404) throw new Error(`GitHub respondió ${r.status}`);
  cache = { cuando: Date.now(), release };
  return release;
}

export async function buscarActualizacion(forzar = false): Promise<EstadoActualizacion> {
  if (!VERSION_ACTUAL) return { actual: '' };
  const release = await ultimaRelease(forzar).catch(() => null);
  if (!release || release.draft || release.prerelease) return { actual: VERSION_ACTUAL };
  const nueva = release.tag_name.replace(/^v/i, '');
  const tieneInstalador = release.assets.some((a) => a.name === ARCHIVO);
  if (!tieneInstalador || !esMasNueva(nueva, VERSION_ACTUAL)) return { actual: VERSION_ACTUAL };
  return { actual: VERSION_ACTUAL, nueva, notas: release.body?.trim() || undefined };
}

let actualizando = false;

/** Baja el instalador de la versión nueva y lo corre en silencio. */
export async function instalarActualizacion(): Promise<string> {
  if (!VERSION_ACTUAL) throw new Error('Las actualizaciones son solo para la app instalada.');
  if (actualizando) throw new Error('La actualización ya está en curso.');
  actualizando = true;
  try {
    const release = await ultimaRelease(true);
    const nueva = release?.tag_name.replace(/^v/i, '');
    const asset = release?.assets.find((a) => a.name === ARCHIVO);
    if (!release || !nueva || !asset || !esMasNueva(nueva, VERSION_ACTUAL)) throw new Error('No hay una versión nueva para instalar.');

    const r = await fetch(asset.browser_download_url, { signal: AbortSignal.timeout(5 * 60_000) });
    if (!r.ok) throw new Error(`No se pudo bajar la versión ${nueva} (GitHub respondió ${r.status}).`);
    const datos = Buffer.from(await r.arrayBuffer());
    // Un instalador de Inno Setup empieza con «MZ» (ejecutable de Windows).
    if (datos.length < 1_000_000 || datos[0] !== 0x4d || datos[1] !== 0x5a) throw new Error('El archivo bajado no es un instalador válido.');
    const destino = join(tmpdir(), `Instalar-Reportes-Monotributo-${nueva}.exe`);
    await writeFile(destino, datos);

    console.log(`Actualizando de ${VERSION_ACTUAL} a ${nueva}…`);
    // Proceso aparte: sigue vivo cuando el instalador apague este servidor.
    spawn(destino, ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/actualizacion=si'], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    }).unref();
    return nueva;
  } catch (e) {
    actualizando = false;
    throw e;
  }
}
