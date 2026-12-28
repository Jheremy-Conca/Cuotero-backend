// Restaura una copia de seguridad (archivo cuotero-AAAA-MM-DD-HHMM.json) en la base de DIRECT_URL.
//   npm run db:restaurar -- ruta/al/archivo.json               (solo si la base está vacía)
//   npm run db:restaurar -- ruta/al/archivo.json --reemplazar  (BORRA todo lo actual y pone la copia)
// Todo pasa en una transacción: si algo falla, la base queda como estaba.
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma-node/client.ts';
import { TABLAS, revisarCopia } from '../src/lib/copia.js';

const args = process.argv.slice(2);
const archivo = args.find((a) => !a.startsWith('--'));
const reemplazar = args.includes('--reemplazar');
if (!archivo) {
  console.error('Uso: npm run db:restaurar -- archivo.json [--reemplazar]');
  process.exit(1);
}

const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
if (!url) throw new Error('Falta DIRECT_URL en .env');

let copia;
try {
  copia = revisarCopia(JSON.parse(readFileSync(archivo, 'utf8')));
} catch (e) {
  console.error('No se pudo leer la copia:', e.message);
  process.exit(1);
}
const modelo = { Cliente: 'cliente', Producto: 'producto', Venta: 'venta', VentaDetalle: 'ventaDetalle', Pago: 'pago', Seguimiento: 'seguimiento', Agregado: 'agregado' };

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
try {
  await prisma.$transaction(
    async (tx) => {
      const actuales = {};
      for (const t of TABLAS) actuales[t] = await tx[modelo[t]].count();
      const hayDatos = Object.values(actuales).some((n) => n > 0);
      if (hayDatos && !reemplazar) {
        throw new Error(`La base ya tiene datos (${JSON.stringify(actuales)}). Usa --reemplazar para borrarlos y poner la copia.`);
      }
      if (hayDatos) {
        for (const t of [...TABLAS].reverse()) await tx[modelo[t]].deleteMany({});
      }
      for (const t of TABLAS) {
        const filas = copia.tablas[t];
        if (filas.length) await tx[modelo[t]].createMany({ data: filas });
        // Que los próximos ids sigan después de los restaurados
        await tx.$executeRawUnsafe(
          `SELECT setval(pg_get_serial_sequence('"${t}"', 'id'), COALESCE((SELECT MAX(id) FROM "${t}"), 1), (SELECT COUNT(*) > 0 FROM "${t}"))`,
        );
      }
    },
    { maxWait: 10000, timeout: 120000 },
  );
  console.log(`Copia del ${copia.creada} restaurada:`, copia.conteo);
} catch (e) {
  console.error('No se restauró nada:', e.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
