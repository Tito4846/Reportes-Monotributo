import express, { type Request, type Response } from 'express';
import { CARPETA_SALIDA_DEFAULT } from '../config';
import { gmailUsuario, guardarGmail, guardarModoPrueba, modoPrueba } from '../datos/ajustes';
import { crearBorradorCliente, crearBorradoresLote } from '../mail/gmail-borradores';
import { chromeInstalado } from '../sistema';
import { buscarActualizacion, instalarActualizacion } from '../actualizacion';
import { aplicarCorreosAcont, eliminarCliente, guardarCliente, importarClientes, leerClientes } from '../datos/clientes.store';
import { leerCorreosAcont } from '@shared/correos-acont';
import { cancelarProceso, estadoProceso, iniciarProceso, traerClientesAcont } from '../bot/automatizacion';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DATA_DIR } from '../config';
import {
  corregirInterrumpida,
  eliminarEjecucion,
  leerEjecucion,
  listarEjecuciones,
  guardarEjecucion,
  mailParaGmail,
  rutaArchivo,
} from '../datos/ejecuciones';
import { pegadoDisponible, pegarEnGmail } from '../mail/pegado';
import { readFile } from 'node:fs/promises';
import { guardarCredenciales, completarConexionGmail, desconectarGmail, estadoGmail, urlConexionGmail } from '../mail/gmail-api';
import {
  EJEMPLO_DEUDA,
  EJEMPLO_ENCABEZADO,
  EJEMPLO_GRAFICO,
  EJEMPLO_SITUACION,
  htmlDeuda,
  htmlGrafico,
  htmlSituacion,
} from '../bot/paneles';
import type { EstadoSistema, Proceso, SolicitudProceso } from '@shared/models';

export const api = express.Router();
api.use(express.json({ limit: '2mb' }));

const manejar =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) =>
    fn(req, res).catch((e: Error) => res.status(400).json({ error: e.message }));

// ---------- Estado general ----------
api.get('/estado', (_req, res) => {
  const estado: EstadoSistema = {
    chrome: chromeInstalado(),
    carpetaSalida: CARPETA_SALIDA_DEFAULT,
    cuentaGmail: gmailUsuario(),
    pegadoAutomatico: pegadoDisponible(),
  };
  res.json(estado);
});

// ---------- Actualizaciones (solo la app instalada) ----------
api.get('/actualizacion', manejar(async (req, res) => res.json(await buscarActualizacion(req.query['forzar'] === '1'))));

api.post(
  '/actualizacion/instalar',
  manejar(async (_req, res) => {
    if (estadoProceso().estado === 'corriendo') throw new Error('Hay un reporte en curso: esperá a que termine para actualizar.');
    return res.json({ version: await instalarActualizacion() });
  }),
);

// ---------- Clientes ----------
api.get('/clientes', manejar(async (_req, res) => res.json(await leerClientes())));

api.post('/clientes', manejar(async (req, res) => res.json(await guardarCliente(req.body))));

/** Varios clientes a la vez: `[{nombre, cuit, email?}]` o `{clientes: [...]}`. */
api.post(
  '/clientes/importar',
  manejar(async (req, res) => {
    const lista = Array.isArray(req.body) ? req.body : req.body?.clientes;
    return res.json(await importarClientes(lista));
  }),
);

/**
 * Entra a Acont con la cuenta del estudio, lee todos los clientes de Gestión Clientes
 * y los suma a la lista (sin duplicar por CUIT; a los que ya estaban no se les cambia el nombre).
 * Además deja todo en data/clientes-acont.json.
 */
