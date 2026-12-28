# cuotero-api

Backend REST de **Cuotero** (cobranza por cuotas de Comercial "Flores", Carabayllo). Un solo usuario: el dueño.
Textos al usuario en español (Perú). Moneda S/. Zona horaria America/Lima.

## Stack
- JavaScript (ESM). **No TypeScript** en el código propio (el cliente generado por Prisma es .ts y lo empaqueta wrangler).
- Hono en Cloudflare Workers (`nodejs_compat`), Prisma 7 (`prisma-client`, runtime `cloudflare`) + `@prisma/adapter-pg` + Hyperdrive → Postgres de Supabase.
- Zod 4 (locale es) para validar entradas. Pruebas con `node --test`.

## Comandos
- `npm test` — pruebas (lógica pura + rutas con repositorio en memoria; no necesita BD).
- `npm run dev` — `wrangler dev` en :8787 (usa `.dev.vars` y `localConnectionString` de Hyperdrive).
- `npm run db:push` → `npm run db:rls` → `npm run db:seed` — esquema, RLS y datos de ejemplo (lee `DIRECT_URL` de `.env`).
- `npm run db:restaurar -- archivo.json [--reemplazar]` — restaura una copia de seguridad en la base de `DIRECT_URL` (en una transacción).
- `npm run deploy` — despliegue a Workers.

## Estructura
- `src/lib/` — lógica pura SIN Hono ni Prisma: `fechas.js`, `cobranza.js` (Apéndice D, no cambiar sin pruebas), `operaciones.js` (reglas de pagos/seguimientos/pedidos), `mapeo.js`, `validacion.js`, `errores.js`.
- `src/app.js` — rutas Hono. Recibe por inyección `repo`, `verificarToken`, `storage`, `hoy` → se prueba sin infraestructura.
- `src/repos/prisma.js` (producción) y `src/repos/memoria.js` (pruebas) tienen la MISMA interfaz; si cambias una, cambia la otra.
- `src/index.js` — entrada del Worker (`fetch` + `scheduled`: copia de seguridad diaria, cron en `wrangler.jsonc`). `src/auth.js` (Supabase Auth + OWNER_EMAIL), `src/storage.js` (URLs firmadas; `copias` = bucket privado de copias, se crea solo si falta).
- `prisma/` — `schema.prisma`, `rls.sql`, `seed.js`. `supabase/storage.sql` — bucket privado.

## Reglas (de la especificación)
- Fechas como texto `YYYY-MM-DD` de punta a punta; "hoy" siempre `hoyLima()`, nunca la hora del servidor.
- El saldo **nunca se guarda**: `(saldoInicial ó precioTotal − inicial) + Σagregados − Σpagos`.
- Pago de monto libre: > 0 y ≤ saldo; `menorACuota` es solo informativo; saldo 0 ⇒ `PAGADA`; borrar/corregir pago recalcula `PAGADA`/`ACTIVA` (`RECOGIDA` es manual y no cambia sola).
  Además el saldo no puede quedar negativo en **ningún momento** de la línea de tiempo (`primerSaldoNegativo`): no se acepta
  un pago con fecha anterior a un agregado si ese día no debía tanto, ni quitar un agregado a cuenta del cual ya se pagó.
- `inicial` = lo que dejó al llevarse (se resta al arrancar); `precioContado` es **solo referencia** (no entra en ningún cálculo).
  No hay ventas al contado: si la inicial cubre todo, 400 "no tiene saldo por cobrar".
- Al registrar un pago se guarda `cobroAtendido` (calendario pendiente con los pagos hasta esa fecha).
- Promesa vigente = último seguimiento si es `PROMETIO_PAGO` y no hay pago con fecha ≥ la del seguimiento.
- `/cobranza/hoy` devuelve `atrasados`, `tocaHoy`, `promesasHoy` y `proximasPromesas` (promesa vigente con fecha futura). Cada pedido trae `aviso` (`estadoAviso`: último seguimiento sin pago posterior: `NO_RESPONDIO`, `SIN_FECHA`, `PROMESA`, `PROMESA_INCUMPLIDA` o null).
- Catálogo (`/productos`): se archiva (`activo: false`), nunca se borra; nombre único entre los activos (409).
- Pedido con líneas: `POST/PATCH /ventas` con `detalles: [{ productoId?, descripcion?, cantidad, precioUnitario }]`. El `articulo` se arma solo (`resumenDetalles`); `PATCH` con `detalles` reemplaza todas las líneas. Pedidos sin líneas siguen con `articulo` de texto. Los pagos y la cobranza son del pedido completo, no de cada línea.
  Con líneas, `precioTotal` = **suma de las líneas** (400 si no coincide). En `PATCH` con `detalles` sin `precioTotal`, el total
  pasa a ser la nueva suma; mandar el mismo total de antes junto con otros cambios se acepta (pedidos antiguos que no cuadraban).
