import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MailParaGmail } from '@shared/models';
import { rutaChrome } from '../sistema';

/**
 * «Subir a Gmail» con TU Chrome (el de siempre, con tus cuentas abiertas):
 *
 * 1. copia el mail (HTML con las imágenes) al portapapeles de Windows,
 * 2. abre el borrador en una ventana nueva de tu Chrome, con la casilla elegida
 *    (`authuser`), el destinatario, la copia y el asunto,
 * 3. cuando Gmail terminó de cargar y está adelante, aprieta Ctrl+V: el cursor
 *    está al principio del cuerpo, así que el mail queda arriba de la firma,
 * 4. espera a que Gmail lo guarde y cierra esa ventana (Ctrl+W).
 *
 * No hay que iniciar sesión en ningún programa: se usa la sesión de tu Chrome.
 * Para cambiar de casilla alcanza con elegir otra en la app (tiene que estar
 * abierta en tu Chrome). Si en el medio cambiás de ventana, no se pega nada.
 */

const SCRIPT = String.raw`
param([string]$Html, [string]$Texto, [string]$Chrome, [string]$Url)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class VentanaRm {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
}
"@
function Get-TituloAdelante {
  $sb = New-Object System.Text.StringBuilder 512
  [void][VentanaRm]::GetWindowText([VentanaRm]::GetForegroundWindow(), $sb, 512)
  $sb.ToString()
}
function Send-Atajo([byte]$tecla) {
  [VentanaRm]::keybd_event(0x11, 0, 0, [UIntPtr]::Zero)
  [VentanaRm]::keybd_event($tecla, 0, 0, [UIntPtr]::Zero)
  [VentanaRm]::keybd_event($tecla, 0, 2, [UIntPtr]::Zero)
  [VentanaRm]::keybd_event(0x11, 0, 2, [UIntPtr]::Zero)
}

# 1) Portapapeles: «HTML Format» tal cual (bytes UTF-8 con su encabezado) y el texto plano.
$datos = New-Object System.Windows.Forms.DataObject
$datos.SetData('HTML Format', (New-Object System.IO.MemoryStream(,[System.IO.File]::ReadAllBytes($Html))))
$datos.SetData([System.Windows.Forms.DataFormats]::UnicodeText, [System.IO.File]::ReadAllText($Texto, [System.Text.Encoding]::UTF8))
[System.Windows.Forms.Clipboard]::SetDataObject($datos, $true)

# 2) El borrador en una ventana nueva de tu Chrome.
Start-Process -FilePath $Chrome -ArgumentList @('--new-window', $Url)

# 3) Espera a Gmail adelante y quieto (terminó de cargar) y pega.
$inicio = Get-Date; $visto = $null; $ultimo = ''; $cambio = Get-Date
while (((Get-Date) - $inicio).TotalSeconds -lt 45) {
  $t = Get-TituloAdelante; $ahora = Get-Date
  if ($t -ne $ultimo) { $ultimo = $t; $cambio = $ahora }
  if ($t -match 'gmail') {
    if (-not $visto) { $visto = $ahora }
    if ((($ahora - $visto).TotalSeconds -ge 3) -and (($ahora - $cambio).TotalSeconds -ge 2)) {
      Send-Atajo 0x56
      # 4) Gmail guarda solo a los pocos segundos; después se cierra la ventana.
      Start-Sleep -Seconds 7
      if ((Get-TituloAdelante) -match 'gmail') { Send-Atajo 0x57; exit 0 }
      exit 3
    }
  } else { $visto = $null }
  Start-Sleep -Milliseconds 250
}
exit 2
`;

