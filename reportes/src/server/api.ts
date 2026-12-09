import express, { type Request, type Response } from 'express';
import { CARPETA_SALIDA_DEFAULT, EMAIL_ESTUDIO } from './config';
import { chromeInstalado } from './sistema';
import { eliminarCliente, guardarCliente, importarClientes, leerClientes } from './clientes.store';
import { estadoProceso, iniciarProceso } from './automatizacion';
import {
  corregirInterrumpida,
  eliminarEjecucion,
  leerEjecucion,
  listarEjecuciones,
  mailParaGmail,
  rutaArchivo,
} from './ejecuciones';
import { pegadoDisponible, pegarEnGmail } from './pegado';
import type { EstadoSistema, Proceso, SolicitudProceso } from '../app/core/models';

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
    cuentaGmail: EMAIL_ESTUDIO,
    pegadoAutomatico: pegadoDisponible(),
  };
  res.json(estado);
});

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

api.post(
  '/proceso',
  manejar(async (req, res) => {
    const body = req.body as SolicitudProceso;
    if (!body?.cuitEstudio || !body?.password) {
      return res.status(400).json({ error: 'Completá el CUIT del estudio y la contraseña de Acont.' });
    }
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
