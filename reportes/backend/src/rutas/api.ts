import express, { type Request, type Response } from 'express';
import { CARPETA_SALIDA_DEFAULT } from '../config';
import { gmailUsuario, guardarGmail } from '../datos/ajustes';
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
  mailParaGmail,
  rutaArchivo,
} from '../datos/ejecuciones';
import { pegadoDisponible, pegarEnGmail } from '../mail/pegado';
import { readFile } from 'node:fs/promises';
import { crearBorradorConChrome } from '../mail/gmail-chrome';
import { guardarCredenciales, completarConexionGmail, crearBorrador, desconectarGmail, estadoGmail, urlConexionGmail } from '../mail/gmail-api';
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

/** Gmail API: si hay credenciales y la cuenta está conectada, el mail sube como borrador. */
api.get('/gmail/estado', manejar(async (_req, res) => res.json(await estadoGmail())));

api.get(
  '/gmail/conectar',
  manejar(async (_req, res) => res.redirect(await urlConexionGmail(gmailUsuario()))),
);

api.get('/gmail/callback', async (req, res) => {
  const codigo = String(req.query['code'] ?? '');
  try {
    if (!codigo) throw new Error(String(req.query['error'] ?? 'Google no devolvió el código.'));
    await completarConexionGmail(codigo);
    res.type('html').send('<p style="font-family:sans-serif">Gmail conectado. Ya podés cerrar esta pestaña.</p><script>setTimeout(()=>window.close(),1500)</script>');
  } catch (e) {
    res.status(400).type('text').send(`No se pudo conectar Gmail: ${(e as Error).message}`);
  }
});

api.post('/gmail/credenciales', manejar(async (req, res) => { await guardarCredenciales(req.body); return res.json({ ok: true }); }));

/** Guarda el Gmail del usuario (desde Nuevo reporte). */
api.put('/gmail/cuenta', manejar(async (req, res) => { guardarGmail(String(req.body?.gmail ?? '')); return res.json({ cuenta: gmailUsuario() }); }));

api.post('/gmail/desconectar', manejar(async (_req, res) => { await desconectarGmail(); return res.json(await estadoGmail()); }));

/** Sube el reporte.eml del cliente a Borradores de Gmail. */
api.post(
  '/ejecuciones/:id/borrador/:cuit',
  manejar(async (req, res) => {
    const p = await buscarEjecucion(String(req.params['id']));
    const cuit = String(req.params['cuit']);
    // Con la Gmail API conectada se usa la API; si no, el Chrome del bot (sin configurar nada).
    if ((await estadoGmail()).conectado) {
      const ruta = p && rutaArchivo(p, cuit, 'mail');
      if (!ruta) return res.status(404).json({ error: 'El mail de ese cliente no está.' });
      return res.json(await crearBorrador(await readFile(ruta, 'utf-8')));
    }
    const mail = p && (await mailParaGmail(p, cuit));
    if (!mail) return res.status(404).json({ error: 'El mail de ese cliente no está.' });
    await crearBorradorConChrome(mail, () => estadoProceso().estado === 'corriendo');
    return res.json({ id: '', url: '' });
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
