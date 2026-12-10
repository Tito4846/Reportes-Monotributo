import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gmailUsuario } from './ajustes';
import { ARCHIVO_DATOS_MAIL, ARCHIVOS_REPORTE, CARPETA_EJECUCIONES, CARPETA_SALIDA_DEFAULT, EMAIL_ESTUDIO } from '../config';
import type { ArchivoReporte, MailParaGmail, Proceso, ResumenEjecucion } from '@shared/models';
import { armarEml, type ImagenInline } from '../mail/correo';

/**
 * Historial de ejecuciones: cada una queda en data/ejecuciones/<id>.json (sin
 * la contraseña, que nunca se guarda) y sus archivos en data/salida/<id>/.
 */

/** Lo que el bot guarda en mail.json para volver a armar el mail sin Acont. */
export interface DatosMail {
  de: string;
  para: string;
  cc: string;
  asunto: string;
  /** HTML con las imágenes como `cid:`. */
  html: string;
  /** cid → nombre del archivo de la imagen en la carpeta del cliente. */
  imagenes: Record<string, string>;
}

const ID_VALIDO = /^[\w-]+$/;

function rutaJson(id: string): string {
  if (!ID_VALIDO.test(id)) throw new Error('Esa ejecución no existe.');
  return join(CARPETA_EJECUCIONES, `${id}.json`);
}

export async function guardarEjecucion(p: Proceso): Promise<void> {
  if (!p.id) return;
  await mkdir(CARPETA_EJECUCIONES, { recursive: true });
  await writeFile(rutaJson(p.id), JSON.stringify(p, null, 2), 'utf-8');
}

export async function leerEjecucion(id: string): Promise<Proceso | null> {
  const ruta = rutaJson(id);
  if (!existsSync(ruta)) return null;
  return JSON.parse(await readFile(ruta, 'utf-8')) as Proceso;
}

export function resumir(p: Proceso): ResumenEjecucion {
  return {
    id: p.id!,
    estado: p.estado,
    inicio: p.inicio,
    fin: p.fin,
    total: p.total,
    listos: p.resultados.filter((r) => r.ok).length,
    conError: p.resultados.filter((r) => !r.ok).length,
    clientes: p.resultados.map((r) => ({ cuit: r.cuit, nombre: r.nombre, ok: r.ok })),
  };
}

/**
 * Todas, de la más nueva a la más vieja. `actual` es la que está en memoria:
 * si quedó «corriendo» en disco pero no es la actual (se cortó el servidor),
 * se muestra como interrumpida.
 */
export async function listarEjecuciones(actual: Proceso): Promise<ResumenEjecucion[]> {
  if (!existsSync(CARPETA_EJECUCIONES)) return [];
  const nombres = (await readdir(CARPETA_EJECUCIONES)).filter((n) => n.endsWith('.json'));
  // En paralelo y con caché por fecha de modificación: solo se relee lo que cambió.
  const lista = await Promise.all(
    nombres.map(async (n) => {
      try {
        const ruta = join(CARPETA_EJECUCIONES, n);
        const { mtimeMs } = await stat(ruta);
        let p = cacheProcesos.get(ruta);
        if (!p || p.mtime !== mtimeMs) {
          p = { mtime: mtimeMs, proceso: JSON.parse(await readFile(ruta, 'utf-8')) as Proceso };
          cacheProcesos.set(ruta, p);
        }
        const proc = p.proceso;
        if (!proc.id) return null;
        return resumir(proc.id === actual.id ? actual : corregirInterrumpida(proc));
      } catch {
        // Un archivo roto no tira abajo el historial.
        return null;
      }
    }),
  );
  return lista.filter((x): x is ResumenEjecucion => !!x).sort((a, b) => b.id.localeCompare(a.id));
}

const cacheProcesos = new Map<string, { mtime: number; proceso: Proceso }>();
const cacheMails = new Map<string, { mtime: number; mail: MailParaGmail }>();

/** Una que quedó «corriendo» en disco y ya no corre: el servidor se cerró en el medio. */
export function corregirInterrumpida(p: Proceso): Proceso {
  if (p.estado !== 'corriendo') return p;
  return { ...p, estado: 'error', actual: null, log: [...p.log, 'La ejecución se cortó (se cerró la app en el medio).'] };
}

export async function eliminarEjecucion(id: string): Promise<void> {
  await rm(rutaJson(id), { force: true });
  await rm(join(CARPETA_SALIDA_DEFAULT, id), { recursive: true, force: true });
}

