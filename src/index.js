// Punto de entrada del Cloudflare Worker.
import { crearApp } from './app.js';
import { verificarTokenSupabase } from './auth.js';
import { hacerCopia } from './lib/copia.js';
import { crearPrisma, repoPrisma } from './repos/prisma.js';
import { storageSupabase } from './storage.js';

const app = crearApp({
  repo: (c) => repoPrisma(crearPrisma(c.env.HYPERDRIVE.connectionString)),
  verificarToken: verificarTokenSupabase,
  storage: storageSupabase,
});

export default {
  fetch: app.fetch,

  // Copia de seguridad diaria (horario en wrangler.jsonc → triggers.crons)
  async scheduled(_evento, env, ctx) {
    const repo = repoPrisma(crearPrisma(env.HYPERDRIVE.connectionString));
    try {
      const copia = await hacerCopia(repo, storageSupabase(env).copias);
      console.log('Copia de seguridad guardada', copia.nombre, copia.conteo);
    } finally {
      ctx.waitUntil(repo.cerrar());
    }
  },
};