api.post(
  '/clientes/traer-acont',
  manejar(async (req, res) => {
    const { cuitEstudio, password } = req.body ?? {};
    if (String(cuitEstudio ?? '').replace(/\D/g, '').length !== 11 || !password) {
      return res.status(400).json({ error: 'Completá el CUIT del estudio y la contraseña de Acont.' });
    }
    const deAcont = await traerClientesAcont(String(cuitEstudio), String(password));
    await writeFile(join(DATA_DIR, 'clientes-acont.json'), JSON.stringify({ clientes: deAcont }, null, 2), 'utf-8');
    const actuales = new Map((await leerClientes()).map((c) => [c.cuit, c]));
    const lista = deAcont.map((c) => {
      const previo = actuales.get(c.cuit);
      return { ...c, nombre: previo?.nombre || c.nombre, url_ficha: previo?.url_ficha || c.url_ficha, categoria: c.categoria || previo?.categoria, actividad: c.actividad || previo?.actividad };
    });
    const r = await importarClientes(lista).catch(async () => {
      // Si alguna ficha no es una dirección válida de Acont, se cargan sin ficha (el bot la busca sola).
      return importarClientes(lista.map(({ url_ficha: _u, ...c }) => ({ ...c, url_ficha: actuales.get(c.cuit)?.url_ficha })));
    });
    return res.json({ ...r, leidos: deAcont.length });
  }),
);

/** Los mails de Acont (`correos_clientes`, por id de ficha) para completar los de los clientes. */
api.post(
  '/clientes/correos-acont',
  manejar(async (req, res) => {
    const correos = leerCorreosAcont(req.body);
    if (!correos || !Object.keys(correos).length) {
      return res.status(400).json({ error: 'No se encontraron correos de Acont (correos_clientes) en lo pegado.' });
    }
    return res.json(await aplicarCorreosAcont(correos));
  }),
);

api.put(
  '/clientes/:cuit',
  manejar(async (req, res) => res.json(await guardarCliente(req.body, String(req.params['cuit'])))),
);

api.delete(
  '/clientes/:cuit',
  manejar(async (req, res) => res.json(await eliminarCliente(String(req.params['cuit'])))),
);

// ---------- Procesamiento ----------
api.get('/proceso', (_req, res) => {
  res.json(estadoProceso());
});

api.post('/proceso/cancelar', manejar(async (_req, res) => { await cancelarProceso(); return res.json(estadoProceso()); }));

api.post(
  '/proceso',
  manejar(async (req, res) => {
    const body = req.body as SolicitudProceso;
    if (!body?.cuitEstudio || !body?.password) {
      return res.status(400).json({ error: 'Completá el CUIT del estudio y la contraseña de Acont.' });
    }
    if (body.gmail?.trim()) guardarGmail(body.gmail);
    const todos = await leerClientes();
    const seleccionados = todos.filter((c) => body.cuits?.includes(c.cuit));
    if (!seleccionados.length) {
      return res.status(400).json({ error: 'Debés seleccionar al menos un cliente.' });
    }
    // En el orden en que se eligieron.
    const enOrden = body.cuits.map((c) => seleccionados.find((s) => s.cuit === c)!).filter(Boolean);
    iniciarProceso({ cuitEstudio: body.cuitEstudio, password: body.password, clientes: enOrden });
    return res.json(estadoProceso());
  }),
);

// ---------- Historial de ejecuciones ----------

/** La que está en memoria si es esa; si no, la del disco. */
async function buscarEjecucion(id: string): Promise<Proceso | null> {
  const actual = estadoProceso();
  if (actual.id === id) return actual;
  const p = await leerEjecucion(id);
  return p ? corregirInterrumpida(p) : null;
}

api.get('/ejecuciones', manejar(async (_req, res) => res.json(await listarEjecuciones(estadoProceso()))));

api.get(
  '/ejecuciones/:id',
  manejar(async (req, res) => {
    const p = await buscarEjecucion(String(req.params['id']));
    return p ? res.json(p) : res.status(404).json({ error: 'Esa ejecución no existe.' });
  }),
);

api.delete(
  '/ejecuciones/:id',
  manejar(async (req, res) => {
    const id = String(req.params['id']);
    const actual = estadoProceso();
    if (actual.id === id && actual.estado === 'corriendo') {
      return res.status(409).json({ error: 'No se puede borrar una ejecución en curso.' });
    }
    await eliminarEjecucion(id);
    return res.json(await listarEjecuciones(actual));
  }),
);

