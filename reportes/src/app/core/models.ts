/** Modelos compartidos entre el frontend Angular y la API del servidor. */

export interface Cliente {
  cuit: string;
  nombre: string;
  /** Opcional: si falta, el mail se arma para el estudio. */
  email?: string;
  /**
   * Ficha del cliente en Acont. No se carga a mano: el bot la busca por CUIT
   * en el listado de clientes la primera vez y la guarda acá.
   */
  url_ficha?: string;
}

export interface EstadoSistema {
  /** Google Chrome instalado en la PC donde corre el servidor. */
  chrome: boolean;
  /** Donde se guardan las capturas (una subcarpeta por cliente). */
  carpetaSalida: string;
  /** Cuenta con la que se redacta en Gmail (`authuser`): la del estudio. */
  cuentaGmail: string;
  /** El servidor corre en esta PC con Windows: aprieta Ctrl+V en Gmail solo. */
  pegadoAutomatico: boolean;
}

export type ArchivoReporte = 'estado' | 'grafico' | 'deuda' | 'mail';

export interface ResultadoCliente {
  cuit: string;
  nombre: string;
  ok: boolean;
  carpeta?: string;
  facturado?: string;
  categoria?: string;
  limite?: string;
  riesgo?: string;
  deuda?: string | null;
  /** Archivos generados en la carpeta del cliente. */
  archivos?: ArchivoReporte[];
  /** Pasos que no salieron pero no impidieron el reporte (ej. la captura de la deuda). */
  avisos?: string[];
  /** A quién va el mail y con qué asunto. */
  mail?: { para: string; asunto: string };
  error?: string;
}

export type EstadoProceso = 'inactivo' | 'corriendo' | 'terminado' | 'error';

export interface Proceso {
  /** Id de la ejecución (fecha y hora); null si todavía no hubo ninguna. */
  id: string | null;
  estado: EstadoProceso;
  total: number;
  procesados: number;
  actual: string | null;
  log: string[];
  resultados: ResultadoCliente[];
  inicio: string | null;
  fin: string | null;
}

export interface SolicitudProceso {
  cuitEstudio: string;
  password: string;
  cuits: string[];
}

export interface ResultadoImportacion {
  agregados: string[];
  actualizados: string[];
  lista: Cliente[];
}

/** Una ejecución del historial, sin el registro ni los detalles. */
export interface ResumenEjecucion {
  id: string;
  estado: EstadoProceso;
  inicio: string | null;
  fin: string | null;
  total: number;
  listos: number;
  conError: number;
  clientes: { cuit: string; nombre: string; ok: boolean }[];
}

/** El mail de un cliente listo para pegar en Gmail. */
export interface MailParaGmail {
  /** Cuenta con la que se redacta (`authuser`). */
  cuenta: string;
  para: string;
  cc: string;
  asunto: string;
  /** HTML con las imágenes adentro (data:). */
  html: string;
  /** Respaldo en texto plano. */
  texto: string;
}
