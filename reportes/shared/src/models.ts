/** Modelos compartidos entre el frontend (Angular) y el backend (Express). */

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
  /**
   * Letra de la categoría del monotributo (A a K). No se carga a mano: la
   * guarda el bot cada vez que la lee en la ficha de Acont.
   */
  categoria?: string;
  /** Tipo de actividad según Acont: «Servicios» o venta de bienes. También la guarda el bot. */
  actividad?: string;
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
  /** Borrador creado en Gmail (API) o el motivo por el que no se pudo. */
  borrador?: BorradorGmail;
  error?: string;
}

/** Borrador de Gmail del mail de un cliente (users.drafts.create). */
export interface BorradorGmail {
  /** draft_id que devuelve Gmail ('' si falló). */
  id: string;
  /** Casilla en cuyos «Borradores» quedó. */
  casilla: string;
  url?: string;
  /** Modo prueba: «Para» fue la casilla del operador, no el cliente. */
  prueba?: boolean;
  /** «De» del borrador. */
  remitente?: string;
  /** true: salió De el alias del grupo; false: fallback a la casilla del operador. */
  grupoActivo?: boolean;
  cuando: string;
  /** Si no se pudo crear, por qué. */
  error?: string;
}

export type EstadoProceso = 'inactivo' | 'corriendo' | 'terminado' | 'error' | 'cancelado';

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
  /** Resumen de los borradores de Gmail creados para esta ejecución. */
  borradores?: ResumenBorradores;
}

/** Resumen de un lote de borradores de Gmail. */
export interface ResumenBorradores {
  /** Casilla autenticada donde quedaron los borradores. */
  cuenta: string;
  /** «De» usado. */
  remitente: string;
  /** true: alias del grupo activo; false: fallback a la casilla del operador. */
  grupoActivo: boolean;
  prueba: boolean;
  /** Advertencia (p. ej. falta el alias del grupo en «Enviar como»). */
  aviso?: string;
  creados: { cuit: string; nombre: string; draftId: string }[];
  errores: { cuit: string; nombre: string; error: string }[];
}

export interface SolicitudProceso {
  cuitEstudio: string;
  password: string;
  cuits: string[];
  /** Gmail del usuario: remitente y cuenta de los borradores. */
  gmail?: string;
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

/** Resultado de completar los mails con los correos de Acont. */
export interface ResultadoCorreosAcont {
  /** Cuántos correos llegaron. */
  recibidos: number;
  /** Clientes a los que se les cargó el mail. */
  asignados: string[];
  /** Clientes cuyo mail en Acont es el del estudio (se dejan sin mail propio). */
  soloEstudio: number;
  /** Correos de fichas que todavía no están en la lista (se usan al traerlas de Acont). */
  sinCliente: number;
  lista: Cliente[];
}