/** Ruta de una captura o del .eml de un cliente de esa ejecución. */
export function rutaArchivo(p: Proceso, cuit: string, archivo: string): string | null {
  if (!(archivo in ARCHIVOS_REPORTE)) return null;
  const r = p.resultados.find((x) => x.cuit === cuit);
  if (!r?.carpeta || !r.archivos?.includes(archivo as ArchivoReporte)) return null;
  return join(r.carpeta, ARCHIVOS_REPORTE[archivo as ArchivoReporte]);
}

/**
 * El mail de un cliente listo para Gmail: el HTML con las imágenes adentro
 * (data:) para que viajen al copiar y pegar, y el texto plano de respaldo.
 */
export async function mailParaGmail(p: Proceso, cuit: string): Promise<MailParaGmail | null> {
  const r = p.resultados.find((x) => x.cuit === cuit);
  if (!r?.ok || !r.carpeta) return null;
  const ruta = join(r.carpeta, ARCHIVO_DATOS_MAIL);
  if (!existsSync(ruta)) return null;
  const { mtimeMs } = await stat(ruta);
  const previo = cacheMails.get(ruta);
  if (previo && previo.mtime === mtimeMs) return previo.mail;
  const mail = await armarMailParaGmail(r.carpeta, ruta);
  cacheMails.set(ruta, { mtime: mtimeMs, mail });
  return mail;
}

/**
 * El .eml del cliente para subirlo como borrador con la API de Gmail, con la
 * firma de la casilla al final (los borradores de la API no la llevan solos).
 */
export async function emlParaBorrador(
  p: Proceso,
  cuit: string,
  firma: string,
  remitente = '',
  /** cc: dirección que va siempre en copia; para: reemplaza al cliente (modo prueba). */
  extra: { cc?: string; para?: string } = {},
): Promise<string | null> {
  const r = p.resultados.find((x) => x.cuit === cuit);
  if (!r?.ok || !r.carpeta) return null;
  const ruta = join(r.carpeta, ARCHIVO_DATOS_MAIL);
  if (!existsSync(ruta)) return null;
  const datos = JSON.parse(await readFile(ruta, 'utf-8')) as DatosMail;

  const conFirma = firma
    ? datos.html.replace(/<\/body>/i, `<br><div class="gmail_signature" data-smartmail="gmail_signature">${firma}</div></body>`)
    : datos.html;
  const imagenes: ImagenInline[] = [];
  for (const [cid, archivo] of Object.entries(datos.imagenes)) {
    const img = join(r.carpeta, archivo);
    if (existsSync(img)) imagenes.push({ ruta: img, cid, contenido: await readFile(img) });
  }
  const para = extra.para || datos.para;
  // Cc: la de siempre del estudio (salvo que ya sea el destinatario), sin repetir direcciones.
  const direccion = (c: string) => (/<([^>]+)>/.exec(c)?.[1] ?? c).trim().toLowerCase();
  const vistas = new Set([direccion(para)]);
  const cc = [extra.cc, ...(datos.cc ?? '').split(',')]
    .map((c) => (c ?? '').trim())
    .filter((c) => c && !vistas.has(direccion(c)) && vistas.add(direccion(c)))
    .join(', ');
  return armarEml({ de: remitente, para, cc, asunto: datos.asunto, html: conFirma, imagenes });
}

async function armarMailParaGmail(carpeta: string, ruta: string): Promise<MailParaGmail> {
  const r = { carpeta };
  const datos = JSON.parse(await readFile(ruta, 'utf-8')) as DatosMail;

  let html = datos.html;
  const imagenes = await Promise.all(
    Object.entries(datos.imagenes).map(async ([cid, archivo]) => {
      const img = join(r.carpeta, archivo);
      return existsSync(img) ? ([cid, (await readFile(img)).toString('base64')] as const) : null;
    }),
  );
  for (const par of imagenes) {
    if (par) html = html.split(`cid:${par[0]}`).join(`data:image/png;base64,${par[1]}`);
  }
  // Solo el contenido del <body>: así se pega en Gmail sin <html> de más.
  const cuerpo = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
  const estilo = /<body[^>]*style="([^"]*)"/i.exec(html)?.[1] ?? '';

  return {
    // La casilla elegida ahora en la app (así se pueden subir reportes viejos a otra cuenta).
    cuenta: gmailUsuario() || datos.de,
    para: datos.para,
    cc: datos.cc,
    asunto: datos.asunto,
    html: `<div style="${estilo}">${cuerpo.trim()}</div>`,
    texto: htmlATexto(cuerpo),
  };
}

function htmlATexto(html: string): string {
  return html
    .replace(/<img[^>]*>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
