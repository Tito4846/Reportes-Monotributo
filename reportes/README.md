# Reportes Monotributo (Angular)

Port a Angular + Node del script `ReMono.py`. El frontend Angular reemplaza la
interfaz de customtkinter, y el servidor Express (el del SSR de Angular) hace lo
que hacía Python: abre Chrome con Playwright, entra a Acont, saca las capturas
de cada cliente y arma el mail del reporte.

## Cómo trabaja el bot

1. Entra a Acont con el CUIT y la contraseña del estudio (no se guardan).
2. Para cada cliente busca su ficha **por CUIT** en el listado de clientes del
   estudio. La primera vez que la encuentra la guarda en `clientes.json`, así
   las siguientes ejecuciones van directo.
3. Saca las capturas (estado, gráfico y deuda si tiene) y arma el mail como
   `reporte.eml`: Outlook lo abre como borrador listo para revisar y enviar.

Todo queda en `data/salida/<cliente>/` y se puede descargar desde la tabla de
resultados de la app.

## Estructura

- `src/app/`: frontend (Generar reportes, Clientes).
- `src/server/`: API en `/api` (clientes, automatización).
  - `automatizacion.ts`: login, búsqueda de la ficha y `proceso_cliente` (Playwright).
  - `correo.ts`: arma el mail HTML con imágenes inline (.eml).
- `data/` (no se sube a git): `clientes.json`, `Perfil_Bot/` y `salida/`.

## Primer uso

1. `npm install`
2. `npm start` y abrí http://localhost:4200
3. En **Clientes**, cargá cada cliente con nombre y CUIT (el mail es opcional),
   o pegá tu `clientes.json` anterior en «Cargar desde JSON».

Hace falta Google Chrome instalado (se usa `channel: 'chrome'`, igual que en
Python); si falta, la app lo avisa.

## Producción local

```bash
npm run build
npm run serve:ssr:reportes   # http://localhost:4000
```

Variables opcionales: `PORT`, `DATA_DIR`, `EMAIL_ESTUDIO`, `EMAIL_CC`,
`ACONT_SITIO` (por defecto `https://acont.com.ar`), `ACONT_APP` (por defecto
`https://www.acont.app`, donde están el login de estudios y las fichas) y
`ACONT_URL_CLIENTES` (el listado donde se busca la ficha; por defecto
`<ACONT_APP>/estudio/clientes/`).

## Estilo

El frontend usa el mismo sistema de diseño que Control de Facturas
(control-fct): Tailwind 4, tema claro, encabezado azul con pestañas y las
clases `mf-*` / `cf-*` / `cl-*` en `src/styles.css`.
