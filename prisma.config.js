// Configuración de Prisma 7 (CLI: generate, db push, db execute).
// DIRECT_URL = conexión directa (puerto 5432) de Supabase, solo para la CLI.
// En Workers la conexión llega por Hyperdrive (ver src/db.js).
import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: {
    url: process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? '',
  },
});
