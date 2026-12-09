import type { BrowserContext } from 'playwright-core';
import { montoANumero, type DatosDeuda, type DatosGrafico, type DatosSituacion } from './ficha-texto';

/**
 * Nuestros propios paneles del reporte: la misma información que muestran las
 * pantallas de Acont (Situación, Composición de la deuda y Gráfico de
 * facturación), dibujada con el estilo de la app y sin los botones de Acont.
 * Se renderizan en una pestaña de Chrome y se guardan como PNG para el mail.
 */

export interface Encabezado {
  nombre: string;
  cuit: string;
  fecha: Date;
}

const ESTILO = `
  * { box-sizing: border-box; }
  body { margin: 0; padding: 20px; background: #f4f5f7; font-family: "Segoe UI", Arial, Helvetica, sans-serif; color: #2b2f38; -webkit-font-smoothing: antialiased; }
  .panel { width: 1180px; background: #fff; border: 1px solid #e3e5ea; border-radius: 14px; padding: 18px 20px 20px; }
  .panel.angosto { width: 820px; }
  .cab { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; margin-bottom: 14px; }
  .cab h1 { margin: 0; font-size: 18px; font-weight: 700; color: #1f2329; display: inline; }
  .cab .sub { color: #5d6370; font-size: 13px; margin-left: 6px; }
  .cab .cliente { text-align: right; font-size: 12.5px; color: #7a808c; line-height: 1.4; }
  .cab .cliente strong { color: #2b2f38; font-weight: 600; margin-right: 6px; }
  .grilla { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
  .card { border: 1px solid #e3e5ea; border-radius: 10px; padding: 16px 16px 18px; }
  .card.alerta { border-color: #f2b8b5; }
  .card h2 { margin: 0; font-size: 17px; font-weight: 700; color: #1f2329; }
  .card .bajada { margin: 4px 0 12px; color: #5d6370; font-size: 13px; }
  .chip { display: inline-block; padding: 3px 9px; border-radius: 6px; font-size: 12.5px; font-weight: 600; margin-bottom: 12px; }
  .chip.ok { background: #e6f6ef; color: #0f8a5f; }
  .chip.mal { background: #fdecea; color: #d64545; }
  .chip.info { background: #eceef8; color: #2e3192; }
  .barra { position: relative; height: 9px; border-radius: 999px; background: #eceef1; overflow: hidden; }
  .barra > i { position: absolute; inset: 0 auto 0 0; border-radius: 999px; }
  .ok-bg { background: #0aa36b; } .acento-bg { background: #2e3192; } .naranja-bg { background: #c98443; }
  .escala { display: flex; justify-content: space-between; font-size: 12px; color: #5d6370; margin-top: 5px; }
  .letra { text-align: center; font-weight: 700; font-size: 13px; margin: 2px 0 4px; color: #1f2329; }
  .filas { margin-top: 12px; padding-top: 4px; border-top: 1px solid #eceef1; }
  .fila { display: flex; justify-content: space-between; gap: 12px; padding: 7px 0; font-size: 14.5px; color: #3d424c; }
  .fila b { font-weight: 600; color: #1f2329; }
  .rojo { color: #e5534b !important; } .verde { color: #0aa36b; }
  .nota { font-size: 12.5px; color: #5d6370; margin-top: 6px; }
  .nota b { color: #1f2329; }
  .separador { border-top: 1px solid #eceef1; margin: 12px 0 0; }
  .caja { background: #f0f1f4; border-radius: 8px; padding: 12px 14px; margin-top: 10px; font-size: 14px; color: #3d424c; line-height: 1.45; }
  .caja b { color: #1f2329; font-weight: 600; }
  .caja .tit { font-size: 11.5px; font-weight: 600; letter-spacing: .4px; text-transform: uppercase; color: #5d6370; margin-bottom: 4px; }
  .caja .grande { font-size: 20px; font-weight: 600; color: #1f2329; }
  .caja hr { border: 0; border-top: 1px solid #d9dce2; margin: 8px 0; }
  .msg { color: #e5534b; font-size: 14px; margin: 14px 0 8px; }
  .periodo { display: flex; justify-content: space-between; align-items: baseline; padding: 12px 14px; }
  .periodo + .periodo { border-top: 1px solid #eceef1; }
  .periodo .det { font-size: 12.5px; color: #5d6370; margin-top: 4px; }
  .periodo b { font-weight: 600; }
  .grupo { border: 1px solid #e3e5ea; border-radius: 10px; padding: 6px 4px; margin-top: 12px; }
  .grupo legend { padding: 0 6px; font-size: 14px; font-weight: 600; color: #1f2329; }
  .resumen-deuda { display: flex; flex-direction: column; gap: 6px; font-size: 14px; color: #5d6370; }
  .resumen-deuda b { color: #1f2329; font-weight: 600; }
  table.sem { width: 100%; border-collapse: collapse; font-size: 14.5px; margin: 4px 0 16px; }
  table.sem th { font-weight: 500; padding: 6px 8px; text-align: center; font-size: 15px; }
  table.sem td { padding: 8px; text-align: center; color: #7a808c; }
  table.sem tr.total td { font-weight: 700; }
  table.sem tr.total td.ing { color: #3d8fbd !important; } table.sem tr.total td.gas { color: #e5534b !important; }
  .ing { color: #5aa5cc !important; } .gas { color: #ef8b7f !important; }
  .verde { color: #0aa36b !important; }
  .leyenda { display: flex; gap: 18px; justify-content: center; font-size: 12.5px; margin: 0 0 6px; color: #3d424c; }
  .leyenda span::before { content: ""; display: inline-block; width: 26px; height: 10px; margin-right: 6px; vertical-align: -1px; background: var(--c); }
  .linea { border-top: 1px solid #eceef1; margin: 8px 0 10px; }
`;

