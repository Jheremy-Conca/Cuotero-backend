# cuotero-api

API de Cuotero: Hono en Cloudflare Workers + Prisma 7 + Supabase Postgres (vía Hyperdrive).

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

## Endpoints (`/api`, todos con `Authorization: Bearer <token>`)

| Método | Ruta | |
|---|---|---|
| GET | `/cobranza/hoy?fecha=` | atrasados / toca hoy / promesas para hoy, agrupado por cliente |
| GET | `/resumen` | totales para la cabecera |
| GET, POST | `/clientes` (`?q=`) | buscar / crear |
| GET, PUT | `/clientes/:id` | detalle con pedidos y deuda total / editar |
| GET, POST | `/ventas` (`?estado=&clienteId=`) | listar / crear pedido (o migrar tarjeta con `saldoInicial` y `primerCobro`) |
| GET, PATCH | `/ventas/:id` | ficha / cambiar cuota, patrón, estado, notas, foto… |
| POST | `/ventas/:id/pagos` | registrar pago |
| PATCH, DELETE | `/pagos/:id` | corregir / borrar pago |
| POST | `/ventas/:id/seguimientos` | registrar seguimiento o promesa |
| PATCH, DELETE | `/seguimientos/:id` | corregir / borrar |
| POST | `/fotos/url-subida` | subida firmada de la foto (`ruta`, `bucket`, `objeto`, `token`) para `uploadToSignedUrl` |

`GET /health` es público.
