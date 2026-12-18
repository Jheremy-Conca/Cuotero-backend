// Punto de entrada del Cloudflare Worker.
import { crearApp } from './app.js';
import { verificarTokenSupabase } from './auth.js';
import { crearPrisma, repoPrisma } from './repos/prisma.js';
import { storageSupabase } from './storage.js';

const app = crearApp({
  repo: (c) => repoPrisma(crearPrisma(c.env.HYPERDRIVE.connectionString)),
  verificarToken: verificarTokenSupabase,
  storage: storageSupabase,
});

export default app;
