import { HttpErrorResponse } from '@angular/common/http';

/** Un problema contado para quien usa la app: qué pasó y qué hacer. */
export interface Explicacion {
  titulo: string;
  detalle: string;
}

interface Regla {
  si: RegExp;
  titulo: string;
  detalle: string | ((m: RegExpMatchArray, texto: string) => string);
}

/** De lo más específico a lo más general. */
const REGLAS: Regla[] = [
  {
    si: /gmail api has not been used|gmail api.*disabled|accessNotConfigured/i,
    titulo: 'Falta habilitar la Gmail API',
    detalle: 'En tu proyecto de Google Cloud, entrá a «APIs y servicios › Biblioteca», buscá «Gmail API» y tocá «Habilitar». Esperá 2 o 3 minutos y volvé a intentar.',
  },
  {
    si: /sesi[óo]n iniciada en (\S+?), pero debe ser (\S+?)\./i,
    titulo: 'Esa no es la casilla elegida',
    detalle: (m) => `Google dio permiso con ${m[1]}, pero tiene que ser ${m[2]}. Tocá «Conectar» y en Google elegí ${m[2]}.`,
  },
  {
    si: /la casilla (\S+) no est[áa] conectada/i,
    titulo: 'Falta conectar la casilla',
    detalle: (m) => `Tocá «Conectar» (arriba de los resultados) y en Google tocá «Permitir» para ${m[1]}.`,
  },
  {
    si: /gmail no se abri[óo](?: con ([^\s.]+@[^\s]+?))?\./i,
    titulo: 'Gmail no se abrió',
    detalle: (m) =>
      `Revisá que ${m[1] ?? 'la casilla elegida'} esté abierta en tu Chrome (si te pide entrar, hacelo en esa ventana) y volvé a tocar «Subir a Gmail».`,
  },
  {
    si: /cambiaste de ventana mientras se guardaba/i,
    titulo: 'Cambiaste de ventana',
    detalle: 'Mientras se arma el borrador no uses el teclado ni el mouse. Revisá ese borrador en Gmail y cerrá su ventana a mano.',
  },
  {
    si: /hay que entrar a ([^\s:]+)/i,
    titulo: 'Iniciá sesión en Gmail',
    detalle: (m) =>
      `Se abrió una ventana de Chrome para entrar a ${m[1] === 'tu' ? 'tu cuenta de Google' : m[1]}. Iniciá sesión ahí, cerrá esa ventana y volvé a tocar «Subir a Gmail».`,
  },
  {
    si: /todav[ií]a est[áa] abierta la ventana de chrome para iniciar sesi[óo]n|cerr[áa] la ventana de chrome para iniciar sesi[óo]n/i,
    titulo: 'Cerrá la ventana de inicio de sesión',
    detalle: 'Cuando termines de entrar a tu cuenta de Google, cerrá esa ventana de Chrome y volvé a intentar.',
  },
  {
    si: /no acept[óo] el cuit o la contrase|contrase[ñn]a.*incorrect|usuario.*incorrect/i,
    titulo: 'Usuario o contraseña incorrectos',
    detalle: 'Acont no aceptó el CUIT del estudio o la contraseña. Revisalos y volvé a intentar.',
  },
  {
    si: /complet[áa] el cuit del estudio/i,
    titulo: 'Faltan datos de acceso',
    detalle: 'Completá el CUIT del estudio y la contraseña de Acont.',
  },
  {
    si: /seleccionar al menos un cliente|no hay clientes para/i,
    titulo: 'No elegiste clientes',
    detalle: 'Sumá al menos un cliente a la lista antes de generar.',
  },
  {
    si: /ya hay un (procesamiento|reporte) en curso|ejecuci[óo]n en curso/i,
    titulo: 'Ya hay un reporte generándose',
    detalle: 'Esperá a que termine el que está en curso.',
  },
  {
    si: /no encontr[ée].*(cliente|ficha|gesti[óo]n)|busqu[ée] por cuit/i,
    titulo: 'No se encontró al cliente en Acont',
    detalle: 'Revisá que el CUIT esté bien cargado en Clientes y que el cliente exista en Acont.',
  },
  {
    si: /no pude entrar a .?gesti[óo]n clientes|no abri[óo] su ficha|composici[óo]n deuda/i,
    titulo: 'Acont no mostró la pantalla esperada',
    detalle: 'Puede que Acont esté lento o haya cambiado. Volvé a intentar en unos minutos.',
  },
  {
    si: /executable doesn'?t exist|chrome.*(no|not).*(instal|found|encontr)|falta google chrome/i,
    titulo: 'Falta Google Chrome',
    detalle: 'Instalá Google Chrome en esta computadora y volvé a intentar.',
  },
  {
    si: /target.*closed|browser has been closed|context.*closed|page.*closed|se cerr[óo] (el navegador|chrome)/i,
    titulo: 'Se cerró la ventana de Chrome',
    detalle: 'No cierres la ventana de Chrome mientras se generan los reportes. Volvé a intentar.',
  },
  {
    si: /timeout|timed out|net::|err_(internet|name|connection|network|timed)/i,
    titulo: 'Acont tardó demasiado en responder',
    detalle: 'Revisá la conexión a internet y volvé a intentar.',
  },
  {
    si: /unexpected token|unexpected end|is not valid json|syntaxerror|json/i,
    titulo: 'El texto pegado no tiene el formato correcto',
    detalle: 'Copiá de nuevo la lista completa, sin cortarla, y pegala otra vez.',
  },
  {
    si: /ya existe un cliente con cuit/i,
    titulo: 'Ese cliente ya está cargado',
    detalle: 'Ya hay un cliente con ese CUIT en la lista.',
  },
  {
    si: /tiene que tener 11 d[íi]gitos/i,
    titulo: 'CUIT incompleto',
    detalle: 'El CUIT tiene que tener 11 números.',
  },
  {
    si: /esa ejecuci[óo]n no existe|ese archivo no est[áa]|el mail de ese cliente no est[áa]/i,
    titulo: 'No se encontró lo que buscabas',
    detalle: 'Puede que se haya borrado. Actualizá la página.',
  },
];

/** Señales de un mensaje pensado para programadores, no para el usuario. */
const TECNICO = /is not defined|undefined|null|cannot read|stack|\bat \w+ \(|locator|selector|waiting for|evaluate|exception|errno|ECONN|status code|=>|\{|\}|https?:\/\//i;

export function explicar(error: unknown): Explicacion {
  if (error instanceof HttpErrorResponse && error.status === 0) {
    return {
      titulo: 'Se perdió la conexión con la aplicación',
      detalle: 'La aplicación se cerró o se está reiniciando. Esperá unos segundos y volvé a intentar.',
    };
  }
  const texto = textoDe(error).trim();
  for (const r of REGLAS) {
    const m = texto.match(r.si);
    if (m) return { titulo: r.titulo, detalle: typeof r.detalle === 'string' ? r.detalle : r.detalle(m, texto) };
  }
  if (!texto || TECNICO.test(texto) || texto.length > 180) {
    return {
      titulo: 'Ocurrió un problema inesperado',
      detalle: 'Volvé a intentar. Si vuelve a pasar, avisá a quien te dio la aplicación.',
    };
  }
  return { titulo: 'No se pudo completar', detalle: texto };
}

function textoDe(e: unknown): string {
  if (e instanceof HttpErrorResponse) return e.error?.error ?? e.message ?? '';
  if (e instanceof Error) return e.message;
  return typeof e === 'string' ? e : '';
}