- Stock (fase 1 = solo catálogo y líneas): aún no hay movimientos ni stock calculado. Diseño completo: ver documento "Cuotero: diseño del control de stock".
- Agregados (`POST /ventas/:id/agregados`, `DELETE /agregados/:id`): producto que el cliente suma a un pedido en curso, con su fecha.
  Sube el saldo por `cantidad × precioUnitario`; no cambia `precioTotal` ni los pagos anteriores. Puede traer nueva `cuotaPactada`.
  Un pedido `PAGADA` vuelve a `ACTIVA` y su calendario arranca desde la fecha del agregado; `RECOGIDA` no acepta agregados (409).
  La API devuelve `articulo` = artículo + agregados (para mostrar) y `articuloBase` (lo guardado, lo que se edita).
  Quitar un agregado no puede dejar el saldo negativo.
- Respaldo (`GET /respaldo`, `src/lib/respaldo.js`): todo el negocio en filas planas (resumen, clientes con deuda, pedidos con
  pagado/saldo/próximo cobro, pagos, agregados, seguimientos, productos).
  Por cliente: `totalComprado` (precio + agregados, sin pedidos `RECOGIDA`), `pagado` = comprado − deuda (incluye inicial y
  pagos anteriores a la migración), `deuda`, `cuota`, último pago, próximo cobro y días de atraso. El frontend lo convierte en Excel; no se cachea.
- Copias de seguridad (`src/lib/copia.js`): TODAS las filas de TODAS las tablas tal cual (JSON `{app, version, creada, conteo, tablas}`),
  para restaurar con `scripts/restaurar.js`. Cron diario 08:00 UTC (3:00 Lima) + `POST /copias` a mano. Nombre `cuotero-AAAA-MM-DD-HHMM.json`
  (hora de Lima). Se borran las de más de 35 días, dejando siempre al menos 7. Si agregas una tabla o columna, súmala a `TABLAS`
  y a `volcado()` en ambos repos; si cambias el formato, sube `VERSION_COPIA`. Las fotos NO van en la copia.
  `GET /copias/:nombre/respaldo`: `datosDeCopia` convierte las filas con `mapeo.js` y `armarRespaldo` usa como "hoy" el día de la copia
  (mismo resultado que `GET /respaldo` ese día; hay prueba que lo compara).
- Mala señal: `POST` de pagos y seguimientos aceptan `clave` (código único que genera la app, columna `@unique`). Si la misma
  clave llega otra vez, se responde 200 con lo ya guardado (`repetido: true`), aunque el pedido ya esté `PAGADA`. La clave no se devuelve.
- Todo lo que cambia un pedido (pagos, agregados, PATCH venta) corre en `repo.enVenta(id, fn)`: transacción con
  `SELECT … FOR UPDATE` sobre la venta (en memoria, una cola por pedido). Así dos pagos simultáneos no pasan el saldo.
  Dentro de `fn` usar SOLO el repo que recibe (el cliente tiene 1 conexión: usar el de afuera se bloquea).
- Validaciones de fechas: la fecha de venta no puede quedar después de pagos/agregados/seguimientos ya anotados; seguimiento no
  antes de la venta; promesa como máximo 90 días después del seguimiento; quincenal con dos días distintos.
- `POST /clientes` con un nombre que ya existe (sin distinguir mayúsculas ni espacios repetidos) → 409 con `detalles.repetido`;
  con `permitirRepetido: true` se crea igual.
- Errores JSON `{ error, detalles? }` en español; nunca devolver errores internos (ver `onError`).
- Todo bajo `/api` con `Authorization: Bearer <token Supabase>`; solo pasa `OWNER_EMAIL`. CORS solo `WEB_ORIGIN`.
- Fotos: bucket privado; en la BD se guarda la **ruta** (`tarjetas/<uuid>.jpg`), la API devuelve `fotoUrl` firmada.
- **NO implementar**: alerta de 3 cuotas, WhatsApp, recibos, roles/multiusuario, mínimo de días entre cobros, intereses/descuentos.
- Sin datos ni fotos reales en el repo; seed y pruebas usan clientes inventados. Sin secretos (`.env`, `.dev.vars` ignorados).
