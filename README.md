<div align="center">

<img src="docs/img/logo.png" alt="Cuotero" width="88" height="88">

# Cuotero · API

**API REST de cobranza de ventas a cuotas** de Comercial "Flores" (Carabayllo, Lima).
Calcula saldos, calendario de cobro, atrasos y promesas; guarda pagos, seguimientos y pedidos.

![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white)
![Hono](https://img.shields.io/badge/Hono-5-E36002?logo=hono&logoColor=white)
![Prisma 7](https://img.shields.io/badge/Prisma-7-2D3748?logo=prisma&logoColor=white)
![Supabase Postgres](https://img.shields.io/badge/Supabase-Postgres-3FCF8E?logo=supabase&logoColor=white)
![Zod 4](https://img.shields.io/badge/Zod-4-3E67B1?logo=zod&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-ESM-F7DF1E?logo=javascript&logoColor=black)
![Tests](https://img.shields.io/badge/tests-node%20--test-339933?logo=nodedotjs&logoColor=white)

<img src="docs/img/hero.png" alt="La app web que usa esta API" width="760">

<sub>La app web que usa esta API (<a href="https://github.com/Jheremy-Conca/Cuotero-frontend">cuotero-frontend</a>). Capturas con clientes inventados.</sub>

</div>

---

## Contenido

- [Qué hace](#qué-hace)
- [Arquitectura](#arquitectura)
- [Reglas del negocio](#reglas-del-negocio)
- [Modelo de datos](#modelo-de-datos)
- [Endpoints](#endpoints)
- [Desarrollo local](#desarrollo-local)
- [Puesta en marcha en Supabase](#puesta-en-marcha-en-supabase)
- [Despliegue en Cloudflare](#despliegue-en-cloudflare)
- [Publicar una actualización](#publicar-una-actualización)
- [Seguridad](#seguridad)

## Qué hace

| | |
|---|---|
| 📅 **Cobranza del día** | Atrasados, toca hoy, promesas para hoy y próximas promesas, agrupado por cliente y con el aviso del último seguimiento. |
| 💵 **Pagos** | De monto libre (> 0 y ≤ saldo). Al llegar a 0 el pedido pasa a `PAGADA`; corregir o borrar un pago lo recalcula. |
| 📞 **Seguimientos** | No respondió, sin fecha o prometió pagar (con fecha de promesa). |
| 🗂️ **Clientes y pedidos** | Semanal, quincenal o mensual; pedido con varias líneas de productos o artículo en texto libre. |
| 🧾 **Migrar tarjetas** | Pasar tarjetas de papel ya empezadas con saldo actual, próximo cobro y foto. |
| ➕ **Agregar producto** | El cliente se lleva algo más y se suma al mismo pedido: sube el saldo y puede cambiar la cuota. |
| 📦 **Productos** | Registro del catálogo (nombre y categoría); se archivan, nunca se borran. |
| 📊 **Respaldo** | Todo el negocio en filas planas para el Excel que arma la web. |
| 🛟 **Copia de seguridad** | Cada noche guarda sola una copia completa de la base en un bucket privado; se puede restaurar con un comando. |

## Arquitectura

```mermaid
flowchart LR
  WEB["📱 cuotero-web<br/>PWA (Cloudflare Pages)"] -- "Bearer token" --> W
  subgraph CF["Cloudflare"]
    W["cuotero-api<br/>Hono en Workers"] --> HD["Hyperdrive<br/>(pool de conexiones)"]
  end
  HD --> PG[("Supabase Postgres<br/>RLS activado")]
  W -- "verifica token" --> AUTH["Supabase Auth"]
  W -- "URLs firmadas" --> ST["Supabase Storage<br/>bucket privado"]
```

El código está separado para poder probarse sin infraestructura:

```
src/
├── index.js          Entrada del Worker (arma Prisma + Hyperdrive, auth y storage)
├── app.js            Rutas Hono; recibe repo, verificarToken, storage y hoy por inyección
├── auth.js           Token de Supabase → solo pasa OWNER_EMAIL
├── index.js          Entrada del Worker: rutas + copia de seguridad diaria (cron)
├── storage.js        URLs firmadas de fotos y copias de seguridad
├── repos/
│   ├── prisma.js     Repositorio de producción
│   └── memoria.js    Repositorio en memoria (pruebas) — misma interfaz
└── lib/              Lógica pura, sin Hono ni Prisma
    ├── cobranza.js   Calendario, atrasos, categorías del día (no cambiar sin pruebas)
    ├── operaciones.js Reglas de pagos, seguimientos, pedidos y agregados
    ├── respaldo.js   Filas del Excel (resumen y control por cliente)
    ├── copia.js      Copia de seguridad completa (todas las tablas) y limpieza de las viejas
    ├── fechas.js     Fechas YYYY-MM-DD y "hoy" en America/Lima
    ├── validacion.js Esquemas Zod (mensajes en español)
    ├── mapeo.js · errores.js
prisma/               schema.prisma, rls.sql, seed.js (clientes inventados)
scripts/restaurar.js  Restaura una copia de seguridad
supabase/storage.sql  Buckets privados (fotos y copias)
test/                 node --test: lógica y rutas con el repositorio en memoria
```

## Reglas del negocio

- **El saldo nunca se guarda**, siempre se calcula:
  `(saldoInicial ó precioTotal − inicial) + Σ agregados − Σ pagos`.
- **Fechas como texto `YYYY-MM-DD`** de punta a punta; "hoy" es siempre la fecha de Lima, nunca la del servidor.
- **Promesa vigente** = el último seguimiento es "prometió pagar" y no hay pago en esa fecha o después.
- **Estados**: `ACTIVA` ↔ `PAGADA` cambian solos según el saldo; `RECOGIDA` es manual y no acepta agregados.
- Al registrar un pago se guarda qué cobro del calendario atendió (`cobroAtendido`); `menorACuota` es solo informativo.
- **Fuera de alcance por decisión del negocio**: alerta de 3 cuotas, WhatsApp, recibos, multiusuario, mínimo de días
  entre cobros e intereses o descuentos.

## Modelo de datos

```mermaid
erDiagram
  Cliente ||--o{ Venta : "tiene"
  Venta ||--o{ Pago : "recibe"
  Venta ||--o{ Seguimiento : "registra"
  Venta ||--o{ VentaDetalle : "líneas"
  Venta ||--o{ Agregado : "productos sumados"
  Producto ||--o{ VentaDetalle : ""
  Producto ||--o{ Agregado : ""

  Cliente {
    int id
    string nombre
    string telefono
    string zona
    string direccion
  }
  Venta {
    int id
    string articulo
    decimal precioTotal
    decimal inicial
    decimal saldoInicial
    decimal cuotaPactada
    enum frecuencia
    date fechaVenta
    date primerCobro
    enum estado
    string fotoTarjetaUrl
  }
  Pago {
    int id
    date fecha
    decimal monto
    date cobroAtendido
    boolean menorACuota
  }
  Seguimiento {
    int id
    date fecha
    enum resultado
    date fechaPromesa
  }
  VentaDetalle {
    int id
    string descripcion
    int cantidad
    decimal precioUnitario
  }
  Agregado {
    int id
    date fecha
    string descripcion
    int cantidad
    decimal precioUnitario
  }
  Producto {
    int id
    string nombre
    string categoria
    boolean activo
  }
```

- `frecuencia`: `SEMANAL` (con `diaSemana` 1–7), `QUINCENAL` (`diasMes`, p. ej. `[1, 16]`) o `MENSUAL` (`diasMes`, p. ej. `[5]`).
- `estado`: `ACTIVA`, `PAGADA` o `RECOGIDA`. `resultado`: `NO_RESPONDIO`, `SIN_FECHA` o `PROMETIO_PAGO`.

## Endpoints

Todo bajo `/api` con `Authorization: Bearer <token de Supabase>`. `GET /health` es público.

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/cobranza/hoy?fecha=` | Atrasados, toca hoy, promesas para hoy y próximas promesas, agrupado por cliente |
| GET | `/resumen` | Totales para la cabecera |
| GET, POST | `/clientes` (`?q=`) | Buscar / crear |
| GET, PUT | `/clientes/:id` | Detalle con pedidos y deuda total / editar |
| GET, POST | `/ventas` (`?estado=&clienteId=`) | Listar / crear pedido con `detalles` o migrar tarjeta con `saldoInicial` y `primerCobro` |
| GET, PATCH | `/ventas/:id` | Ficha / cambiar cuota, patrón, estado, líneas, notas, foto… |
| POST | `/ventas/:id/agregados` | Agregar un producto al pedido (sube el saldo; opcional nueva `cuotaPactada`) |
| DELETE | `/agregados/:id` | Quitar un producto agregado |
| GET, POST | `/productos` | Listar / registrar producto (nombre único entre los activos) |
| GET, PUT | `/productos/:id` | Ver / editar o archivar (`activo: false`; nunca se borra) |
| POST | `/ventas/:id/pagos` | Registrar pago |
| PATCH, DELETE | `/pagos/:id` | Corregir / borrar pago |
| POST | `/ventas/:id/seguimientos` | Registrar seguimiento o promesa |
| PATCH, DELETE | `/seguimientos/:id` | Corregir / borrar |
| GET | `/respaldo` | Respaldo completo para el Excel |
| GET | `/copias` | Copias de seguridad guardadas (más nueva primero) |
| POST | `/copias` | Hace una copia ahora y devuelve su URL de descarga |
| GET | `/copias/:nombre` | URL temporal para descargar una copia |
| GET | `/copias/:nombre/respaldo` | Esa copia en el formato de `/respaldo` (Excel de cómo estaban las cuentas ese día) |
| POST | `/fotos/url-subida` | Subida firmada de la foto (`ruta`, `bucket`, `objeto`, `token`) |

Ejemplo:

```http
POST /api/ventas/12/pagos
Authorization: Bearer <token>
Content-Type: application/json

{ "monto": 50, "fecha": "2026-12-23" }
```

Los errores siempre llegan como JSON en español, sin detalles internos:

```json
{ "error": "El monto supera el saldo (S/ 450.00)", "detalles": { "saldo": 450 } }
```

## Desarrollo local

Requisitos: Node 20+ y una cuenta de Cloudflare (para `wrangler`).

```bash
npm install
```

```bash
cp .env.example .env
```

```bash
cp .dev.vars.example .dev.vars
```

```bash
npm test
```

```bash
npm run dev
```

`npm install` también ejecuta `prisma generate`. La API queda en http://localhost:8787/health.

| Comando | Para qué |
|---|---|
| `npm test` | Pruebas (lógica pura + rutas con repositorio en memoria; no necesita base de datos) |
| `npm run dev` | `wrangler dev` en :8787 |
| `npm run db:push` | Crea o actualiza las tablas desde `prisma/schema.prisma` |
| `npm run db:rls` | Activa RLS sin acceso para `anon` ni `authenticated` |
| `npm run db:seed` | Datos de ejemplo con clientes inventados |
| `npm run db:restaurar -- archivo.json` | Restaura una copia de seguridad (ver abajo) |
| `npm run deploy` | Publica en Cloudflare Workers |

| Archivo | Variables (no se suben al repo) |
|---|---|
| `.env` | `DIRECT_URL` — conexión de Supabase (session pooler, puerto 5432) para la CLI de Prisma |
| `.dev.vars` | `OWNER_EMAIL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `WEB_ORIGIN` |

## Puesta en marcha en Supabase

1. Crear el proyecto. En *Authentication → Users* crear el usuario del dueño (email + contraseña) y desactivar el
   registro público (*Sign In / Providers → Allow new users to sign up*: off).
2. `npm run db:push` y luego `npm run db:rls` (tablas + RLS).
3. Ejecutar `supabase/storage.sql` en el SQL Editor (buckets privados `tarjetas` y `copias`; el de copias también se crea solo).
4. Opcional: `npm run db:seed` (tarjetas de ejemplo con clientes inventados).
5. Si el esquema cambia (`prisma/schema.prisma`), volver a correr `npm run db:push`.

## Despliegue en Cloudflare

Crear Hyperdrive y copiar su id en `wrangler.jsonc` (`hyperdrive[0].id`); ajustar `WEB_ORIGIN` a la URL de la web:

```bash
npx wrangler hyperdrive create cuotero-db --connection-string="postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres"
```

Guardar los secretos (los pide uno por uno; nunca van en el repo):

```bash
npx wrangler secret put OWNER_EMAIL
```

```bash
npx wrangler secret put SUPABASE_URL
```

```bash
npx wrangler secret put SUPABASE_ANON_KEY
```

```bash
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
```

```bash
npm run deploy
```

## Publicar una actualización

Después de unir un PR en GitHub, en PowerShell dentro de la carpeta `Cuotero-backend`:

```bash
git pull
```

```bash
npm install
```

```bash
npm run deploy
```

`npm install` solo hace falta si cambió `package.json`. Si hay cambios en el backend **y** en el frontend, publicar
primero el backend. Comprobar que `https://cuotero-api.<cuenta>.workers.dev/health` responde `{"ok":true}`.

## Copias de seguridad

Todos los días a las 3:00 a. m. (hora de Lima) el Worker guarda una copia completa de la base en el bucket privado
`copias` de Supabase Storage (`cuotero-AAAA-MM-DD-HHMM.json`). Se guardan las de los últimos 35 días, y siempre al menos
7. Desde la web (*Clientes* → *Copia de seguridad*) se ve la última, se descarga cada una como Excel (las cuentas como estaban ese día) o como archivo para restaurar, o se hace una al momento.
Las fotos de las tarjetas no van en la copia.

Para restaurar, descargar la copia y, en la carpeta `Cuotero-backend` (usa `DIRECT_URL` de `.env`):

```bash
npm run db:restaurar -- C:\ruta\cuotero-2026-12-28-0300.json
```

Si la base ya tiene datos se detiene sin tocar nada. Para **borrar lo actual** y poner la copia, agregar `--reemplazar`.
Todo pasa en una transacción: si algo falla, la base queda como estaba.

## Seguridad

- Solo pasa el token de Supabase de `OWNER_EMAIL`; CORS solo para `WEB_ORIGIN`.
- RLS activado sin acceso para `anon` ni `authenticated`: la API entra a la base por Hyperdrive.
- Fotos y copias de seguridad en buckets privados; la base guarda la ruta y la API devuelve URLs firmadas de corta duración.
- Entradas validadas con Zod; los errores internos nunca se devuelven al cliente.
- Sin secretos ni datos reales en el repo (`.env` y `.dev.vars` en `.gitignore`); seed, pruebas y capturas usan
  clientes inventados.