function esc(t: string | null | undefined): string {
  return String(t ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function chip(texto: string | null): string {
  if (!texto) return '';
  const t = texto.toLowerCase();
  const clase = /exced|deud|adeud|riesgo|supera/.test(t) ? 'mal' : /al d[ií]a|dentro|sin deuda/.test(t) ? 'ok' : 'info';
  return `<span class="chip ${clase}">${esc(texto)}</span>`;
}

function fecha(d: Date): string {
  return d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function cabecera(titulo: string, sub: string, e: Encabezado): string {
  return `<div class="cab">
    <div><h1>${esc(titulo)}</h1>${sub ? `<span class="sub">· ${esc(sub)}</span>` : ''}</div>
    <div class="cliente"><strong>${esc(e.nombre)}</strong>CUIT ${esc(formatoCuit(e.cuit))} · ${fecha(e.fecha)}</div>
  </div>`;
}

function formatoCuit(c: string): string {
  return /^\d{11}$/.test(c) ? `${c.slice(0, 2)}-${c.slice(2, 10)}-${c.slice(10)}` : c;
}

function pagina(cuerpo: string): string {
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><style>${ESTILO}</style></head><body>${cuerpo}</body></html>`;
}

const MESES_CORTOS: Record<string, number> = { ene: 0, feb: 1, mar: 2, abr: 3, may: 4, jun: 5, jul: 6, ago: 7, sep: 8, set: 8, oct: 9, nov: 10, dic: 11 };

/** Avance del período de recategorización («1 Jul» → «31 Dic») a la fecha. */
function avancePeriodo(desde: string | null, hasta: string | null, hoy: Date): number | null {
  const parse = (t: string | null) => {
    const m = t && /(\d{1,2})\s+([a-záéíóú]{3})/i.exec(t);
    const mes = m ? MESES_CORTOS[m[2].toLowerCase().slice(0, 3)] : undefined;
    return m && mes !== undefined ? new Date(hoy.getFullYear(), mes, Number(m[1])) : null;
  };
  const a = parse(desde);
  const b = parse(hasta);
  if (!a || !b || b <= a) return null;
  return Math.min(1, Math.max(0, (hoy.getTime() - a.getTime()) / (b.getTime() - a.getTime())));
}

const pct = (x: number) => `${Math.round(Math.min(1, Math.max(0, x)) * 1000) / 10}%`;

// ---------------------------------------------------------------------------
// Panel 1: Situación
// ---------------------------------------------------------------------------

export function htmlSituacion(d: DatosSituacion, e: Encabezado): string {
  const p = d.pagos;
  const f = d.facturacion;
  const r = d.recategorizacion;

  const adeudados = p.periodosAdeudados ?? 0;
  const pagos = `<div class="card">
    <h2>Pagos ARCA</h2><p class="bajada">Situación de pago frente al Monotributo</p>
    ${chip(p.estado)}
    <div class="barra"><i class="${adeudados ? 'naranja-bg' : 'ok-bg'}" style="width:${pct(Math.max(adeudados, 0.4) / 10)}"></i></div>
    <div class="escala"><span>0</span><span>10 períodos</span></div>
    <div class="nota">Períodos adeudados consecutivos: <b>${adeudados}</b></div>
    <div class="filas">
      ${p.pendiente ? `<div class="fila"><span>Pendiente de pago</span><b class="${(montoANumero(p.pendiente) ?? 0) > 0 ? 'rojo' : ''}">${esc(p.pendiente)}</b></div>` : ''}
      ${p.cuota ? `<div class="fila"><span>Cuota mensual${p.categoria ? ` cat. ${esc(p.categoria)}` : ''}</span><b>${esc(p.cuota)}</b></div>` : ''}
      ${p.debito ? `<div class="fila"><span>Débito automático</span><b>${esc(p.debito)}</b></div>` : ''}
      ${p.actualizada ? `<div class="fila"><span>Actualizada</span><b>${esc(p.actualizada)}</b></div>` : ''}
    </div>
  </div>`;

  // Barra: cuánto del límite de la categoría según facturación ya se usó.
  const acum = montoANumero(f.acumulado);
  const resta = montoANumero(f.aunPuede?.monto ?? null);
  const uso = acum != null && resta != null && acum + resta > 0 ? acum / (acum + resta) : null;
  const excedida = !!f.excedido || /exced/i.test(f.etiqueta ?? '');
  const facturacion = `<div class="card ${excedida ? 'alerta' : ''}">
    <h2>Facturación acumulada</h2><p class="bajada">Categoría según facturación</p>
    ${chip(f.etiqueta)}
    ${f.categoria ? `<div class="letra">${esc(f.categoria)}</div>` : ''}
    ${uso != null ? `<div class="barra"><i class="ok-bg" style="width:${pct(uso)}"></i></div>` : ''}
    ${f.anterior || f.siguiente ? `<div class="escala"><span>${esc(f.anterior)}</span><span>${esc(f.siguiente)}</span></div>` : ''}
    ${f.acumulado ? `<div class="nota">Acumulado: <b>${esc(f.acumulado)}</b></div><div class="separador"></div>` : ''}
    ${
      f.aunPuede || f.excedido
        ? `<div class="caja"><div class="tit">Análisis del cálculo</div>
            ${f.aunPuede ? `Aún se puede facturar <b>${esc(f.aunPuede.monto)}</b> antes de pasar el límite de la <b>Cat. ${esc(f.aunPuede.categoria)}</b>.` : ''}
            ${f.aunPuede && f.excedido ? '<hr>' : ''}
            ${f.excedido ? `<b>⚠ Excedió el límite de la cat. ${esc(f.excedido.categoria)}</b>${f.excedido.monto ? `<br>Monto excedido <b class="rojo">${esc(f.excedido.monto)}</b>` : ''}` : ''}
          </div>`
        : ''
    }
    ${f.margen365 ? `<div class="caja"><div class="tit">Margen facturación 365 días</div><div class="grande">${esc(f.margen365)}</div></div>` : ''}
  </div>`;

  const avance = avancePeriodo(r.desde, r.hasta, e.fecha);
  const recat = `<div class="card ${excedida ? 'alerta' : ''}">
    <h2>Próxima recategorización</h2><p class="bajada">Análisis orientativo</p>
    ${chip(r.etiqueta)}
    ${avance != null ? `<div class="barra"><i class="naranja-bg" style="width:${pct(avance)}"></i></div>` : ''}
    ${r.desde || r.hasta ? `<div class="escala"><span>${esc(r.desde)}</span><span>${r.faltanDias != null ? `faltan ${r.faltanDias} días` : ''}</span><span>${esc(r.hasta)}</span></div>` : ''}
    <div class="separador"></div>${r.mensaje ? `<p class="msg">${esc(r.mensaje)}</p>` : ''}
    ${r.proyectada ? `<div class="fila"><span>Categoría proyectada*</span><b>${esc(r.proyectada)}</b></div><div class="nota">*De continuar facturando al mismo ritmo.</div>` : ''}
  </div>`;

  return pagina(`<div class="panel" id="panel">
    ${cabecera('Situación', 'datos de ARCA', e)}
    <div class="grilla">${pagos}${facturacion}${recat}</div>
  </div>`);
}

// ---------------------------------------------------------------------------
// Panel 2: Composición de la deuda
// ---------------------------------------------------------------------------

export function htmlDeuda(d: DatosDeuda, e: Encabezado): string {
  const periodos = d.periodos
    .map(
      (p) => `<div class="periodo"><div>${esc(p.periodo)}${p.detalle ? `<div class="det">${esc(p.detalle)}</div>` : ''}</div><b>${esc(p.monto)}</b></div>`,
    )
    .join('');
  return pagina(`<div class="panel angosto" id="panel">
    ${cabecera('Composición de la deuda', 'datos de ARCA', e)}
    <div class="resumen-deuda">
      ${d.total ? `<span>Deuda total: <b class="rojo">${esc(d.total)}</b></span>` : ''}
      <span>Períodos adeudados: <b>${d.cantidad ?? d.periodos.length}</b></span>
    </div>
    ${periodos ? `<fieldset class="grupo"><legend>Períodos adeudados</legend>${periodos}</fieldset>` : ''}
  </div>`);
}

// ---------------------------------------------------------------------------
// Panel 3: Gráfico de facturación
// ---------------------------------------------------------------------------

const COLORES: Record<string, string> = { emitida: '#4499c4', personal: '#fbb5ad', actividad: '#f6705f' };
const COLORES_RESTO = ['#3f9ac4', '#f7b3ad', '#f0705f', '#8b9dc3', '#6cc3a0'];

function colorSerie(nombre: string, i: number): string {
  return COLORES[nombre.toLowerCase()] ?? COLORES_RESTO[i % COLORES_RESTO.length];
}

/** Escala «linda» para el eje: 0, 1.000.000, 2.000.000… */
function escalaEje(max: number): { tope: number; paso: number } {
  if (max <= 0) return { tope: 1, paso: 1 };
  const bruto = max / 6;
  const pot = 10 ** Math.floor(Math.log10(bruto));
  const paso = [1, 2, 2.5, 5, 10].map((m) => m * pot).find((p) => p >= bruto)!;
  return { tope: Math.ceil(max / paso) * paso, paso };
}

/**
 * Barras por mes: la primera serie (Emitida) sola y el resto apiladas al lado
 * (gastos: Personal + Actividad), como en Acont.
 */
function svgBarras(g: DatosGrafico): string {
  const W = 1080;
  const H = 380;
  const izq = 84;
  const abajo = 34;
  const arriba = 10;
  const ancho = W - izq - 10;
  const alto = H - abajo - arriba;
  const [principal, ...apiladas] = g.series;
  const n = g.meses.length;
  const maxApilado = Math.max(0, ...g.meses.map((_, i) => apiladas.reduce((s, x) => s + (x.valores[i] ?? 0), 0)));
  const max = Math.max(maxApilado, ...(principal?.valores ?? [0]));
  const { tope, paso } = escalaEje(max);
  const y = (v: number) => arriba + alto - (v / tope) * alto;
  const col = ancho / Math.max(n, 1);
  const barra = Math.min(34, col * 0.32);

  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="Segoe UI, Arial" font-size="12">`;
  for (let v = 0; v <= tope + 1e-6; v += paso) {
    s += `<line x1="${izq}" x2="${W - 10}" y1="${y(v)}" y2="${y(v)}" stroke="#e8eaee"/>`;
    s += `<text x="${izq - 8}" y="${y(v) + 4}" text-anchor="end" fill="#2b2f38">${Math.round(v).toLocaleString('es-AR')}</text>`;
  }
  g.meses.forEach((mes, i) => {
    const x0 = izq + col * i;
    s += `<line x1="${x0}" x2="${x0}" y1="${arriba}" y2="${arriba + alto}" stroke="#eef1f6"/>`;
    const xa = x0 + col / 2 - barra - 2;
    const xb = x0 + col / 2 + 2;
    const v = principal?.valores[i] ?? 0;
    if (v > 0) s += `<rect x="${xa}" y="${y(v)}" width="${barra}" height="${y(0) - y(v)}" fill="${colorSerie(principal.nombre, 0)}"/>`;
    let base = 0;
    apiladas.forEach((serie, k) => {
      const w = serie.valores[i] ?? 0;
      if (w <= 0) return;
      s += `<rect x="${xb}" y="${y(base + w)}" width="${barra}" height="${y(base) - y(base + w)}" fill="${colorSerie(serie.nombre, k + 1)}"/>`;
      base += w;
    });
    s += `<text x="${x0 + col / 2}" y="${H - 12}" text-anchor="middle" fill="#172033">${esc(mes)}</text>`;
  });
  s += `<line x1="${izq}" x2="${W - 10}" y1="${y(0)}" y2="${y(0)}" stroke="#9aa6bb"/></svg>`;
  return s;
}

export function htmlGrafico(g: DatosGrafico, e: Encabezado): string {
  const filas = g.semestres
    .map((f) => {
      const total = /anual/i.test(f.nombre);
      return `<tr class="${total ? 'total' : ''}"><td class="${total ? 'verde' : ''}">${esc(f.nombre)}</td><td class="ing">${esc(f.ingresos)}</td><td class="gas">${esc(f.gastos)}</td></tr>`;
    })
    .join('');
  const leyenda = g.series.map((s, i) => `<span style="--c:${colorSerie(s.nombre, i)}">${esc(s.nombre)}</span>`).join('');
  return pagina(`<div class="panel" id="panel">
    ${cabecera('Gráfico de facturación', 'por fecha', e)}
    ${filas ? `<table class="sem"><thead><tr><th></th><th class="ing">Ingresos</th><th class="gas">Gastos</th></tr></thead><tbody>${filas}</tbody></table><div class="linea"></div>` : ''}
    ${g.meses.length && g.series.length ? `<div class="leyenda">${leyenda}</div>${svgBarras(g)}` : ''}
  </div>`);
}

// ---------------------------------------------------------------------------
// Render a PNG
// ---------------------------------------------------------------------------

/** Dibuja cada HTML en una pestaña aparte del Chrome del bot y guarda el panel como PNG. */
export async function renderizarPaneles(contexto: BrowserContext, trabajos: { html: string; ruta: string }[]): Promise<void> {
  if (!trabajos.length) return;
  const page = await contexto.newPage();
  try {
    await page.setViewportSize({ width: 1280, height: 900 }).catch(() => undefined);
    for (const t of trabajos) {
      await page.setContent(t.html, { waitUntil: 'load' });
      await page.locator('#panel').screenshot({ path: t.ruta });
    }
  } finally {
    await page.close().catch(() => undefined);
  }
}

// ---------------------------------------------------------------------------
// Ejemplo (vista previa sin entrar a Acont)
// ---------------------------------------------------------------------------

export const EJEMPLO_ENCABEZADO: Encabezado = { nombre: 'Cliente de ejemplo', cuit: '20123456789', fecha: new Date() };

export const EJEMPLO_SITUACION: DatosSituacion = {
  pagos: { estado: 'Al día', periodosAdeudados: 0, pendiente: '$ 33,30', categoria: 'C', cuota: '$ 47.506,86', debito: 'NO', actualizada: '2 dic, 17:19' },
  facturacion: {
    etiqueta: 'Excede la C',
    categoria: 'E',
    anterior: 'D',
    siguiente: 'F',
    acumulado: '$ 32.709.610,21',
    aunPuede: { monto: '$ 3.318.621,12', categoria: 'E' },
    excedido: { categoria: 'C', monto: '$ -8.039.115,90' },
    margen365: '$ 93.361.443,54',
  },
  recategorizacion: {
    etiqueta: 'Categoría excedida',
    desde: '1 Jul',
    hasta: '31 Dic',
    faltanDias: 22,
    mensaje: 'Se excedió el límite de facturación de la categoría C.',
    proyectada: 'E',
  },
};

export const EJEMPLO_DEUDA: DatosDeuda = {
  total: '$ 33,30',
  cantidad: 1,
  periodos: [{ periodo: 'Mes 02/2026', monto: '$ 33,30', detalle: '? Capital · ? Capital otros · ✓ Intereses' }],
};

export const EJEMPLO_GRAFICO: DatosGrafico = {
  semestres: [
    { nombre: '1º sem. 26', ingresos: '$ 10.752.834', gastos: '$ 4.322.621' },
    { nombre: '2º sem. 26', ingresos: '$ 21.956.776', gastos: '$ 3.933.209' },
    { nombre: 'Anual', ingresos: '$ 32.709.610', gastos: '$ 8.255.830' },
  ],
  meses: ['Ene 26', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic 26'],
  series: [
    { nombre: 'Emitida', valores: [1080000, 1120000, 1110000, 5350000, 0, 2020000, 3320000, 2100000, 2140000, 5500000, 5720000, 3070000] },
    { nombre: 'Personal', valores: [370000, 180000, 180000, 1480000, 950000, 540000, 340000, 710000, 610000, 600000, 790000, 710000] },
    { nombre: 'Actividad', valores: [0, 0, 0, 0, 400000, 110000, 0, 0, 0, 0, 0, 0] },
  ],
};
