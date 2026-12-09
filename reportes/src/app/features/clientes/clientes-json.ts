import { limpiarCuit } from '../../core/cuit';
import type { Cliente } from '../../core/models';

/**
 * Lee clientes pegados como JSON. Acepta el formato de clientes.json
 * (`{"clientes": [...]}`), una lista (`[...]`) o un solo cliente (`{...}`).
 * Solo se toman nombre, CUIT y mail; la URL de la ficha se ignora porque la
 * busca el bot.
 */
export function leerClientesJson(texto: string): Cliente[] {
  let datos: unknown;
  try {
    datos = JSON.parse(texto);
  } catch {
    throw new Error('No es un JSON válido: revisá comillas, comas y llaves.');
  }

  const lista: unknown[] = Array.isArray(datos)
    ? datos
    : Array.isArray((datos as { clientes?: unknown[] })?.clientes)
      ? (datos as { clientes: unknown[] }).clientes
      : datos && typeof datos === 'object'
        ? [datos]
        : [];

  if (!lista.length) throw new Error('No se encontró ningún cliente.');

  return lista.map((item, i) => {
    const o = (item ?? {}) as Record<string, unknown>;
    const nombre = String(o['nombre'] ?? '').trim();
    const cuit = limpiarCuit(String(o['cuit'] ?? ''));
    const email = String(o['email'] ?? '').trim();
    if (!nombre) throw new Error(`Al cliente ${i + 1} le falta el «nombre».`);
    if (cuit.length !== 11) throw new Error(`El CUIT de «${nombre}» tiene que tener 11 dígitos.`);
    return email ? { nombre, cuit, email } : { nombre, cuit };
  });
}
