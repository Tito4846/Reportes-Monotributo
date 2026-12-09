import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DATA_DIR, DOMINIOS_ACONT, EMAIL_ESTUDIO, RUTA_CLIENTES } from './config';
import { dominio, idDeFicha, type CorreosAcont } from '../app/core/correos-acont';
import type { Cliente, ResultadoCorreosAcont, ResultadoImportacion, ResultadoTraerAcont } from '../app/core/models';

async function asegurarArchivo(): Promise<void> {
  if (!existsSync(RUTA_CLIENTES)) {
    await mkdir(DATA_DIR, { recursive: true });
    await writeFile(RUTA_CLIENTES, JSON.stringify({ clientes: [] }, null, 4), 'utf-8');
  }
}

export async function leerClientes(): Promise<Cliente[]> {
  await asegurarArchivo();
  const data = JSON.parse(await readFile(RUTA_CLIENTES, 'utf-8'));
  return Array.isArray(data?.clientes) ? data.clientes : [];
}

async function escribirClientes(clientes: Cliente[]): Promise<void> {
  await asegurarArchivo();
  await writeFile(RUTA_CLIENTES, JSON.stringify({ clientes }, null, 4), 'utf-8');
}

const soloDigitos = (s: unknown) => String(s ?? '').replace(/\D/g, '');

export function esUrlAcont(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return DOMINIOS_ACONT.some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    return false;
  }
}

/** Valida y limpia un cliente. Solo nombre y CUIT son obligatorios. */
export function normalizarCliente(c: Partial<Cliente>): Cliente {
  const nombre = String(c?.nombre ?? '').trim();
  const cuit = soloDigitos(c?.cuit);
  const email = String(c?.email ?? '').trim();
  const url = String(c?.url_ficha ?? '').trim();

  if (!nombre) throw new Error('Falta el nombre del cliente.');
  if (cuit.length !== 11) throw new Error(`El CUIT de «${nombre}» tiene que tener 11 dígitos.`);
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error(`El mail de «${nombre}» no es válido.`);
  if (url && !esUrlAcont(url)) {
    throw new Error(`La ficha de «${nombre}» tiene que ser una dirección de Acont (${DOMINIOS_ACONT.join(' o ')}).`);
  }

  const limpio: Cliente = { cuit, nombre };
  if (email) limpio.email = email;
  if (url) limpio.url_ficha = url;
  return limpio;
}

/**
 * Crea un cliente nuevo, o actualiza el que tenga `cuitOriginal`. Si no se
 * manda la ficha y el CUIT no cambió, se conserva la que encontró el bot.
 */
export async function guardarCliente(datos: Partial<Cliente>, cuitOriginal?: string): Promise<Cliente[]> {
  const limpio = normalizarCliente(datos);
  const clientes = await leerClientes();
  const idx = cuitOriginal ? clientes.findIndex((x) => x.cuit === cuitOriginal) : -1;

  const duplicado = clientes.findIndex((x) => x.cuit === limpio.cuit);
  if (duplicado !== -1 && duplicado !== idx) {
    throw new Error(`Ya existe un cliente con CUIT ${limpio.cuit}.`);
  }

  if (idx === -1) {
    clientes.push(limpio);
  } else {
    const previo = clientes[idx];
    if (!limpio.url_ficha && previo.url_ficha && previo.cuit === limpio.cuit && !('url_ficha' in datos)) {
      limpio.url_ficha = previo.url_ficha;
    }
    clientes[idx] = limpio;
  }

  await escribirClientes(clientes);
  return clientes;
}

/** Alta o actualización en lote (por CUIT), desde «Cargar desde JSON». */
export async function importarClientes(lista: Partial<Cliente>[]): Promise<ResultadoImportacion> {
  if (!Array.isArray(lista) || !lista.length) throw new Error('No hay clientes para cargar.');
  const nuevos = lista.map(normalizarCliente);
  const clientes = await leerClientes();
  const agregados: string[] = [];
  const actualizados: string[] = [];

  for (const n of nuevos) {
    const idx = clientes.findIndex((x) => x.cuit === n.cuit);
    if (idx === -1) {
      clientes.push(n);
      agregados.push(n.nombre);
    } else {
      clientes[idx] = { ...clientes[idx], ...n };
      actualizados.push(n.nombre);
    }
  }
  await escribirClientes(clientes);
  return { agregados, actualizados, lista: clientes };
}

