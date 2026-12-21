// Seed con las 4 tarjetas de ejemplo del Apéndice C (clientes INVENTADOS).
// Los pagos se registran con la misma lógica de la API (cobroAtendido, menorACuota, estado).
// Uso: npm run db:seed   (lee DIRECT_URL de .env)
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma-node/client.ts';
import { prepararPago, prepararVenta } from '../src/lib/operaciones.js';
import { aDatosPrisma } from '../src/lib/mapeo.js';

const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
if (!url) throw new Error('Falta DIRECT_URL en .env');
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

const { ventas } = JSON.parse(readFileSync(new URL('../test/tarjetas.json', import.meta.url)));

// Datos inventados para cada tarjeta (no son los de las fotos)
const extra = {
  A: {
    cliente: { nombre: 'María Quispe Prueba', direccion: 'Jr. Los Pinos 123', zona: 'Lomas de Zapán', telefono: '900000001' },
    venta: { frecuencia: 'QUINCENAL', diasMes: [1, 16], cuotaPactada: 100, fechaVenta: '2023-12-05', notas: 'Tarjeta con compras fusionadas (comoda + ropero + cubrecama).' },
  },
  B: {
    cliente: { nombre: 'Lucía Ramos Prueba', direccion: 'Av. Principal (cochera)', zona: 'El Progreso', telefono: '900000002' },
    venta: { precioContado: 1100, notas: 'Nota en la tarjeta: precio contado S/ 1,100; a 45 días 550 · 900 · 1,450 (por confirmar).' },
  },
  C: {
    cliente: { nombre: 'Yesenia Torres Prueba', direccion: 'A.H. Las Flores Mz. B Lt. 4', zona: 'El Progreso', telefono: '900000003' },
    venta: {},
  },
  D: {
    cliente: { nombre: 'Elena Vargas Prueba', direccion: 'Jr. Comercio (parque)', zona: 'Carabayllo Centro', telefono: '900000004' },
    venta: {},
  },
};

async function main() {
  const existentes = await prisma.cliente.count();
  if (existentes > 0 && !process.argv.includes('--forzar')) {
    console.log(`La base ya tiene ${existentes} clientes. Usa "npm run db:seed -- --forzar" para borrar todo y volver a sembrar.`);
    return;
  }
  await prisma.$transaction([
    prisma.pago.deleteMany(),
    prisma.seguimiento.deleteMany(),
    prisma.agregado.deleteMany(),
    prisma.ventaDetalle.deleteMany(),
    prisma.venta.deleteMany(),
    prisma.cliente.deleteMany(),
    prisma.producto.deleteMany(),
  ]);

  // Catálogo de ejemplo (productos inventados)
  await prisma.producto.createMany({
    data: [
      { nombre: 'Ropero demo 2 puertas', categoria: 'Roperos', precioCuotas: 650, precioContado: 550, stockMinimo: 2 },
      { nombre: 'Colchón demo 2 plazas', categoria: 'Colchones', precioCuotas: 450, stockMinimo: 2 },
      { nombre: 'Mesa demo de plástico', categoria: 'Mesas', precioCuotas: 600 },
      { nombre: 'Mueble demo a medida', categoria: 'A pedido', controlaStock: false },
    ],
  });

  for (const t of ventas) {
    const { cliente, venta: extraVenta } = extra[t.tarjeta];
    const cli = await prisma.cliente.create({ data: cliente });
    const { pagos, tarjeta, ...datos } = { ...t, ...extraVenta };
    const venta = { ...prepararVenta({ ...datos, clienteId: cli.id }), pagos: [] };
    const creada = await prisma.venta.create({ data: aDatosPrisma(Object.fromEntries(Object.entries(venta).filter(([k]) => k !== 'pagos'))) });

    for (const p of pagos) {
      const r = prepararPago(venta, { fecha: p.fecha, monto: p.monto }, p.fecha);
      if (r.saldoDespues !== p.saldoEnTarjeta) throw new Error(`Tarjeta ${tarjeta}: saldo ${r.saldoDespues} ≠ ${p.saldoEnTarjeta}`);
      const guardado = await prisma.pago.create({ data: { ventaId: creada.id, ...aDatosPrisma(r.pago) } });
      venta.pagos.push({ ...r.pago, id: guardado.id });
      venta.estado = r.estado;
    }
    await prisma.venta.update({ where: { id: creada.id }, data: { estado: venta.estado } });
    console.log(`Tarjeta ${tarjeta}: ${cli.nombre} — ${pagos.length} pagos, saldo ${pagos.at(-1).saldoEnTarjeta}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
