import { existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * ¿Está instalado Google Chrome? El bot lo abre con Playwright
 * (`channel: 'chrome'`), igual que el script Python original.
 */
export function chromeInstalado(): boolean {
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
  return candidatos.some((r) => existsSync(r));
}
