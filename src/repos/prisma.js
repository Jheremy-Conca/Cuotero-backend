// Repositorio sobre Prisma (Postgres de Supabase vía Hyperdrive).
// Devuelve siempre objetos planos (ver src/lib/mapeo.js).
import { PrismaClient } from '../generated/prisma/client.ts';
import { PrismaPg } from '@prisma/adapter-pg';
import { aDatosPrisma, mapAgregado, mapCliente, mapPago, mapProducto, mapSeguimiento, mapVenta } from '../lib/mapeo.js';

const ordenFecha = { orderBy: [{ fecha: 'asc' }, { id: 'asc' }] };
const lineas = { orderBy: { id: 'asc' } };
const detalleVenta = { cliente: true, pagos: ordenFecha, seguimientos: ordenFecha, detalles: lineas, agregados: ordenFecha };

// Separa las líneas del resto de campos de la venta
function conLineas(datos, reemplazar) {
  const { detalles, ...resto } = datos;
  const data = aDatosPrisma(resto);
  if (detalles) {
    data.detalles = { ...(reemplazar && { deleteMany: {} }), create: detalles };
  }
  return data;
}

export function crearPrisma(connectionString) {
  // Un cliente por request: en Workers no se reutilizan conexiones entre requests
  // (Hyperdrive ya hace el pooling).
  return new PrismaClient({ adapter: new PrismaPg({ connectionString, max: 1 }) });
}

// `prisma` puede ser el cliente o el `tx` de una transacción interactiva (enTx = true)
export function repoPrisma(prisma, enTx = false) {
  const lote = async (ops) => {
    if (!enTx) return prisma.$transaction(ops);
    const out = []; // dentro de una transacción: una consulta tras otra
    for (const op of ops) out.push(await op);
    return out;
  };
  return {
    cerrar: () => prisma.$disconnect(),

    // Corre `fn(repo)` en una transacción con la fila del pedido bloqueada: dos pagos al mismo
    // pedido (doble toque, reintento con mala señal) se atienden uno detrás de otro.
    async enVenta(ventaId, fn) {
      return prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM "Venta" WHERE id = ${ventaId} FOR UPDATE`;
          return fn(repoPrisma(tx, true));
        },
        { maxWait: 5000, timeout: 15000 },
      );
    },

    // Todas las filas tal cual (copia de seguridad). Una tabla tras otra: el pool es de 1 conexión.
    async volcado() {
      const modelos = { Cliente: 'cliente', Producto: 'producto', Venta: 'venta', VentaDetalle: 'ventaDetalle', Pago: 'pago', Seguimiento: 'seguimiento', Agregado: 'agregado' };
      const out = {};
      for (const [tabla, modelo] of Object.entries(modelos)) {
        out[tabla] = JSON.parse(JSON.stringify(await prisma[modelo].findMany({ orderBy: { id: 'asc' } })));
      }
      return out;
    },

    async pagoPorClave(clave) {
      const p = await prisma.pago.findUnique({ where: { clave } });
      return p ? mapPago(p) : null;
    },

    async seguimientoPorClave(clave) {
      const s = await prisma.seguimiento.findUnique({ where: { clave } });
      return s ? mapSeguimiento(s) : null;
    },

    async clientePorNombre(nombre) {
      return mapCliente(await prisma.cliente.findFirst({ where: { nombre: { equals: nombre, mode: 'insensitive' } }, orderBy: { id: 'asc' } }));
    },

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
        include: { ventas: { include: { pagos: true, agregados: true } } },
      });
      return filas.map((c) => ({ ...mapCliente(c), ventas: c.ventas.map(mapVenta) }));
    },

    async obtenerCliente(id) {
      const c = await prisma.cliente.findUnique({
        where: { id },
        include: {
          ventas: { include: { pagos: ordenFecha, seguimientos: ordenFecha, detalles: lineas, agregados: ordenFecha }, orderBy: { fechaVenta: 'desc' } },
        },
      });
      return c ? { ...mapCliente(c), ventas: c.ventas.map(mapVenta) } : null;
    },

    // Todos, sin límite ni ventas (para el respaldo)
    async todosLosClientes() {
      return (await prisma.cliente.findMany({ orderBy: { nombre: 'asc' } })).map(mapCliente);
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
      const v = await prisma.venta.create({ data: conLineas(datos, false), include: detalleVenta });
      return mapVenta(v);
    },

    async actualizarVenta(id, datos) {
      // Prisma hace el update anidado (borrar y crear líneas) en una sola transacción
      return mapVenta(await prisma.venta.update({ where: { id }, data: conLineas(datos, true), include: detalleVenta }));
    },

    // ---------- Productos ----------
    async listarProductos({ q, activo } = {}) {
      const filas = await prisma.producto.findMany({
        where: {
          ...(activo !== undefined && { activo }),
          ...(q && { OR: [{ nombre: { contains: q, mode: 'insensitive' } }, { categoria: { contains: q, mode: 'insensitive' } }] }),
        },
        orderBy: { nombre: 'asc' },
        take: 500,
      });
      return filas.map(mapProducto);
    },

    async obtenerProducto(id) {
      return mapProducto(await prisma.producto.findUnique({ where: { id } }));
    },

    async productosPorIds(ids) {
      if (!ids.length) return [];
      return (await prisma.producto.findMany({ where: { id: { in: ids } } })).map(mapProducto);
    },

    async productoActivoConNombre(nombre, exceptoId) {
      const p = await prisma.producto.findFirst({
        where: { activo: true, nombre: { equals: nombre, mode: 'insensitive' }, ...(exceptoId && { NOT: { id: exceptoId } }) },
      });
      return mapProducto(p);
    },

    async crearProducto(datos) {
      return mapProducto(await prisma.producto.create({ data: datos }));
    },

    async actualizarProducto(id, datos) {
      return mapProducto(await prisma.producto.update({ where: { id }, data: datos }));
    },

    // ---------- Agregados ----------
    async obtenerAgregado(id) {
      const a = await prisma.agregado.findUnique({ where: { id } });
      return a ? mapAgregado(a) : null;
    },

    async crearAgregado(ventaId, agregado, cambiosVenta) {
      await lote([
        prisma.agregado.create({ data: { ventaId, ...aDatosPrisma(agregado) } }),
        ...(Object.keys(cambiosVenta).length ? [prisma.venta.update({ where: { id: ventaId }, data: cambiosVenta })] : []),
      ]);
    },

    async eliminarAgregado(id, ventaId, estado) {
      await lote([
        prisma.agregado.delete({ where: { id } }),
        prisma.venta.update({ where: { id: ventaId }, data: { estado } }),
      ]);
    },

    async obtenerPago(id) {
      const p = await prisma.pago.findUnique({ where: { id } });
      return p ? mapPago(p) : null;
    },

    async crearPago(ventaId, pago, estado) {
      const [p] = await lote([
        prisma.pago.create({ data: { ventaId, ...aDatosPrisma(pago) } }),
        prisma.venta.update({ where: { id: ventaId }, data: { estado } }),
      ]);
      return mapPago(p);
    },

    async actualizarPago(id, cambios, ventaId, estado) {
      const [p] = await lote([
        prisma.pago.update({ where: { id }, data: aDatosPrisma(cambios) }),
        prisma.venta.update({ where: { id: ventaId }, data: { estado } }),
      ]);
      return mapPago(p);
    },

    async eliminarPago(id, ventaId, estado) {
      await lote([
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
