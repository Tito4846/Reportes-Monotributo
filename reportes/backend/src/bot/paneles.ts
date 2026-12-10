import type { BrowserContext } from 'playwright-core';
import { montoANumero, type DatosDeuda, type DatosGrafico, type DatosSituacion } from './ficha-texto';

/**
 * Nuestros propios paneles del reporte: la misma información que muestran las
 * pantallas de Acont (Situación, Composición de la deuda y Gráfico de
 * facturación), dibujada con su mismo aspecto pero sin sus botones.
 * Se renderizan en una pestaña de Chrome al doble de resolución y se guardan
 * como PNG para el mail.
 */

export interface Encabezado {
  nombre: string;
  cuit: string;
  fecha: Date;
}

/** Resolución de las imágenes (3 = bien nítidas en cualquier pantalla y al hacer zoom). */
const ESCALA = 3;

const ESTILO = `
  * { box-sizing: border-box; }
  html { zoom: ${ESCALA}; }
  body { margin: 0; padding: 16px; background: #fff; font-family: "Segoe UI", Arial, Helvetica, sans-serif; color: #2d2f36; -webkit-font-smoothing: antialiased; }
  .panel { background: #fff; padding: 4px; }
  .ancho-grafico { width: 760px; }
  .grafico-acont { display: block; width: 100%; height: auto; }
  .ancho-deuda { width: 760px; }
  .ancho-deuda.doble { width: 1040px; }

  .cab { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; margin: 0 2px 12px; }
  .cab h1 { margin: 0; font-size: 19px; font-weight: 700; color: #1f2128; display: inline; }
  .cab .sub { color: #5f636d; font-size: 13px; margin-left: 6px; }
  .cab .cliente { text-align: right; font-size: 12.5px; color: #80848e; line-height: 1.4; }
  .cab .cliente strong { color: #2d2f36; font-weight: 600; margin-right: 6px; }

  .grilla { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; align-items: stretch; }
  .card { border: 1px solid #e4e5ea; border-radius: 10px; padding: 18px 18px 20px; background: #fff; }
  .card.ambar { border-color: #f3c46b; }
  .card.roja { border-color: #f0a8a3; }
  .card h2 { margin: 0; font-size: 18px; font-weight: 700; color: #1f2128; }
  .card .bajada { margin: 5px 0 12px; color: #5f636d; font-size: 13.5px; }

  .chip { display: inline-block; padding: 4px 10px; border-radius: 7px; font-size: 13px; font-weight: 600; margin-bottom: 14px; }
  .chip.ok { background: #e3f6ec; color: #11834f; }
  .chip.ambar { background: #fdf0c8; color: #a8620a; }
  .chip.mal { background: #fde8e6; color: #cf3b32; }
  .chip.info { background: #ebedf7; color: #33307f; }

  .barra { position: relative; height: 11px; border-radius: 999px; background: #ececef; overflow: hidden; }
  .barra > i { position: absolute; inset: 0 auto 0 0; border-radius: 999px; }
  .verde-bg { background: #23a463; } .ambar-bg { background: #f0a72a; } .cobre-bg { background: #c98443; } .rojo-bg { background: #e5534b; }
  .escala { display: flex; justify-content: space-between; font-size: 12.5px; color: #4b4f58; margin-top: 6px; }
  .marcador { position: relative; height: 20px; }
  .marcador span { position: absolute; bottom: 2px; transform: translateX(-50%); font-weight: 700; font-size: 14px; color: #1f2128; }

  .nota { font-size: 13.5px; color: #4b4f58; margin-top: 8px; }
  .nota b { color: #1f2128; }
  .nota.chica { font-size: 12px; color: #80848e; margin-top: 4px; }
  .separador { border-top: 1px solid #ececef; margin: 14px 0 4px; }
  .fila { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; padding: 8px 0; font-size: 15px; color: #3a3d45; }
  .fila b { font-weight: 600; color: #1f2128; }
  .rojo { color: #e04b42 !important; } .verde { color: #1d9a5c !important; } .ambar { color: #b86e0c !important; }

  .caja { background: #eef0f4; border-radius: 9px; padding: 14px 16px; margin-top: 12px; font-size: 14.5px; color: #3a3d45; line-height: 1.5; }
  .caja b { color: #1f2128; font-weight: 700; }
  .caja .tit { font-size: 12px; font-weight: 700; letter-spacing: .3px; text-transform: uppercase; color: #5f636d; margin-bottom: 4px; }
  .caja .grande { font-size: 21px; font-weight: 700; color: #1f2128; }
  .caja hr { border: 0; border-top: 1px solid #cfd3db; margin: 10px 0; }
  .tilde { display: inline-grid; place-items: center; width: 17px; height: 17px; border-radius: 50%; background: #23a463; color: #fff; font-size: 11px; font-weight: 700; margin-right: 6px; vertical-align: -2px; }
  .cruz { background: #e5534b; }
  .msg { color: #e04b42; font-size: 14px; margin: 10px 0 4px; }

  .resumen-deuda { display: flex; flex-direction: column; gap: 8px; font-size: 15px; color: #5f636d; margin: 2px 2px 14px; }
  .resumen-deuda b { color: #1f2128; font-weight: 600; }
  .resumen-deuda .total { font-size: 17px; font-weight: 700; }
  .grupo { border: 1px solid #e4e5ea; border-radius: 10px; padding: 4px 18px 8px; margin: 0; }
  .grupo legend { padding: 0 6px; font-size: 15px; font-weight: 600; color: #2d2f36; }
  .lista { display: grid; grid-template-columns: 1fr; column-gap: 36px; }
  .doble .lista { grid-template-columns: 1fr 1fr; }
  .periodo { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; padding: 13px 2px 12px; border-bottom: 1px solid #ececef; }
  .periodo .nom { font-size: 15.5px; color: #1f2128; }
  .periodo .monto { font-size: 15.5px; font-weight: 700; color: #1f2128; white-space: nowrap; }
  .periodo .det { font-size: 12.5px; color: #5f636d; margin-top: 5px; }
  .si { color: #1d9a5c; font-weight: 700; } .no { color: #e04b42; font-weight: 700; }

  table.sem { width: 100%; border-collapse: collapse; margin: 2px 0 10px; }
  table.sem th { font-weight: 500; padding: 6px 8px 10px; text-align: center; font-size: 16px; }
  table.sem td { padding: 9px 8px; text-align: center; font-size: 15.5px; color: #80848e; }
  table.sem tr.total td { font-weight: 700; font-size: 16px; }
  table.sem tr.total td.ing { color: #3d8fbd !important; } table.sem tr.total td.gas { color: #ec5f51 !important; }
  .ing { color: #5aa5cc !important; } .gas { color: #f08376 !important; }
  .leyenda { display: flex; gap: 20px; justify-content: center; font-size: 13px; margin: 4px 0 8px; color: #2d2f36; }
  .leyenda span::before { content: ""; display: inline-block; width: 34px; height: 12px; margin-right: 7px; vertical-align: -1px; background: var(--c); }
  .linea { border-top: 1px solid #ececef; margin: 4px 0 12px; }

  /* Situación: estilo propio y sobrio (misma información que la ficha, sin el aspecto de Acont) */
  .sit { width: 1320px; color: #2d2f36; padding: 2px; }
  .sit .s-grilla { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; align-items: stretch; }
  .sit .s-card { border: 1px solid #dfe2e8; border-radius: 8px; padding: 18px 20px 20px; background: #fff; }
  .sit h2 { margin: 0; font-size: 16px; font-weight: 700; color: #1f2128; text-transform: none; }
  .sit .s-bajada { margin: 3px 0 14px; font-size: 12.5px; color: #6b6f78; }
  .sit .s-chip { display: inline-block; padding: 3px 9px; border-radius: 5px; font-size: 12px; font-weight: 600; margin-bottom: 14px; border: 1px solid; }
  .sit .s-chip.ambar { background: #fbf5e9; border-color: #ecd9b0; color: #8a5a12; }
  .sit .s-chip.ok { background: #f0f6f2; border-color: #cfe3d6; color: #2f6f4c; }
  .sit .s-chip.mal { background: #fbf0ef; border-color: #ecc9c6; color: #9b3530; }
  .sit .s-chip.info { background: #f3f4f6; border-color: #dfe2e8; color: #4b4f58; }
  .sit .s-barra { position: relative; height: 8px; border-radius: 4px; background: #eceef2; overflow: hidden; }
  .sit .s-barra > i { position: absolute; inset: 0 auto 0 0; border-radius: 4px; }
  .sit .s-ambar { background: #c8943a; } .sit .s-verde { background: #4a8f6a; } .sit .s-cobre { background: #6b7a90; } .sit .s-rojo { background: #b9524c; }
  .sit .s-escala { display: flex; justify-content: space-between; font-size: 12px; color: #6b6f78; margin-top: 6px; }
  .sit .s-nota { font-size: 13px; color: #4b4f58; margin-top: 10px; }
  .sit .s-nota b { font-weight: 700; color: #1f2128; }
  .sit .s-chica { font-size: 11.5px; color: #80848e; margin-top: 4px; }
  .sit .s-linea { border-top: 1px solid #eceef2; margin: 14px 0 6px; }
  .sit .s-fila { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; padding: 8px 0; font-size: 14px; color: #4b4f58; border-bottom: 1px solid #f2f3f6; }
  .sit .s-fila:last-child { border-bottom: 0; }
  .sit .s-fila b { font-weight: 700; color: #1f2128; }
  .sit .s-rojo-t { color: #a83b35 !important; } .sit .s-verde-t { color: #2f6f4c !important; } .sit .s-ambar-t { color: #8a5a12 !important; }
  .sit .s-letra { position: relative; height: 18px; }
  .sit .s-letra span { position: absolute; bottom: 2px; transform: translateX(-50%); font-size: 12.5px; font-weight: 700; color: #1f2128; }
  .sit .s-caja { border: 1px solid #e6e8ed; background: #f7f8fa; border-radius: 6px; padding: 12px 14px 13px; margin-top: 10px; font-size: 13.5px; line-height: 1.5; color: #4b4f58; }
  .sit .s-caja b { font-weight: 700; color: #1f2128; }
  .sit .s-tit { font-size: 11px; font-weight: 700; letter-spacing: .4px; color: #6b6f78; text-transform: uppercase; margin-bottom: 4px; }
  .sit .s-caja hr { border: 0; border-top: 1px solid #e3e5ea; margin: 8px 0; }
  .sit .s-grande { font-size: 18px; font-weight: 700; color: #1f2128; }
  .sit .s-dentro { font-weight: 700; color: #1f2128; }
  .sit .s-msg { color: #a83b35; font-size: 13.5px; margin: 6px 0; }
`;

