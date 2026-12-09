import { spawn } from 'node:child_process';

/**
 * «Subir a Gmail»: pega solo (Ctrl+V) el mail copiado en el Gmail recién abierto.
 * Igual que en control-fct (backend/app/core/pegado.py).
 *
 * El compose web de Gmail no acepta HTML en la URL, así que la página copia el
 * mail (con las imágenes) al portapapeles y abre Gmail. Desde el navegador no
 * se puede escribir en otra pestaña; el servidor, que corre en la misma PC, sí
 * puede apretar Ctrl+V a nivel de Windows:
 *
 * 1. espera a que la ventana de adelante sea Gmail (el título de la pestaña lo dice),
 * 2. espera a que el título se quede quieto (Gmail terminó de cargar el compose),
 * 3. si Gmail sigue adelante, aprieta Ctrl+V.
 *
 * Si en el medio la persona cambia de ventana, no se pega nada (nunca en otra app).
 */
const SCRIPT = String.raw`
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
$inicio = Get-Date; $visto = $null; $ultimo = ''; $cambio = Get-Date
while (((Get-Date) - $inicio).TotalSeconds -lt 30) {
  $t = Get-TituloAdelante; $ahora = Get-Date
  if ($t -ne $ultimo) { $ultimo = $t; $cambio = $ahora }
  if ($t -match 'gmail') {
    if (-not $visto) { $visto = $ahora }
    if ((($ahora - $visto).TotalSeconds -ge 3) -and (($ahora - $cambio).TotalSeconds -ge 2)) {
      [VentanaRm]::keybd_event(0x11, 0, 0, [UIntPtr]::Zero)
      [VentanaRm]::keybd_event(0x56, 0, 0, [UIntPtr]::Zero)
      [VentanaRm]::keybd_event(0x56, 0, 2, [UIntPtr]::Zero)
      [VentanaRm]::keybd_event(0x11, 0, 2, [UIntPtr]::Zero)
      exit 0
    }
  } else { $visto = $null }
  Start-Sleep -Milliseconds 250
}
exit 1
`;

let ocupado = false;

/** El pegado automático solo existe con el servidor en Windows (en esta PC). */
export function pegadoDisponible(): boolean {
  return process.platform === 'win32';
}

/** Lanza la espera en segundo plano (una a la vez). False si no se puede en esta PC. */
export function pegarEnGmail(): boolean {
  if (!pegadoDisponible()) return false;
  if (ocupado) return true;
  ocupado = true;
  const codificado = Buffer.from(SCRIPT, 'utf16le').toString('base64');
  const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', codificado], {
    windowsHide: true,
    stdio: 'ignore',
  });
  const liberar = () => {
    ocupado = false;
  };
  ps.on('exit', liberar);
  ps.on('error', liberar);
  return true;
}