/** Descarga una captura o el .eml de un cliente de esa ejecución. */
api.get(
  '/ejecuciones/:id/archivo/:cuit/:archivo',
  manejar(async (req, res) => {
    const p = await buscarEjecucion(String(req.params['id']));
    const ruta = p && rutaArchivo(p, String(req.params['cuit']), String(req.params['archivo']));
    if (!ruta) return res.status(404).json({ error: 'Ese archivo no está.' });
    return res.sendFile(ruta, { dotfiles: 'deny' });
  }),
);

/** El mail de un cliente para verlo y subirlo a Gmail (HTML con las imágenes adentro). */
api.get(
  '/ejecuciones/:id/mail/:cuit',
  manejar(async (req, res) => {
    const p = await buscarEjecucion(String(req.params['id']));
    const mail = p && (await mailParaGmail(p, String(req.params['cuit'])));
    return mail ? res.json(mail) : res.status(404).json({ error: 'El mail de ese cliente no está.' });
  }),
);

// ---------- Gmail ----------

/**
 * Gmail API: con las credenciales de Google cargadas, cada casilla se conecta
 * una vez (permiso en tu Chrome) y los borradores se guardan solos en ella.
 */
api.get('/gmail/estado', manejar(async (_req, res) => res.json(await estadoGmail())));

/** Abre el permiso de Google para una casilla (?cuenta=… la sugiere). */
api.get(
  '/gmail/conectar',
  manejar(async (req, res) => res.redirect(await urlConexionGmail(String(req.query['cuenta'] ?? '') || gmailUsuario()))),
);

const paginaGmail = (titulo: string, texto: string, ok: boolean) => `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${titulo}</title></head>
<body style="font-family:Segoe UI,Arial,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0;background:#f4f6f9">
<div style="background:#fff;padding:28px 36px;border-radius:14px;box-shadow:0 4px 20px #0001;max-width:460px;text-align:center">
<div style="font-size:40px">${ok ? '✅' : '⚠️'}</div><h2 style="margin:8px 0;color:#1f4e85">${titulo}</h2><p style="color:#444">${texto}</p></div>
${ok ? '<script>setTimeout(()=>window.close(),2500)</script>' : ''}</body></html>`;

api.get('/gmail/callback', async (req, res) => {
  const codigo = String(req.query['code'] ?? '');
  try {
    if (!codigo) throw new Error(String(req.query['error'] ?? 'Google no devolvió el permiso.'));
    // state: la casilla que se pidió conectar (se verifica que sea esa).
    const cuenta = await completarConexionGmail(codigo, String(req.query['state'] ?? '') || undefined);
    res.type('html').send(paginaGmail('Casilla conectada', `Los borradores ya se pueden guardar en <b>${cuenta}</b>. Podés cerrar esta pestaña y volver a la app.`, true));
  } catch (e) {
    const texto = String((e as Error).message);
    // Proyecto de Google Cloud sin la Gmail API habilitada: se ofrece el enlace para habilitarla.
    const proyecto = /has not been used in project (\d+)|project[=\s](\d+).*disabled/i.exec(texto);
    if (proyecto) {
      const url = `https://console.cloud.google.com/apis/library/gmail.googleapis.com?project=${proyecto[1] ?? proyecto[2]}`;
      res.status(400).type('html').send(
        paginaGmail(
          'Falta habilitar la Gmail API',
          `En tu proyecto de Google Cloud la Gmail API está apagada.<br><br><a href="${url}" target="_blank" rel="noopener" style="display:inline-block;background:#1f4e85;color:#fff;padding:9px 16px;border-radius:8px;text-decoration:none">Habilitar la Gmail API</a><br><br>Tocá «Habilitar», esperá 2 o 3 minutos y en la app volvé a tocar «Conectar».`,
          false,
        ),
      );
      return;
    }
    const msg = texto.replace(/[<>&]/g, '');
    res.status(400).type('html').send(paginaGmail('No se pudo conectar', `${msg}<br><br>Volvé a la app y tocá «Conectar» de nuevo.`, false));
  }
});

api.post('/gmail/credenciales', manejar(async (req, res) => { await guardarCredenciales(req.body); return res.json(await estadoGmail()); }));

