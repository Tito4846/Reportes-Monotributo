// Publica una versión en GitHub Releases: `npm run publicar` (desde reportes/).
// Las apps instaladas la ven y ofrecen «Actualizar a vX».
//
//   npm run publicar                       → si la última versión armada no está
//                                            publicada, sube esa; si ya lo está,
//                                            arma una nueva (npm run instalador) y la sube.
//   npm run publicar -- "Qué cambió"       → lo mismo, con esas notas en la release.
//   npm run publicar -- --nueva "..."      → siempre arma una versión nueva antes.
//
// Hace falta GitHub CLI (gh) con sesión iniciada: `gh auth login`, una sola vez.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const INSTALADOR = import.meta.dirname;
const REPO = process.env.ACTUALIZACIONES_REPO || 'Tito4846/Reportes-Monotributo';
const ARCHIVO = 'Instalar-Reportes-Monotributo.exe';

const args = process.argv.slice(2);
const forzarNueva = args.includes('--nueva');
const notas = args.filter((a) => a !== '--nueva').join(' ').trim();

function salir(msg) {
  console.error(`\n✖ ${msg}`);
  process.exit(1);
}

/** gh en el PATH o donde lo deja winget / el instalador oficial. */
function rutaGh() {
  const enPath = spawnSync('where', ['gh'], { encoding: 'utf-8' });
  if (enPath.status === 0) return enPath.stdout.split(/\r?\n/)[0].trim();
  const candidatos = [
    join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Packages', 'GitHub.cli_Microsoft.Winget.Source_8wekyb3d8bbwe', 'bin', 'gh.exe'),
    join(process.env.ProgramFiles || '', 'GitHub CLI', 'gh.exe'),
    join(process.env.LOCALAPPDATA || '', 'Programs', 'GitHub CLI', 'gh.exe'),
  ];
  return candidatos.find((r) => existsSync(r)) ?? null;
}

const gh = rutaGh();
if (!gh) salir('Falta GitHub CLI. Instalalo con:  winget install --id GitHub.cli');
const correrGh = (...a) => spawnSync(gh, a, { encoding: 'utf-8' });

if (correrGh('auth', 'status').status !== 0) {
  salir(`No hay sesión de GitHub. Corré esto una vez y seguí los pasos:\n  "${gh}" auth login`);
}

const leerVersion = () => JSON.parse(readFileSync(join(INSTALADOR, 'version.json'), 'utf-8')).version;
const publicada = (v) => correrGh('release', 'view', `v${v}`, '--repo', REPO).status === 0;
const armada = (v) => existsSync(join(INSTALADOR, 'salida', `Instalar-Reportes-Monotributo-${v}.exe`));

let version = leerVersion();
if (forzarNueva || publicada(version) || !armada(version)) {
  console.log('▶ Armando una versión nueva (npm run instalador)…');
  execFileSync(process.execPath, [join(INSTALADOR, 'empaquetar.mjs')], { stdio: 'inherit' });
  version = leerVersion();
  if (publicada(version)) salir(`La v${version} ya está publicada en GitHub.`);
}

// Se sube con nombre fijo: es el que buscan la app y el comando de instalación.
const conVersion = join(INSTALADOR, 'salida', `Instalar-Reportes-Monotributo-${version}.exe`);
const fijo = join(INSTALADOR, 'salida', ARCHIVO);
copyFileSync(conVersion, fijo);

console.log(`\n▶ Publicando v${version} en ${REPO}…`);
const r = spawnSync(
  gh,
  ['release', 'create', `v${version}`, fijo, '--repo', REPO, '--title', `v${version}`, '--notes', notas || `Versión ${version}`, '--latest'],
  { stdio: 'inherit' },
);
if (r.status !== 0) salir('GitHub no aceptó la publicación (mirá el mensaje de arriba).');

console.log(`\n✔ Publicada la v${version}. Las apps instaladas van a mostrar «Actualizar a v${version}».`);
