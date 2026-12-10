# Reportes Monotributo

Port a Angular + Node del script `ReMono.py`. El **frontend** (Angular) es la
interfaz; el **backend** (Express + Playwright) hace lo que hacía Python: abre
Chrome, entra a Acont, saca las capturas de cada cliente y arma el mail.

## Estructura

```
├── frontend/          App de Angular (interfaz)
│   └── src/app/
│       ├── core/      Servicios (API, estado), Gmail y CUIT
│       ├── ui/        Piezas visuales reutilizables (íconos, avatar, encabezado)
│       └── features/  Pantallas: nuevo reporte, ejecuciones, clientes
├── backend/           API en /api (Express)
│   ├── src/
│   │   ├── main.ts    Arranque del servidor
│   │   ├── config.ts  Rutas de datos, puertos y variables
│   │   ├── rutas/     Endpoints de la API
│   │   ├── bot/       Automatización de Acont (Playwright), lectura de fichas, paneles
│   │   ├── datos/     Clientes e historial de ejecuciones (archivos JSON)
│   │   └── mail/      Armado del .eml y pegado automático en Gmail
│   └── data/          Datos locales (no se suben a git)
└── shared/            Modelos y utilidades que usan los dos
```

## Uso

```bash
npm install      # una sola vez, desde esta carpeta
npm run dev      # levanta backend (:4000) y frontend (:4200)
```

Abrí http://localhost:4200. Hace falta Google Chrome instalado (el bot lo usa).

1. En **Clientes**, cargá cada cliente (nombre y CUIT) o usá **Importar JSON**
   para pegar tu `clientes.json` anterior.
2. En **Nuevo reporte**, elegí los clientes, poné el CUIT y la contraseña del
   estudio (no se guarda) y tocá **Generar reportes**.
3. En **Ejecuciones** seguís el avance, ves los resultados y subís cada mail a Gmail.

## Cómo trabaja el bot

1. Entra a Acont con el CUIT y la contraseña del estudio.
2. Busca la ficha de cada cliente **por CUIT** en el listado del estudio; la
   primera vez que la encuentra la guarda, así las siguientes van directo.
3. Saca las capturas (estado, gráfico y deuda si tiene) y arma el mail
   (`reporte.eml`). Todo queda en `backend/data/salida/`.

## Producción local

```bash
npm run build    # compila el frontend
npm start        # el backend sirve la API y la app en http://localhost:4000
```

## Otros comandos

- `npm test`: tests del backend y del frontend.
- `npm run typecheck`: revisa los tipos del backend.

Variables opcionales del backend: `API_PORT` (4000), `DATA_DIR`,
`EMAIL_ESTUDIO`, `EMAIL_CC`, `ACONT_SITIO`, `ACONT_APP`, `ACONT_URL_CLIENTES`.