/** Guarda la casilla donde quedan los borradores (Nuevo reporte / Ejecuciones). */
api.put('/gmail/cuenta', manejar(async (req, res) => { guardarGmail(String(req.body?.gmail ?? '')); return res.json({ cuenta: gmailUsuario() }); }));

/** Quita el permiso de una casilla (body.cuenta). */
api.post('/gmail/desconectar', manejar(async (req, res) => { await desconectarGmail(String(req.body?.cuenta ?? '') || undefined); return res.json(await estadoGmail()); }));

/** Modo prueba: los borradores van «Para» la casilla del operador. */
api.get('/gmail/prueba', (_req, res) => { res.json({ activo: modoPrueba() }); });
api.put('/gmail/prueba', manejar(async (req, res) => { guardarModoPrueba(req.body?.activo === true); return res.json({ activo: modoPrueba() }); }));

/**
 * Lote: crea los borradores de los clientes indicados (body.cuits; si no, todos
 * los que tienen reporte). Devuelve el resumen: casilla, «De», draft_id y errores.
 */
api.post(
  '/ejecuciones/:id/borradores',
  manejar(async (req, res) => {
    const p = await buscarEjecucion(String(req.params['id']));
    if (!p) return res.status(404).json({ error: 'Esa ejecución no existe.' });
    if (estadoProceso().id === p.id && estadoProceso().estado === 'corriendo') throw new Error('El reporte sigue corriendo: esperá a que termine.');
    const pedidos: unknown = req.body?.cuits;
    const cuits = Array.isArray(pedidos) ? pedidos.map(String) : p.resultados.filter((r) => r.ok).map((r) => r.cuit);
    const resumen = await crearBorradoresLote(p, cuits);
    p.borradores = resumen;
    await guardarEjecucion(p);
    return res.json(resumen);
  }),
);

/** Guarda el mail del cliente como borrador en la casilla elegida (API de Gmail, sin abrir nada). */
api.post(
  '/ejecuciones/:id/borrador/:cuit',
  manejar(async (req, res) => {
    const p = await buscarEjecucion(String(req.params['id']));
    const r = p?.resultados.find((x) => x.cuit === String(req.params['cuit']));
    if (!p || !r) return res.status(404).json({ error: 'El mail de ese cliente no está.' });
    const borrador = await crearBorradorCliente(p, r.cuit);
    // Queda anotado en el historial (si la ejecución no sigue corriendo).
    r.borrador = borrador;
    if (estadoProceso().id !== p.id || estadoProceso().estado !== 'corriendo') await guardarEjecucion(p);
    return res.json(borrador);
  }),
);

/**
 * Aprieta Ctrl+V en Gmail cuando se abre (el mail ya está copiado). Solo con
 * el pedido hecho desde esta misma PC: en otra no hay teclado que apretar.
 */
api.post('/mail/pegar', (req, res) => {
  const ip = req.socket.remoteAddress ?? '';
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip)) {
    res.status(403).json({ error: 'El pegado automático solo funciona desde esta PC.' });
    return;
  }
  if (!pegarEnGmail()) {
    res.status(409).json({ error: 'El pegado automático solo funciona en Windows.' });
    return;
  }
  res.status(202).json({ ok: true });
});

// ---------- Paneles del reporte ----------

/** Vista previa de los paneles propios con datos de ejemplo: /api/paneles/ejemplo/situacion|deuda|grafico */
api.get('/paneles/ejemplo/:panel', (req, res) => {
  const panel = String(req.params['panel']);
  const html =
    panel === 'situacion'
      ? htmlSituacion(EJEMPLO_SITUACION, EJEMPLO_ENCABEZADO)
      : panel === 'deuda'
        ? htmlDeuda(EJEMPLO_DEUDA, EJEMPLO_ENCABEZADO)
        : panel === 'grafico'
          ? htmlGrafico(EJEMPLO_GRAFICO, EJEMPLO_ENCABEZADO)
          : null;
  if (!html) {
    res.status(404).json({ error: 'Panel desconocido: situacion, deuda o grafico.' });
    return;
  }
  res.type('html').send(html);
});
