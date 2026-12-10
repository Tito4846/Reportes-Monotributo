import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CARPETA_EJECUCIONES, DATA_DIR, DOMINIOS_ACONT, EMAIL_ESTUDIO, RUTA_CLIENTES } from '../config';
import { dominio, idDeFicha, type CorreosAcont } from '@shared/correos-acont';
import type { Cliente, Proceso, ResultadoCorreosAcont, ResultadoImportacion } from '@shared/models';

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

/**
 * La letra de la categoría del monotributo (A a K), venga como «E» o como
 * «Categoría E» (así la guarda el bot en los resultados). Si no es una, null.
 */
export function letraCategoria(valor: unknown): string | null {
  const m = String(valor ?? '').trim().match(/^(?:categor[ií]a\s+)?([A-K])$/i);
  return m ? m[1].toUpperCase() : null;
}

/** Valida y limpia un cliente. Solo nombre y CUIT son obligatorios. */
export function normalizarCliente(c: Partial<Cliente>): Cliente {
  const nombre = String(c?.nombre ?? '').trim();
  const cuit = soloDigitos(c?.cuit);
  const email = String(c?.email ?? '').trim();
  const url = String(c?.url_ficha ?? '').trim();
  const categoria = letraCategoria(c?.categoria);
  const actividad = String(c?.actividad ?? '').trim().slice(0, 40);

  if (!nombre) throw new Error('Falta el nombre del cliente.');
  if (cuit.length !== 11) throw new Error(`El CUIT de «${nombre}» tiene que tener 11 dígitos.`);
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error(`El mail de «${nombre}» no es válido.`);
  if (url && !esUrlAcont(url)) {
    throw new Error(`La ficha de «${nombre}» tiene que ser una dirección de Acont (${DOMINIOS_ACONT.join(' o ')}).`);
  }

  const limpio: Cliente = { cuit, nombre };
  if (email) limpio.email = email;
  if (url) limpio.url_ficha = url;
  if (categoria) limpio.categoria = categoria;
  if (actividad) limpio.actividad = actividad;
  return limpio;
}

/**
 * Crea un cliente nuevo, o actualiza el que tenga `cuitOriginal`. Si no se
 * manda la ficha y el CUIT no cambió, se conserva la que encontró el bot; la
 * categoría también se conserva mientras no cambie el CUIT.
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
    if (!limpio.categoria && previo.categoria && previo.cuit === limpio.cuit) {
      limpio.categoria = previo.categoria;
    }
    if (!limpio.actividad && previo.actividad && previo.cuit === limpio.cuit) {
      limpio.actividad = previo.actividad;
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

/** La guarda el bot cuando encuentra la ficha de un cliente en Acont. */
export async function guardarUrlFicha(cuit: string, url: string | undefined): Promise<void> {
  const clientes = await leerClientes();
  const c = clientes.find((x) => x.cuit === cuit);
  if (!c) return;
  if (url) c.url_ficha = url;
  else delete c.url_ficha;
  await escribirClientes(clientes);
}

/** La guarda el bot cada vez que lee la categoría (y la actividad) en la ficha de Acont. */
export async function guardarCategoria(cuit: string, valor: string, actividad?: string | null): Promise<void> {
  const letra = letraCategoria(valor);
  const act = String(actividad ?? '').trim().slice(0, 40);
  if (!letra && !act) return;
  const clientes = await leerClientes();
  const c = clientes.find((x) => x.cuit === cuit);
  if (!c || ((!letra || c.categoria === letra) && (!act || c.actividad === act))) return;
  if (letra) c.categoria = letra;
  if (act) c.actividad = act;
  await escribirClientes(clientes);
}

/**
 * A los clientes sin categoría les pone la de su último reporte (las
 * ejecuciones guardan «Categoría X» por cliente). Sirve para los que se
 * procesaron antes de que el bot la guardara en el cliente.
 */
export async function completarCategorias(): Promise<void> {
  if (!existsSync(CARPETA_EJECUCIONES)) return;
  const clientes = await leerClientes();
  if (clientes.every((c) => c.categoria)) return;

  const ultima = new Map<string, string>();
  const archivos = (await readdir(CARPETA_EJECUCIONES)).filter((n) => n.endsWith('.json')).sort().reverse();
  for (const n of archivos) {
    try {
      const p = JSON.parse(await readFile(join(CARPETA_EJECUCIONES, n), 'utf-8')) as Proceso;
      for (const r of p.resultados ?? []) {
        const letra = r.ok ? letraCategoria(r.categoria) : null;
        if (letra && !ultima.has(r.cuit)) ultima.set(r.cuit, letra);
      }
    } catch {
      // Un archivo roto no impide completar con los demás.
    }
  }

  let cambio = false;
  for (const c of clientes) {
    const letra = ultima.get(c.cuit);
    if (!c.categoria && letra) {
      c.categoria = letra;
      cambio = true;
    }
  }
  if (cambio) await escribirClientes(clientes);
}

export async function eliminarCliente(cuit: string): Promise<Cliente[]> {
  const clientes = (await leerClientes()).filter((c) => c.cuit !== cuit);
  await escribirClientes(clientes);
  return clientes;
}

// ---------------------------------------------------------------------------
// Mails de Acont (correos_clientes): por id de ficha
// ---------------------------------------------------------------------------

/** Se guardan todos los que se recibieron, para volver a aplicarlos más adelante. */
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