/**
 * Los clientes que el bot trajo del listado de Acont: los nuevos se agregan;
 * a los que ya estaban solo se les guarda la ficha (nombre y mail quedan como
 * los cargó el estudio).
 */
export async function sumarClientesDeAcont(lista: Partial<Cliente>[]): Promise<ResultadoTraerAcont> {
  const clientes = await leerClientes();
  const agregados: string[] = [];
  const conFicha: string[] = [];
  for (const crudo of lista) {
    let n: Cliente;
    try {
      n = normalizarCliente(crudo);
    } catch {
      continue;
    }
    const existente = clientes.find((x) => x.cuit === n.cuit);
    if (!existente) {
      clientes.push(n);
      agregados.push(n.nombre);
    } else if (n.url_ficha && existente.url_ficha !== n.url_ficha) {
      existente.url_ficha = n.url_ficha;
      conFicha.push(existente.nombre);
    }
  }
  clientes.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  await escribirClientes(clientes);
  return { encontrados: lista.length, agregados, conFicha, conMail: [], lista: clientes };
}

/** La guarda el bot cuando encuentra la ficha de un cliente en Acont. */
export async function guardarUrlFicha(cuit: string, url: string | undefined): Promise<void> {
  const clientes = await leerClientes();
  const c = clientes.find((x) => x.cuit === cuit);
  if (!c) return;
  if (url) c.url_ficha = url;
  else delete c.url_ficha;
  await escribirClientes(clientes);
}

export async function eliminarCliente(cuit: string): Promise<Cliente[]> {
  const clientes = (await leerClientes()).filter((c) => c.cuit !== cuit);
  await escribirClientes(clientes);
  return clientes;
}

// ---------------------------------------------------------------------------
// Mails de Acont (correos_clientes): por id de ficha
// ---------------------------------------------------------------------------

/** Se guardan todos los que se recibieron: los de clientes que todavía no
 * están en la lista se aplican cuando se traen de Acont. */
const RUTA_CORREOS = join(DATA_DIR, 'correos_acont.json');

async function leerCorreosGuardados(): Promise<CorreosAcont> {
  try {
    return existsSync(RUTA_CORREOS) ? (JSON.parse(await readFile(RUTA_CORREOS, 'utf-8')) as CorreosAcont) : {};
  } catch {
    return {};
  }
}

/**
 * Completa el mail de los clientes cuya ficha figura en los correos de Acont.
 * Nunca pisa un mail ya cargado, y no usa los del propio estudio (el que
 * figura cuando el cliente no tiene mail propio en Acont): con esos el reporte
 * se sigue armando para el estudio.
 */
export async function aplicarCorreosAcont(nuevos: CorreosAcont = {}): Promise<ResultadoCorreosAcont> {
  const todos = { ...(await leerCorreosGuardados()), ...nuevos };
  if (Object.keys(nuevos).length) {
    await mkdir(DATA_DIR, { recursive: true });
    await writeFile(RUTA_CORREOS, JSON.stringify(todos, null, 2), 'utf-8');
  }
  const delEstudio = dominio(EMAIL_ESTUDIO);
  const clientes = await leerClientes();
  const asignados: string[] = [];
  let soloEstudio = 0;
  const conFicha = new Set<string>();
  for (const c of clientes) {
    const id = idDeFicha(c.url_ficha);
    if (!id) continue;
    conFicha.add(id);
    const mail = todos[id];
    if (!mail) continue;
    if (dominio(mail) === delEstudio) {
      soloEstudio++;
      continue;
    }
    if (c.email) continue;
    c.email = mail;
    asignados.push(c.nombre);
  }
  if (asignados.length) await escribirClientes(clientes);
  return {
    recibidos: Object.keys(nuevos).length,
    asignados,
    soloEstudio,
    sinCliente: Object.keys(nuevos).filter((id) => !conFicha.has(id)).length,
    lista: clientes,
  };
}
