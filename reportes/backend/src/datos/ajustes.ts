import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR } from '../config';

/** Ajustes que se cargan desde la app (Nuevo reporte) y quedan guardados en data/ajustes.json. */
const RUTA = join(DATA_DIR, 'ajustes.json');
const MAIL_VALIDO = /^[^@\s,]+@[^@\s,]+\.[^@\s,]+$/;

function leer(): { gmail?: string } {
  try {
    return existsSync(RUTA) ? JSON.parse(readFileSync(RUTA, 'utf-8')) : {};
  } catch {
    return {};
  }
}

/** El Gmail del usuario: remitente del mail y cuenta donde se crean los borradores. */
export function gmailUsuario(): string {
  return leer().gmail || '';
}

export function guardarGmail(mail: string): void {
  const m = mail.trim().toLowerCase();
  if (!MAIL_VALIDO.test(m)) throw new Error('El Gmail no es un mail válido.');
  writeFileSync(RUTA, JSON.stringify({ ...leer(), gmail: m }, null, 2), 'utf-8');
}
