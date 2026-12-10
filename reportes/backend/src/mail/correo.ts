import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';

/**
 * Armado del correo MIME (multipart/related) con imágenes inline, como en el
 * script original. Se guarda como reporte.eml en la carpeta del cliente: Outlook
 * lo abre como borrador listo para revisar y enviar (por el encabezado X-Unsent).
 */

export interface DatosCorreo {
  nombreCliente: string;
  facturado: string;
  categoria: string;
  limite: string;
  riesgo: string;
  textoMargen: string;
  deuda: string | null;
  /** Se pudo capturar el detalle de la deuda (si no, solo se menciona el importe). */
  conImagenDeuda: boolean;
  /** false si el gráfico no quedó en «Anual» + «Por Fecha»: el mail va sin él. */
  conImagenGrafico?: boolean;
}

export interface ImagenInline {
  contenido: Buffer;
  ruta: string;
  cid: string;
}

const MESES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

export function mesEspanol(fecha = new Date()): string {
  return MESES[fecha.getMonth()];
}

export function nuevosCids() {
  const id = randomUUID().replace(/-/g, '');
  return { estado: `estado_${id}`, grafico: `grafico_${id}`, deuda: `deuda_${id}` };
}

function escapar(texto: string): string {
  return texto
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Los datos que Acont no mostró quedan como «[Riesgo no definido]»: esos no van al mail. */
function definido(v: string | null | undefined): v is string {
  return !!v && !/^\[.*\]$/.test(v.trim());
}

export function armarHtml(d: DatosCorreo, cids: ReturnType<typeof nuevosCids>): string {
  let html = `
    <html>
      <body style="font-family: Arial, sans-serif; font-size: 14px;">
        <p>Estimado/a ${escapar(d.nombreCliente)}, buenas tardes.</p>
        <p>Nos ponemos en contacto con usted para informarle sobre su situación actual frente al Monotributo.</p>

        <p>Desde el 1 de enero de 2026, usted ha facturado un total de <strong>${escapar(d.facturado)}</strong>. ${
          definido(d.limite)
            ? `Considerando que su categoría actual es la <strong>${escapar(d.categoria)}</strong>, con un límite anual de facturación de <strong>${escapar(d.limite)}</strong>, ${
                definido(d.riesgo)
                  ? `estimamos que existe un riesgo <strong>${escapar(d.riesgo)}</strong> de recategorización en el próximo periodo que inicia en febrero de 2027.`
                  : 'le detallamos a continuación su situación.'
              }`
            : `Su categoría actual es la <strong>${escapar(d.categoria)}</strong>.${
                definido(d.riesgo)
                  ? ` Estimamos que existe un riesgo <strong>${escapar(d.riesgo)}</strong> de recategorización en el próximo periodo que inicia en febrero de 2027.`
                  : ''
              }`
        }</p>
  `;

  if (d.textoMargen) html += `<p>${d.textoMargen}</p>`;

  html += `
        <br>
        <img src="cid:${cids.estado}" style="display: block; width: 100%; max-width: 1100px; height: auto;">
  `;
  if (d.conImagenGrafico !== false) {
    html += `
        <br>
        <img src="cid:${cids.grafico}" style="display: block; width: 100%; max-width: 1100px; height: auto;">
  `;
  }

  if (d.deuda && d.conImagenDeuda) {
    html += `
        <br><p>Adicionalmente, le informamos que registra una deuda de <strong>${escapar(d.deuda)}</strong> correspondiente a los períodos detallados a continuación:</p>
        <img src="cid:${cids.deuda}" style="display: block; width: 100%; max-width: 1100px; height: auto;">
    `;
  } else if (d.deuda) {
    html += `
        <br><p>Adicionalmente, le informamos que registra una deuda de <strong>${escapar(d.deuda)}</strong>.</p>
    `;
  }

  html += '<br><br><p>Saludos cordiales.</p></body></html>';
  return html;
}

function encabezadoUtf8(texto: string): string {
  return `=?UTF-8?B?${Buffer.from(texto, 'utf-8').toString('base64')}?=`;
}

function base64EnLineas(buf: Buffer): string {
  return buf.toString('base64').replace(/.{1,76}/g, '$&\r\n');
}

/** Devuelve el mensaje completo (.eml). */
export function armarEml(opts: {
  de: string;
  para: string;
  cc: string;
  asunto: string;
  html: string;
  imagenes: ImagenInline[];
}): string {
  const limRelated = `rel_${randomUUID()}`;
  const limAlt = `alt_${randomUUID()}`;
  const partes: string[] = [];

  partes.push(
    'X-Unsent: 1',
    `Date: ${new Date().toUTCString()}`,
    ...(opts.de ? [`From: ${opts.de}`] : []),
    `To: ${opts.para}`,
    ...(opts.cc ? [`Cc: ${opts.cc}`] : []),
    `Subject: ${encabezadoUtf8(opts.asunto)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/related; boundary="${limRelated}"`,
    '',
    `--${limRelated}`,
    `Content-Type: multipart/alternative; boundary="${limAlt}"`,
    '',
    `--${limAlt}`,
    'Content-Type: text/html; charset="utf-8"',
    'Content-Transfer-Encoding: base64',
    '',
    base64EnLineas(Buffer.from(opts.html, 'utf-8')),
    `--${limAlt}--`,
  );

  for (const img of opts.imagenes) {
    const nombre = basename(img.ruta);
    partes.push(
      `--${limRelated}`,
      'Content-Type: image/png',
      'Content-Transfer-Encoding: base64',
      `Content-ID: <${img.cid}>`,
      `X-Attachment-Id: ${img.cid}`,
      `Content-Disposition: inline; filename="${nombre}"`,
      '',
      base64EnLineas(img.contenido),
    );
  }
  partes.push(`--${limRelated}--`, '');

  return partes.join('\r\n');
}
