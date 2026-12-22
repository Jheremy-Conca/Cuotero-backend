# cuotero-api

API de **Cuotero**, el sistema de cobranza de ventas a cuotas de Comercial "Flores" (Carabayllo).
Hono en Cloudflare Workers + Prisma 7 + Supabase Postgres (vía Hyperdrive). JavaScript, sin TypeScript.

El frontend está en `cuotero-web`. Un solo usuario: el dueño (`OWNER_EMAIL`).

## Qué hace

- **Cobranza del día**: atrasados, toca hoy, promesas para hoy y próximas promesas, con aviso del último seguimiento.
- **Clientes y pedidos**: el saldo nunca se guarda; se calcula (`saldo inicial ó precio − inicial` + agregados − pagos).
- **Pagos** de monto libre y **seguimientos** (no respondió, no pudo, prometió pagar, sin fecha).
- **Migrar tarjetas** de papel con saldo actual, próximo cobro y foto (bucket privado, URL firmada).
- **Productos**: registro del catálogo (sin precio ni stock); un pedido puede tener varias líneas.
- **Agregar producto** a un pedido en curso: sube el saldo y puede cambiar la cuota.
- **Respaldo**: todo el negocio en filas planas para el Excel (control por cliente: compró, ya pagó, debe, próximo cobro).

## Desarrollo local

```bash
npm install            # también ejecuta prisma generate
cp .env.example .env   # DIRECT_URL de Supabase (o Postgres local)
cp .dev.vars.example .dev.vars
npm test
npm run dev            # http://localhost:8787/health
```

## Puesta en marcha en Supabase

1. Crear el proyecto. En *Authentication → Users* crear el usuario del dueño (email + contraseña) y desactivar el registro público (*Sign In / Providers → Allow new users to sign up*: off).
2. `npm run db:push && npm run db:rls` (tablas + RLS sin acceso para `anon`/`authenticated`).
3. Ejecutar `supabase/storage.sql` en el SQL Editor (bucket privado `tarjetas`).
4. Opcional: `npm run db:seed` (4 tarjetas de ejemplo con clientes inventados).
5. Si el esquema cambia (`prisma/schema.prisma`), volver a correr `npm run db:push`.

## Despliegue en Cloudflare

```bash
npx wrangler hyperdrive create cuotero-db --connection-string="postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres"
# copiar el id en wrangler.jsonc (hyperdrive[0].id) y ajustar WEB_ORIGIN
npx wrangler secret put OWNER_EMAIL
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_ANON_KEY
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
npm run deploy
```

## Publicar una actualización

Después de unir un PR en GitHub (en Windows, PowerShell dentro de la carpeta `Cuotero-backend`):

```bash
git pull
npm install   # solo si cambió package.json
npm run deploy
```

Si hay cambios en el backend **y** en el frontend, publicar primero el backend.
Comprobar: `https://cuotero-api.<cuenta>.workers.dev/health` responde `{"ok":true}`.

## Endpoints (`/api`, todos con `Authorization: Bearer <token>`)

| Método | Ruta | |
|---|---|---|
| GET | `/cobranza/hoy?fecha=` | atrasados / toca hoy / promesas para hoy / próximas promesas, agrupado por cliente |
| GET | `/resumen` | totales para la cabecera |
| GET, POST | `/clientes` (`?q=`) | buscar / crear |
| GET, PUT | `/clientes/:id` | detalle con pedidos y deuda total / editar |
| GET, POST | `/ventas` (`?estado=&clienteId=`) | listar / crear pedido con `detalles` (líneas) o migrar tarjeta con `saldoInicial` y `primerCobro` |
| GET, PATCH | `/ventas/:id` | ficha / cambiar cuota, patrón, estado, líneas, notas, foto… |
| POST | `/ventas/:id/agregados` | agregar un producto al pedido (sube el saldo; opcional nueva `cuotaPactada`) |
| DELETE | `/agregados/:id` | quitar un producto agregado |
| GET, POST | `/productos` | listar / registrar producto (nombre único entre los activos) |
| GET, PUT | `/productos/:id` | ver / editar o archivar (`activo: false`; nunca se borra) |
| POST | `/ventas/:id/pagos` | registrar pago |
| PATCH, DELETE | `/pagos/:id` | corregir / borrar pago |
| POST | `/ventas/:id/seguimientos` | registrar seguimiento o promesa |
| PATCH, DELETE | `/seguimientos/:id` | corregir / borrar |
| GET | `/respaldo` | respaldo completo para el Excel (resumen, clientes, pedidos, pagos, agregados, seguimientos, productos) |
| POST | `/fotos/url-subida` | subida firmada de la foto (`ruta`, `bucket`, `objeto`, `token`) para `uploadToSignedUrl` |

`GET /health` es público. Errores siempre como `{ error, detalles? }` en español.

## Seguridad

- Solo pasa el token de Supabase de `OWNER_EMAIL`; CORS solo para `WEB_ORIGIN`.
- RLS sin acceso para `anon`/`authenticated`: la API entra a la base por Hyperdrive.
- Fotos en bucket privado; la base guarda la ruta y la API devuelve URLs firmadas.
- Sin secretos ni datos reales en el repo (`.env` y `.dev.vars` están en `.gitignore`).
