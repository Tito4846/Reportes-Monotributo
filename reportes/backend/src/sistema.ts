import { existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * ¿Está instalado Google Chrome? El bot lo abre con Playwright
 * (`channel: 'chrome'`), igual que el script Python original.
 */
export function chromeInstalado(): boolean {
  return rutaChrome() !== null;
}

/** Ruta de chrome.exe (o del Chrome de Mac/Linux), o null si no está instalado. */
export function rutaChrome(): string | null {
  const candidatos: string[] = [];
  if (process.platform === 'win32') {
    for (const base of [
      process.env['PROGRAMFILES'],
      process.env['PROGRAMFILES(X86)'],
      process.env['LOCALAPPDATA'],
    ]) {
      if (base) candidatos.push(join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    }
  } else if (process.platform === 'darwin') {
    candidatos.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  } else {
    candidatos.push('/opt/google/chrome/chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable');
  }
  return candidatos.find((r) => existsSync(r)) ?? null;
}
