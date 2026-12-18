// Repositorio sobre Prisma (Postgres de Supabase vía Hyperdrive).
// Devuelve siempre objetos planos (ver src/lib/mapeo.js).
import { PrismaClient } from '../generated/prisma/client.ts';
import { PrismaPg } from '@prisma/adapter-pg';
import { aDatosPrisma, mapCliente, mapPago, mapSeguimiento, mapVenta } from '../lib/mapeo.js';

const ordenFecha = { orderBy: [{ fecha: 'asc' }, { id: 'asc' }] };
const detalleVenta = { cliente: true, pagos: ordenFecha, seguimientos: ordenFecha };

export function crearPrisma(connectionString) {
  // Un cliente por request: en Workers no se reutilizan conexiones entre requests
  // (Hyperdrive ya hace el pooling).
  return new PrismaClient({ adapter: new PrismaPg({ connectionString, max: 1 }) });
}

export function repoPrisma(prisma) {
  return {
    cerrar: () => prisma.$disconnect(),

    async listarClientes(q) {
      const where = q
        ? {
            OR: [
              { nombre: { contains: q, mode: 'insensitive' } },
              { telefono: { contains: q } },
              { zona: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {};
      const filas = await prisma.cliente.findMany({
        where,
        orderBy: { nombre: 'asc' },
        take: 200,
        include: { ventas: { include: { pagos: true } } },
      });
      return filas.map((c) => ({ ...mapCliente(c), ventas: c.ventas.map(mapVenta) }));
    },

    async obtenerCliente(id) {
      const c = await prisma.cliente.findUnique({
        where: { id },
        include: { ventas: { include: { pagos: ordenFecha, seguimientos: ordenFecha }, orderBy: { fechaVenta: 'desc' } } },
      });
      return c ? { ...mapCliente(c), ventas: c.ventas.map(mapVenta) } : null;
    },

    async clienteExiste(id) {
      return (await prisma.cliente.count({ where: { id } })) > 0;
    },

    async crearCliente(datos) {
      return mapCliente(await prisma.cliente.create({ data: datos }));
    },

    async actualizarCliente(id, datos) {
      return mapCliente(await prisma.cliente.update({ where: { id }, data: datos }));
    },

    async listarVentas({ estado, clienteId } = {}) {
      const filas = await prisma.venta.findMany({
        where: { ...(estado && { estado }), ...(clienteId && { clienteId }) },
        include: detalleVenta,
        orderBy: { id: 'asc' },
      });
      return filas.map(mapVenta);
    },

    async obtenerVenta(id) {
      return mapVenta(await prisma.venta.findUnique({ where: { id }, include: detalleVenta }));
    },

    async crearVenta(datos) {
      const v = await prisma.venta.create({ data: aDatosPrisma(datos), include: detalleVenta });
      return mapVenta(v);
    },

    async actualizarVenta(id, datos) {
      return mapVenta(await prisma.venta.update({ where: { id }, data: aDatosPrisma(datos), include: detalleVenta }));
    },

    async obtenerPago(id) {
      const p = await prisma.pago.findUnique({ where: { id } });
      return p ? mapPago(p) : null;
    },

    async crearPago(ventaId, pago, estado) {
      const [p] = await prisma.$transaction([
        prisma.pago.create({ data: { ventaId, ...aDatosPrisma(pago) } }),
        prisma.venta.update({ where: { id: ventaId }, data: { estado } }),
      ]);
      return mapPago(p);
    },

    async actualizarPago(id, cambios, ventaId, estado) {
      const [p] = await prisma.$transaction([
        prisma.pago.update({ where: { id }, data: aDatosPrisma(cambios) }),
        prisma.venta.update({ where: { id: ventaId }, data: { estado } }),
      ]);
      return mapPago(p);
    },

    async eliminarPago(id, ventaId, estado) {
      await prisma.$transaction([
        prisma.pago.delete({ where: { id } }),
        prisma.venta.update({ where: { id: ventaId }, data: { estado } }),
      ]);
    },

    async obtenerSeguimiento(id) {
      const s = await prisma.seguimiento.findUnique({ where: { id } });
      return s ? mapSeguimiento(s) : null;
    },

    async crearSeguimiento(ventaId, datos) {
      return mapSeguimiento(await prisma.seguimiento.create({ data: { ventaId, ...aDatosPrisma(datos) } }));
    },

    async actualizarSeguimiento(id, cambios) {
      return mapSeguimiento(await prisma.seguimiento.update({ where: { id }, data: aDatosPrisma(cambios) }));
    },

    async eliminarSeguimiento(id) {
      await prisma.seguimiento.delete({ where: { id } });
    },
  };
}
