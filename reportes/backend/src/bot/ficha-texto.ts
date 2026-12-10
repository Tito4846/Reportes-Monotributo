/**
 * Lee los datos de la ficha de Acont a partir de su texto (innerText de cada
 * zona). No depende de clases ni ids internos de Acont: busca los rótulos que
 * se ven en pantalla («Pendiente de pago», «Acumulado:», etc.), así que sigue
 * andando aunque cambien el diseño mientras no cambien las palabras.
 *
 * Con esto armamos nuestros propios paneles (ver paneles.ts) en lugar de
 * mandar capturas de la pantalla de Acont.
 */

export interface DatosSituacion {
  pagos: {
    estado: string | null;
    periodosAdeudados: number | null;
    pendiente: string | null;
    categoria: string | null;
    cuota: string | null;
    debito: string | null;
    actualizada: string | null;
  };
  facturacion: {
    etiqueta: string | null;
    /** Categoría según lo facturado (la letra grande arriba de la barra). */
    categoria: string | null;
    anterior: string | null;
    siguiente: string | null;
    acumulado: string | null;
    aunPuede: { monto: string; categoria: string } | null;
    excedido: { categoria: string; monto: string | null } | null;
    /** «Dentro de los márgenes de la cat. E» y lo que aún queda por facturar. */
    dentro: { categoria: string; queda: string | null } | null;
    margen365: string | null;
  };
  recategorizacion: {
    etiqueta: string | null;
    desde: string | null;
    hasta: string | null;
    faltanDias: number | null;
    mensaje: string | null;
    proyectada: string | null;
    /** «Riesgo de subir de categoría»: muy bajo, bajo, medio, alto… */
    riesgo: string | null;
  };
}

export interface PeriodoDeuda {
  periodo: string;
  monto: string;
  detalle: string | null;
}

export interface DatosDeuda {
  total: string | null;
  cantidad: number | null;
  periodos: PeriodoDeuda[];
}

export interface FilaSemestre {
  nombre: string;
  ingresos: string;
  gastos: string;
}

export interface SerieGrafico {
  nombre: string;
  valores: number[];
  /** Color de la serie en Acont (si se pudo leer). */
  color?: string;
  /** Pila de Chart.js: las series con la misma pila van una encima de otra. */
  pila?: string;
}

export interface DatosGrafico {
  semestres: FilaSemestre[];
  meses: string[];
  series: SerieGrafico[];
  /** Escala del eje Y tal como la dibuja Acont (si se pudo leer). */
  escala?: { tope: number; paso: number };
  /** PNG (data URL) del gráfico tal como lo dibuja Acont. */
  imagen?: string;
}

const MONTO = String.raw`\$\s*-?[\d.]+(?:,\d{1,2})?`;

