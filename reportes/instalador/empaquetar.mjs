// Arma el instalador de Windows: `npm run instalador` (desde reportes/).
//  1. Compila el frontend (Angular) y el backend (esbuild → un solo servidor.mjs).
//  2. Junta en instalador/app: Node portátil, playwright-core, la app web,
//     el lanzador y el ícono.
//  3. Corre Inno Setup (ISCC) → instalador/salida/Instalar-Reportes-Monotributo-<versión>.exe
import { execFileSync, execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';

const INSTALADOR = import.meta.dirname;
const RAIZ = resolve(INSTALADOR, '..');
const APP = join(INSTALADOR, 'app');

// Cada instalador es una versión nueva: sube el último número (1.0.4 → 1.0.5).
// Para saltar a otra (1.1.0, 2.0.0) se edita instalador/version.json: ese número se usa tal cual.
const RUTA_VERSION = join(INSTALADOR, 'version.json');
const datosVersion = JSON.parse(readFileSync(RUTA_VERSION, 'utf-8'));
let version = datosVersion.version;
if (datosVersion.generada === version) {
  const [a, b, c] = version.split('.').map(Number);
  version = `${a}.${b}.${c + 1}`;
}
writeFileSync(RUTA_VERSION, JSON.stringify({ version, generada: version }, null, 2) + '\n');
writeFileSync(
  join(RAIZ, 'frontend', 'src', 'app', 'version.ts'),
  `// Lo escribe \`npm run instalador\` (instalador/empaquetar.mjs) en cada versión: no editar a mano.\nexport const VERSION = '${version}';\n`,
);
console.log(`Versión ${version}`);

const paso = (t) => console.log(`\n▶ ${t}`);

paso('Compilando el frontend');
execSync('npm run build', { cwd: RAIZ, stdio: 'inherit' });

paso('Preparando instalador/app');
rmSync(APP, { recursive: true, force: true });
mkdirSync(APP, { recursive: true });

paso('Compilando el backend (esbuild)');
await build({
  entryPoints: [join(RAIZ, 'backend', 'src', 'main.ts')],
  outfile: join(APP, 'servidor.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  tsconfig: join(RAIZ, 'backend', 'tsconfig.json'),
  // playwright-core lee sus propios archivos en tiempo de ejecución: va aparte.
  external: ['playwright-core'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'warning',
});

paso('Copiando la app web, Node y playwright-core');
cpSync(join(RAIZ, 'frontend', 'dist', 'browser'), join(APP, 'web'), { recursive: true });
mkdirSync(join(APP, 'node'));
cpSync(process.execPath, join(APP, 'node', 'node.exe'));
cpSync(join(RAIZ, 'node_modules', 'playwright-core'), join(APP, 'node_modules', 'playwright-core'), {
  recursive: true,
  filter: (r) => !/[\\/](types|README\.md)$/.test(r),
});
writeFileSync(join(APP, 'package.json'), JSON.stringify({ name: 'reportes-monotributo', version, type: 'module', private: true }, null, 2));
cpSync(join(INSTALADOR, 'lanzador.mjs'), join(APP, 'lanzador.mjs'));
cpSync(join(INSTALADOR, 'recursos', 'icono.ico'), join(APP, 'icono.ico'));

paso('Generando el instalador (Inno Setup)');
const iscc = ['Inno Setup 7', 'Inno Setup 6']
  .flatMap((d) => [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].map((b) => b && join(b, d, 'ISCC.exe')))
  .find((r) => r && existsSync(r));
if (!iscc) throw new Error('No encontré ISCC.exe de Inno Setup.');
execFileSync(iscc, ['/Q', `/DVersion=${version}`, join(INSTALADOR, 'reportes-monotributo.iss')], { stdio: 'inherit' });

// Copia con nombre fijo: es la que se sube a GitHub Releases para instalar por cmd (instalar.cmd).
const conVersion = join(INSTALADOR, 'salida', `Instalar-Reportes-Monotributo-${version}.exe`);
cpSync(conVersion, join(INSTALADOR, 'salida', 'Instalar-Reportes-Monotributo.exe'));

console.log(`\n✔ Listo: ${conVersion}`);