/** CF_HTML: el formato de HTML del portapapeles de Windows (encabezado con posiciones en bytes). */
export function formatoHtmlPortapapeles(fragmento: string): Buffer {
  const antes = '<html><body><!--StartFragment-->';
  const despues = '<!--EndFragment--></body></html>';
  const plantilla = (a: number, b: number, c: number, d: number) =>
    `Version:0.9\r\nStartHTML:${String(a).padStart(10, '0')}\r\nEndHTML:${String(b).padStart(10, '0')}\r\n` +
    `StartFragment:${String(c).padStart(10, '0')}\r\nEndFragment:${String(d).padStart(10, '0')}\r\n`;
  const largoEnc = Buffer.byteLength(plantilla(0, 0, 0, 0));
  const bAntes = Buffer.byteLength(antes);
  const bFrag = Buffer.byteLength(fragmento);
  const inicioHtml = largoEnc;
  const inicioFrag = inicioHtml + bAntes;
  const finFrag = inicioFrag + bFrag;
  const finHtml = finFrag + Buffer.byteLength(despues);
  return Buffer.from(plantilla(inicioHtml, finHtml, inicioFrag, finFrag) + antes + fragmento + despues, 'utf-8');
}

function urlCompose(m: MailParaGmail): string {
  const q = new URLSearchParams({ view: 'cm', fs: '1', su: m.asunto });
  if (m.cuenta && m.cuenta.includes('@')) q.set('authuser', m.cuenta);
  if (m.para) q.set('to', m.para);
  if (m.cc) q.set('cc', m.cc);
  return `https://mail.google.com/mail/?${q.toString().replace(/\+/g, '%20')}`;
}

let enUso: Promise<unknown> = Promise.resolve();

export function borradorDisponible(): boolean {
  return process.platform === 'win32';
}

/** Arma el borrador en tu Chrome; de a uno (usan el portapapeles y el teclado). */
export function crearBorradorEnTuChrome(m: MailParaGmail): Promise<void> {
  const tarea = enUso.catch(() => undefined).then(() => borrador(m));
  enUso = tarea;
  return tarea;
}

async function borrador(m: MailParaGmail): Promise<void> {
  if (!borradorDisponible()) throw new Error('Subir a Gmail solo funciona con la app en Windows.');
  if (!m.para) throw new Error('El mail no tiene destinatario: no se puede armar el borrador.');
  const chrome = rutaChrome();
  if (!chrome) throw new Error('No encontré Google Chrome instalado.');

  const carpeta = await mkdtemp(join(tmpdir(), 'rm-gmail-'));
  try {
    const rutaHtml = join(carpeta, 'mail.html');
    const rutaTexto = join(carpeta, 'mail.txt');
    const rutaScript = join(carpeta, 'pegar.ps1');
    await writeFile(rutaHtml, formatoHtmlPortapapeles(m.html));
    await writeFile(rutaTexto, m.texto || '', 'utf-8');
    // Con BOM: PowerShell 5 lee así el script en UTF-8.
    await writeFile(rutaScript, '﻿' + SCRIPT, 'utf-8');

    const codigo = await new Promise<number>((resolver, rechazar) => {
      const ps = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', rutaScript, '-Html', rutaHtml, '-Texto', rutaTexto, '-Chrome', chrome, '-Url', urlCompose(m)],
        { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] },
      );
      let error = '';
      ps.stderr.on('data', (d) => (error += String(d)));
      ps.on('error', rechazar);
      ps.on('exit', (c) => (c === 1 && error ? rechazar(new Error(`No se pudo copiar el mail: ${error.split('\n')[0]}`)) : resolver(c ?? 1)));
    });

    if (codigo === 2) {
      throw new Error(
        `Gmail no se abrió${m.cuenta ? ` con ${m.cuenta}` : ''}. Revisá que esa casilla esté abierta en tu Chrome (si no, entrá en esa ventana) y volvé a tocar «Subir a Gmail».`,
      );
    }
    if (codigo === 3) throw new Error('Cambiaste de ventana mientras se guardaba: revisá el borrador en Gmail y cerrá esa ventana a mano.');
    if (codigo !== 0) throw new Error('No se pudo armar el borrador en Gmail.');
  } finally {
    await rm(carpeta, { recursive: true, force: true }).catch(() => undefined);
  }
}