function normalizar(texto: string): string {
  return texto
    .replace(/ /g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

function primero(texto: string, re: RegExp, grupo = 1): string | null {
  const m = re.exec(texto);
  return m?.[grupo]?.trim() || null;
}

/** «$ 33,30» / «$-8.039.115,90» → «$ 33,30» / «$ -8.039.115,90». */
export function limpiarMonto(m: string | null): string | null {
  if (!m) return null;
  return m.replace(/\$\s*/, '$ ').trim();
}

/** «$ 32.709.610,21» → 32709610.21 */
export function montoANumero(m: string | null): number | null {
  if (!m) return null;
  const n = parseFloat(m.replace(/[^\d,-]/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

/** Lo que hay entre un rótulo y el siguiente que aparezca (sin distinguir mayúsculas). */
function seccion(texto: string, desde: RegExp, hasta: RegExp[]): string {
  const i = texto.search(desde);
  if (i < 0) return '';
  const resto = texto.slice(i);
  let fin = resto.length;
  for (const h of hasta) {
    const j = resto.slice(1).search(h);
    if (j >= 0) fin = Math.min(fin, j + 1);
  }
  return resto.slice(0, fin);
}

/** La línea que sigue a un rótulo. */
function lineaDespues(texto: string, rotulo: RegExp): string | null {
  const lineas = texto.split('\n');
  const i = lineas.findIndex((l) => rotulo.test(l));
  return i >= 0 && i + 1 < lineas.length ? lineas[i + 1].trim() || null : null;
}

const T_PAGOS = /Pagos ARCA/i;
const T_FACT = /Facturaci[oó]n acumulada/i;
const T_RECAT = /Pr[oó]xima recategorizaci[oó]n/i;

/** Texto de la zona «Situación» (#area_exportar_reporte). */
export function leerSituacion(bruto: string): DatosSituacion {
  const texto = normalizar(bruto);
  const pagos = seccion(texto, T_PAGOS, [T_FACT, T_RECAT]);
  const fact = seccion(texto, T_FACT, [T_RECAT, T_PAGOS]);
  const recat = seccion(texto, T_RECAT, [T_PAGOS, T_FACT]);

  const cuota = new RegExp(String.raw`Cuota mensual(?: cat\.?)?\s*([A-K])?\s*\n?\s*(${MONTO})`, 'i').exec(pagos);

  // Letras sueltas de la barra de facturación (E arriba; D y F en las puntas).
  const letras = fact
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^[A-K]$/.test(l));

  const aunPuede = new RegExp(String.raw`A[uú]n se puede facturar\s*(${MONTO})[\s\S]*?l[ií]mite de la\s*cat\.?\s*([A-K])`, 'i').exec(fact);
  const dentro = /Dentro de los m[aá]rgenes de la cat\.?\s*([A-K])/i.exec(fact);
  const excedio = /Excedi[oó] el l[ií]mite de la cat\.?\s*([A-K])/i.exec(fact);
  const rango = /(\d{1,2}\s+[A-Za-zÁÉÍÓÚáéíóú]{3,})\s*\n\s*faltan\s+(\d+)\s+d[ií]as?\s*\n\s*(\d{1,2}\s+[A-Za-zÁÉÍÓÚáéíóú]{3,})/i.exec(recat);

  return {
    pagos: {
      estado: lineaDespues(pagos, /Situaci[oó]n de pago/i),
      periodosAdeudados: numero(primero(pagos, /Per[ií]odos adeudados(?: consecutivos)?:\s*(\d+)/i)),
      pendiente: limpiarMonto(primero(pagos, new RegExp(String.raw`Pendiente de pago\s*\n?\s*(${MONTO})`, 'i'))),
      categoria: cuota?.[1]?.toUpperCase() ?? null,
      cuota: limpiarMonto(cuota?.[2] ?? null),
      debito: primero(pagos, /D[eé]bito autom[aá]tico\s*\n?\s*([^\n]+)/i),
      actualizada: primero(pagos, /Actualizada\s*\n?\s*([^\n]+)/i),
    },
    facturacion: {
      etiqueta: lineaDespues(fact, /Categor[ií]a seg[uú]n facturaci[oó]n/i),
      categoria: letras[0] ?? null,
      anterior: letras[1] ?? null,
      siguiente: letras[2] ?? null,
      acumulado: limpiarMonto(primero(fact, new RegExp(String.raw`Acumulado:?\s*(${MONTO})`, 'i'))),
      aunPuede: aunPuede ? { monto: limpiarMonto(aunPuede[1])!, categoria: aunPuede[2].toUpperCase() } : null,
      excedido: excedio
        ? {
            categoria: excedio[1].toUpperCase(),
            monto: limpiarMonto(primero(fact, new RegExp(String.raw`Monto excedido\s*\n?\s*(${MONTO})`, 'i'))),
          }
        : null,
      dentro: dentro
        ? { categoria: dentro[1].toUpperCase(), queda: limpiarMonto(primero(fact, new RegExp(String.raw`queda por facturar\s*\n?\s*(${MONTO})`, 'i'))) }
        : null,
      margen365: limpiarMonto(primero(fact, new RegExp(String.raw`Margen facturaci[oó]n 365 d[ií]as\s*\n?\s*(${MONTO})`, 'i'))),
    },
    recategorizacion: {
      etiqueta: lineaDespues(recat, /An[aá]lisis orientativo/i),
      desde: rango?.[1] ?? null,
      hasta: rango?.[3] ?? null,
      faltanDias: rango ? Number(rango[2]) : null,
      mensaje: primero(recat, /(Se excedi[oó][^\n]+|No se exced[^\n]+|Se mantiene[^\n]+|Podr[ií]a[^\n]+)/i),
      riesgo: primero(recat, /Riesgo de subir de categor[ií]a\s*\n?\s*([^\n]+)/i),
      proyectada: primero(recat, /Categor[ií]a proyectada\*?\s*\n?\s*([A-K])\b/i),
    },
  };
}

/** Texto de la composición de la deuda (#mostrar_estructura_deuda). */
export function leerDeuda(bruto: string): DatosDeuda {
  const texto = normalizar(bruto);
  const periodos: PeriodoDeuda[] = [];
  const re = new RegExp(String.raw`((?:Mes|Cuota|Per[ií]odo)?\s*\d{2}\/\d{4})\s*\n?\s*(${MONTO})(?:\s*\n\s*([^\n$]*(?:Capital|Inter[eé]s)[^\n$]*))?`, 'gi');
  for (let m = re.exec(texto); m; m = re.exec(texto)) {
    periodos.push({ periodo: m[1].trim(), monto: limpiarMonto(m[2])!, detalle: m[3]?.trim() || null });
  }
  return {
    total: limpiarMonto(primero(texto, new RegExp(String.raw`Deuda total:?\s*\n?\s*(${MONTO})`, 'i'))),
    cantidad: numero(primero(texto, /Per[ií]odos adeudados:?\s*\n?\s*(\d+)/i)),
    periodos,
  };
}

/** Texto de la zona del gráfico (#area_graficos_h): la tabla de semestres. */
export function leerSemestres(bruto: string): FilaSemestre[] {
  const texto = normalizar(bruto);
  const filas: FilaSemestre[] = [];
  const re = new RegExp(String.raw`(\d\s*[º°o]\s*sem\.?\s*\d{2}|Anual)\s*\n?\s*(${MONTO})\s*\n?\s*(${MONTO})`, 'gi');
  for (let m = re.exec(texto); m; m = re.exec(texto)) {
    filas.push({ nombre: m[1].replace(/\s+/g, ' ').trim(), ingresos: limpiarMonto(m[2])!, gastos: limpiarMonto(m[3])! });
  }
  return filas;
}

function numero(t: string | null): number | null {
  return t == null ? null : Number(t);
}