function esc(t: string | null | undefined): string {
  return String(t ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Color de una etiqueta según lo que dice (como en Acont). */
function tono(texto: string | null): 'ok' | 'ambar' | 'mal' | 'info' {
  const t = (texto ?? '').toLowerCase();
  if (/exced|supera|riesgo (alto|muy alto)|\balto\b/.test(t)) return 'mal';
  if (/adeud|deuda|riesgo medio|\bmedio\b/.test(t)) return 'ambar';
  if (/al d[ií]a|dentro|sin deuda|bajo|% de la/.test(t)) return 'ok';
  return 'info';
}

function chip(texto: string | null): string {
  return texto ? `<span class="chip ${tono(texto)}">${esc(texto)}</span>` : '';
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

const acotar = (x: number) => Math.min(1, Math.max(0, x));
const pct = (x: number) => `${Math.round(acotar(x) * 1000) / 10}%`;

// ---------------------------------------------------------------------------
// Panel 1: Situación
// ---------------------------------------------------------------------------

export function htmlSituacion(d: DatosSituacion, e: Encabezado, limites: Record<string, number> = {}, barraAcont: number | null = null): string {
  const p = d.pagos;
  const f = d.facturacion;
  const r = d.recategorizacion;
  const chipS = (t: string | null) => (t ? `<span class="s-chip ${tono(t)}">${esc(t)}</span>` : '');

  const adeudados = p.periodosAdeudados ?? 0;
  const pendiente = montoANumero(p.pendiente) ?? 0;
  const pagos = `<div class="s-card">
    <h2>Pagos ARCA</h2><p class="s-bajada">Situación de pago frente al Monotributo</p>
    ${chipS(p.estado)}
    <div class="s-barra"><i class="${adeudados ? 's-ambar' : 's-verde'}" style="width:${pct(Math.max(adeudados, 0.3) / 10)}"></i></div>
    <div class="s-escala"><span>0</span><span>10 períodos</span></div>
    <div class="s-nota">Períodos adeudados consecutivos: <b>${adeudados}</b></div>
    <div class="s-linea"></div>
    ${p.pendiente ? `<div class="s-fila"><span>Pendiente de pago</span><b class="${pendiente > 0 ? 's-rojo-t' : ''}">${esc(p.pendiente)}</b></div>` : ''}
    ${p.cuota ? `<div class="s-fila"><span>Cuota mensual${p.categoria ? ` cat. ${esc(p.categoria)}` : ''}</span><b>${esc(p.cuota)}</b></div>` : ''}
    ${p.debito ? `<div class="s-fila"><span>Débito automático</span><b>${esc(p.debito)}</b></div>` : ''}
    ${p.actualizada ? `<div class="s-fila"><span>Actualizada</span><b>${esc(p.actualizada)}</b></div>` : ''}
  </div>`;

  // Barra (como «Publicada» en Acont): avance dentro de la categoría según
  // facturación, entre el tope de la anterior y el de esa categoría. «Excede la C»
  // habla de la categoría actual, no de esta barra: no la llena.
  const acum = montoANumero(f.acumulado);
  const resta = montoANumero(f.aunPuede?.monto ?? null);
  const porcentaje = /(\d+(?:[.,]\d+)?)\s*%/.exec(f.etiqueta ?? '');
  const techo = (f.categoria && limites[f.categoria.toUpperCase()]) || (acum != null && resta != null ? acum + resta : null);
  const piso = f.anterior ? limites[f.anterior.toUpperCase()] ?? null : f.categoria?.toUpperCase() === 'A' ? 0 : null;
  const uso = barraAcont != null
    ? barraAcont
    : porcentaje
    ? Number(porcentaje[1].replace(',', '.')) / 100
    : acum != null && techo != null && piso != null && techo > piso
      ? (acum - piso) / (techo - piso)
      : acum != null && techo
        ? acum / techo
        : null;
  // Rojo solo si lo facturado ya pasó el tope de la categoría de la barra.
  const excedida = barraAcont == null && acum != null && techo != null && acum > techo;
  const analisis = [
    f.aunPuede ? `Aún se puede facturar <b>${esc(f.aunPuede.monto)}</b> antes de pasar el límite de la <b>Cat. ${esc(f.aunPuede.categoria)}</b>.` : '',
    f.excedido
      ? `<span class="s-dentro s-rojo-t">Excedió el límite de la cat. ${esc(f.excedido.categoria)}</span>${f.excedido.monto ? `<br>Monto excedido <b class="s-rojo-t">${esc(f.excedido.monto)}</b>` : ''}`
      : '',
    f.dentro
      ? `<span class="s-dentro">Dentro de los márgenes de la cat. ${esc(f.dentro.categoria)}</span>${f.dentro.queda ? `<br>Aún queda por facturar <b class="s-verde-t">${esc(f.dentro.queda)}</b>` : ''}`
      : '',
  ].filter(Boolean);
  const letra = f.categoria
    ? `<div class="s-letra"><span style="left:${uso != null ? pct(Math.min(Math.max(uso, 0.025), 0.975)) : '50%'}">${esc(f.categoria)}</span></div>`
    : '';
  const facturacion = `<div class="s-card">
    <h2>Facturación acumulada</h2><p class="s-bajada">Categoría según facturación</p>
    ${chipS(f.etiqueta)}
    ${letra}
    ${uso != null ? `<div class="s-barra"><i class="${excedida ? 's-rojo' : 's-verde'}" style="width:${pct(uso)}"></i></div>` : ''}
    ${f.anterior || f.siguiente ? `<div class="s-escala"><span>${esc(f.anterior)}</span><span>${esc(f.siguiente)}</span></div>` : ''}
    ${f.acumulado ? `<div class="s-nota">Acumulado: <b>${esc(f.acumulado)}</b></div>` : ''}
    <div class="s-linea"></div>
    ${analisis.length ? `<div class="s-caja"><div class="s-tit">Análisis del cálculo</div>${analisis.join('<hr>')}</div>` : ''}
    ${f.margen365 ? `<div class="s-caja"><div class="s-tit">Margen de facturación 365 días</div><div class="s-grande">${esc(f.margen365)}</div></div>` : ''}
  </div>`;

  const avance = avancePeriodo(r.desde, r.hasta, e.fecha);
  const riesgoTono = tono(r.riesgo ? `riesgo ${r.riesgo}` : null);
  const recat = `<div class="s-card">
    <h2>Próxima recategorización</h2><p class="s-bajada">Análisis orientativo</p>
    ${chipS(r.etiqueta)}
    ${avance != null ? `<div class="s-barra"><i class="s-cobre" style="width:${pct(avance)}"></i></div>` : ''}
    ${r.desde || r.hasta ? `<div class="s-escala"><span>${esc(r.desde)}</span><span>${r.faltanDias != null ? `faltan ${r.faltanDias} días` : ''}</span><span>${esc(r.hasta)}</span></div>` : ''}
    <div class="s-linea"></div>
    ${r.mensaje ? `<p class="s-msg">${esc(r.mensaje)}</p>` : ''}
    ${r.riesgo ? `<div class="s-fila"><span>Riesgo de subir de categoría</span><b class="${riesgoTono === 'ok' ? 's-verde-t' : riesgoTono === 'mal' ? 's-rojo-t' : 's-ambar-t'}">${esc(r.riesgo)}</b></div>` : ''}
    ${r.proyectada ? `<div class="s-fila"><span>Categoría proyectada*</span><b>${esc(r.proyectada)}</b></div><div class="s-chica">*De continuar facturando al mismo ritmo.</div>` : ''}
  </div>`;

  return pagina(`<div class="panel sit" id="panel">
    ${cabecera('Situación', 'datos de ARCA', e)}
    <div class="s-grilla">${pagos}${facturacion}${recat}</div>
  </div>`);
}

// ---------------------------------------------------------------------------
// Panel 2: Composición de la deuda
// ---------------------------------------------------------------------------

/** «✓ Capital · ✗ Capital otros · ✓ Intereses» con cada marca en su color. */
function detalleDeuda(det: string): string {
  return det
    .split(/\s*·\s*/)
    .map((parte) => {
      const m = /^\s*([✓✔☑]|[✗✘✕×x?])\s*(.*)$/iu.exec(parte);
      if (!m) return esc(parte);
      const pagado = /[✓✔☑]/u.test(m[1]);
      return `<span class="${pagado ? 'si' : 'no'}">${pagado ? '✓' : '✗'}</span> ${esc(m[2])}`;
    })
    .join(' · ');
}

export function htmlDeuda(d: DatosDeuda, e: Encabezado): string {
  const doble = d.periodos.length > 8;
  const periodos = d.periodos
    .map(
      (p) => `<div class="periodo"><div><div class="nom">${esc(p.periodo)}</div>${p.detalle ? `<div class="det">${detalleDeuda(p.detalle)}</div>` : ''}</div><span class="monto">${esc(p.monto)}</span></div>`,
    )
    .join('');
  return pagina(`<div class="panel ancho-deuda ${doble ? 'doble' : ''}" id="panel">
    ${cabecera('Composición de la deuda', 'datos de ARCA', e)}
    <div class="resumen-deuda">
      ${d.total ? `<span class="total">Deuda total: <b class="rojo">${esc(d.total)}</b></span>` : ''}
      <span>Períodos adeudados: <b>${d.cantidad ?? d.periodos.length}</b></span>
    </div>
    ${periodos ? `<fieldset class="grupo"><legend>Detalle por período</legend><div class="lista">${periodos}</div></fieldset>` : ''}
  </div>`);
}

// ---------------------------------------------------------------------------
// Panel 3: Gráfico de facturación
// ---------------------------------------------------------------------------

const COLORES: Record<string, string> = { emitida: '#4a9bc1', personal: '#f9b8b0', actividad: '#f47364' };
const COLORES_RESTO = ['#4a9bc1', '#f9b8b0', '#f47364', '#8b9dc3', '#6cc3a0'];

function colorSerie(nombre: string, i: number, color?: string): string {
  if (color) return color;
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
  const W = 752;
  const H = 360;
  const izq = 86;
  const der = 6;
  const abajo = 52;
  const arriba = 8;
  const ancho = W - izq - der;
  const alto = H - abajo - arriba;
  // Grupos de barras: los de Acont (stack de Chart.js) o, si no vinieron, la primera
  // serie sola y el resto apiladas al lado (Emitida | Personal + Actividad).
  const conIndice = g.series.map((serie, k) => ({ serie, k }));
  const grupos: { serie: (typeof g.series)[number]; k: number }[][] = [];
  if (g.series.some((x) => x.pila)) {
    const orden: string[] = [];
    for (const x of conIndice) {
      const id = x.serie.pila ?? `solo-${x.k}`;
      let i = orden.indexOf(id);
      if (i === -1) { orden.push(id); grupos.push([]); i = orden.length - 1; }
      grupos[i].push(x);
    }
  } else {
    grupos.push(conIndice.slice(0, 1));
    if (conIndice.length > 1) grupos.push(conIndice.slice(1));
  }
  const n = g.meses.length;
  const max = Math.max(0, ...g.meses.map((_, i) => Math.max(...grupos.map((gr) => gr.reduce((t, x) => t + Math.max(0, x.serie.valores[i] ?? 0), 0)))));
  // La escala de Acont, si se leyó y alcanza para todas las barras; si no, una propia.
  const a = g.escala;
  const { tope, paso } = a && a.paso > 0 && a.tope > 0 ? a : escalaEje(max);
  const y = (v: number) => arriba + alto - (v / tope) * alto;
  const col = ancho / Math.max(n, 1);
  // Como Chart.js: cada grupo ocupa ~80% de la columna y las barras dejan un hueco entre sí.
  const barra = Math.min(24, (col * 0.72) / Math.max(grupos.length, 1));

  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="Arial, Helvetica, sans-serif" font-size="14">`;
  for (let v = 0; v <= tope + 1e-6; v += paso) {
    s += `<line x1="${izq}" x2="${W - der}" y1="${y(v)}" y2="${y(v)}" stroke="#e6e7eb"/>`;
    s += `<text x="${izq - 8}" y="${y(v) + 4}" text-anchor="end" fill="#2d2f36">${Math.round(v).toLocaleString('es-AR')}</text>`;
  }
  g.meses.forEach((mes, i) => {
    const x0 = izq + col * i;
    s += `<line x1="${x0}" x2="${x0}" y1="${arriba}" y2="${arriba + alto + 5}" stroke="#e6e7eb"/>`;
    const hueco = 4;
    const inicio = x0 + col / 2 - (barra * grupos.length + hueco * (grupos.length - 1)) / 2;
    grupos.forEach((gr, j) => {
      const xb = inicio + j * (barra + hueco);
      let base = 0;
      for (const { serie, k } of gr) {
        const w = serie.valores[i] ?? 0;
        if (w <= 0) continue;
        s += `<rect x="${xb}" y="${y(base + w)}" width="${barra}" height="${y(base) - y(base + w)}" fill="${colorSerie(serie.nombre, k, serie.color)}"/>`;
        base += w;
      }
    });
    // Meses en diagonal, como los dibuja Acont.
    const xm = x0 + col / 2 + 6;
    const ym = arriba + alto + 16;
    s += `<text x="${xm}" y="${ym}" text-anchor="end" transform="rotate(-35 ${xm} ${ym})" fill="#1f2128" font-size="14">${esc(mes)}</text>`;
  });
  s += `<line x1="${W - der}" x2="${W - der}" y1="${arriba}" y2="${arriba + alto}" stroke="#e6e7eb"/>`;
  s += `<line x1="${izq}" x2="${W - der}" y1="${y(0)}" y2="${y(0)}" stroke="#a9adb6"/></svg>`;
  return s;
}

export function htmlGrafico(g: DatosGrafico, e: Encabezado): string {
  const filas = g.semestres
    .map((f) => {
      const total = /anual/i.test(f.nombre);
      return `<tr class="${total ? 'total' : ''}"><td class="${total ? 'verde' : ''}">${esc(f.nombre)}</td><td class="ing">${esc(f.ingresos)}</td><td class="gas">${esc(f.gastos)}</td></tr>`;
    })
    .join('');
  const leyenda = g.series.map((s, i) => `<span style="--c:${colorSerie(s.nombre, i, s.color)}">${esc(s.nombre)}</span>`).join('');
  return pagina(`<div class="panel ancho-grafico" id="panel">
    ${cabecera('Gráfico de facturación', 'por fecha', e)}
    ${filas ? `<table class="sem"><thead><tr><th></th><th class="ing">Ingresos</th><th class="gas">Gastos</th></tr></thead><tbody>${filas}</tbody></table><div class="linea"></div>` : ''}
    ${g.imagen ? `<img class="grafico-acont" src="${g.imagen}" alt="">` : g.meses.length && g.series.length ? `<div class="leyenda">${leyenda}</div>${svgBarras(g)}` : ''}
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
    // Ancho suficiente para el panel más ancho al doble de tamaño.
    await page.setViewportSize({ width: 1560 * ESCALA, height: 900 }).catch(() => undefined);
    for (const t of trabajos) {
      await page.setContent(t.html, { waitUntil: 'load', timeout: 15000 }).catch(() => undefined);
      await page.evaluate(() => document.fonts.ready.then(() => true)).catch(() => undefined);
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
  pagos: { estado: '2 períodos adeudados', periodosAdeudados: 2, pendiente: '$ 4.150.155,52', categoria: 'E', cuota: '$ 173.661,45', debito: 'NO', actualizada: 'Hoy, 00:00' },
  facturacion: {
    etiqueta: '7 % de la D',
    categoria: 'D',
    anterior: 'C',
    siguiente: 'E',
    acumulado: '$ 25.091.151,63',
    aunPuede: { monto: '$ 5.537.499,80', categoria: 'D' },
    excedido: null,
    dentro: { categoria: 'E', queda: '$ 10.937.079,70' },
    margen365: '$ 98.334.687,12',
  },
  recategorizacion: {
    etiqueta: 'Riesgo muy bajo',
    desde: '1 Jul',
    hasta: '31 Dic',
    faltanDias: 22,
    mensaje: null,
    riesgo: 'muy bajo',
    proyectada: 'D',
  },
};

export const EJEMPLO_DEUDA: DatosDeuda = {
  total: '$ 4.150.155,52',
  cantidad: 17,
  periodos: [
    { periodo: 'Mes 11/2026', monto: '$ 176.526,86', detalle: '✓ Capital · ✓ Capital otros · ✓ Intereses' },
    { periodo: 'Mes 10/2026', monto: '$ 181.302,55', detalle: '✓ Capital · ✓ Capital otros · ✓ Intereses' },
    { periodo: 'Mes 05/2026', monto: '$ 4.528,67', detalle: '✗ Capital · ✗ Capital otros · ✓ Intereses' },
    { periodo: 'Mes 04/2026', monto: '$ 234.909,09', detalle: '✓ Capital · ✓ Capital otros · ✓ Intereses' },
    { periodo: 'Mes 02/2026', monto: '$ 245.595,60', detalle: '✓ Capital · ✓ Capital otros · ✓ Intereses' },
    { periodo: 'Mes 01/2026', monto: '$ 1.618,64', detalle: '✗ Capital · ✗ Capital otros · ✓ Intereses' },
    { periodo: 'Mes 12/2025', monto: '$ 692.092,86', detalle: '✓ Capital · ✓ Capital otros · ✓ Intereses' },
    { periodo: 'Mes 11/2025', monto: '$ 312.480,10', detalle: '✓ Capital · ✓ Capital otros · ✓ Intereses' },
    { periodo: 'Mes 10/2025', monto: '$ 298.774,31', detalle: '✓ Capital · ✓ Capital otros · ✓ Intereses' },
    { periodo: 'Mes 09/2025', monto: '$ 287.150,02', detalle: '✓ Capital · ✓ Capital otros · ✓ Intereses' },
  ],
};

export const EJEMPLO_GRAFICO: DatosGrafico = {
  semestres: [
    { nombre: '1º sem. 26', ingresos: '$ 15.540.000', gastos: '$ 16.227.576' },
    { nombre: '2º sem. 26', ingresos: '$ 9.190.000', gastos: '$ 22.256.617' },
    { nombre: 'Anual', ingresos: '$ 24.730.000', gastos: '$ 38.484.192' },
  ],
  meses: ['Ene 26', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic 26'],
  series: [
    { nombre: 'Emitida', valores: [2680000, 2930000, 3480000, 2370000, 1770000, 2310000, 1470000, 680000, 2300000, 3990000, 750000, 0] },
    { nombre: 'Personal', valores: [760000, 1160000, 150000, 4520000, 430000, 950000, 3160000, 790000, 1350000, 1700000, 1380000, 620000] },
    { nombre: 'Actividad', valores: [1070000, 1440000, 1240000, 1290000, 1310000, 1780000, 2270000, 1640000, 2540000, 2550000, 2060000, 2080000] },
  ],
};
