// Repositorio en memoria con la misma interfaz que repos/prisma.js.
// Se usa en las pruebas de rutas y en el servidor local de demostración (scripts/demo.js).
import { conAgregados } from '../lib/mapeo.js';

const clonar = (o) => structuredClone(o);
const porFecha = (a, b) => (a.fecha === b.fecha ? a.id - b.id : a.fecha < b.fecha ? -1 : 1);

export function repoMemoria() {
  const db = { clientes: [], ventas: [], pagos: [], seguimientos: [], productos: [], detalles: [], agregados: [] };
  const seq = { clientes: 0, ventas: 0, pagos: 0, seguimientos: 0, productos: 0, detalles: 0, agregados: 0 };
  const ahora = () => new Date().toISOString();

  const agregadosDe = (ventaId) => db.agregados.filter((a) => a.ventaId === ventaId).sort(porFecha).map(clonar);
  const ventaCompleta = (v) => conAgregados({
    ...clonar(v),
    cliente: clonar(db.clientes.find((c) => c.id === v.clienteId)),
    pagos: db.pagos.filter((p) => p.ventaId === v.id).sort(porFecha).map(clonar),
    seguimientos: db.seguimientos.filter((s) => s.ventaId === v.id).sort(porFecha).map(clonar),
    detalles: db.detalles.filter((d) => d.ventaId === v.id).sort((a, b) => a.id - b.id).map(clonar),
    agregados: agregadosDe(v.id),
  });

  // Guarda la venta sin `detalles` y, si vienen, reemplaza sus líneas
  const guardarLineas = (ventaId, detalles) => {
    if (!detalles) return;
    db.detalles = db.detalles.filter((d) => d.ventaId !== ventaId);
    for (const d of detalles) db.detalles.push({ id: ++seq.detalles, ventaId, ...clonar(d) });
  };

  const bloqueos = new Map(); // ventaId -> promesa del último trabajo en cola

  const repo = {
    _db: db,

    // Igual que en Prisma: los trabajos sobre un mismo pedido corren de a uno
    async enVenta(ventaId, fn) {
      const previo = bloqueos.get(ventaId) ?? Promise.resolve();
      const actual = previo.then(() => fn(repo));
      bloqueos.set(ventaId, actual.catch(() => {}));
      return actual;
    },

    async volcado() {
      return clonar({
        Cliente: db.clientes, Producto: db.productos, Venta: db.ventas, VentaDetalle: db.detalles,
        Pago: db.pagos, Seguimiento: db.seguimientos, Agregado: db.agregados,
      });
    },

    async pagoPorClave(clave) {
      const p = db.pagos.find((x) => x.clave === clave);
      return p ? clonar(p) : null;
    },

    async seguimientoPorClave(clave) {
      const s = db.seguimientos.find((x) => x.clave === clave);
      return s ? clonar(s) : null;
    },

    async clientePorNombre(nombre) {
      const n = nombre.toLowerCase();
      const c = db.clientes.find((x) => x.nombre.toLowerCase() === n);
      return c ? clonar(c) : null;
    },

    async listarClientes(q) {
      const t = (q ?? '').toLowerCase();
      return db.clientes
        .filter((c) => !t || c.nombre.toLowerCase().includes(t) || (c.telefono ?? '').includes(t) || (c.zona ?? '').toLowerCase().includes(t))
        .sort((a, b) => a.nombre.localeCompare(b.nombre))
        .map((c) => ({
          ...clonar(c),
          ventas: db.ventas
            .filter((v) => v.clienteId === c.id)
            .map((v) => conAgregados({ ...clonar(v), pagos: db.pagos.filter((p) => p.ventaId === v.id).map(clonar), agregados: agregadosDe(v.id) })),
        }));
    },

    async obtenerCliente(id) {
      const c = db.clientes.find((x) => x.id === id);
      if (!c) return null;
      const ventas = db.ventas
        .filter((v) => v.clienteId === id)
        .sort((a, b) => (a.fechaVenta < b.fechaVenta ? 1 : -1))
        .map((v) => {
          const { cliente, ...resto } = ventaCompleta(v);
          return resto;
        });
      return { ...clonar(c), ventas };
    },

    async clienteExiste(id) {
      return db.clientes.some((c) => c.id === id);
    },

    async crearCliente(datos) {
      const c = { id: ++seq.clientes, telefono: null, direccion: null, zona: null, notas: null, ...datos, creadoEn: ahora() };
      db.clientes.push(c);
      return clonar(c);
    },

    async actualizarCliente(id, datos) {
      const c = db.clientes.find((x) => x.id === id);
      Object.assign(c, datos);
      return clonar(c);
    },

    async todosLosClientes() {
      return db.clientes.slice().sort((a, b) => a.nombre.localeCompare(b.nombre)).map(clonar);
    },

    async listarVentas({ estado, clienteId } = {}) {
      return db.ventas
        .filter((v) => (!estado || v.estado === estado) && (!clienteId || v.clienteId === clienteId))
        .map(ventaCompleta);
    },

    async obtenerVenta(id) {
      const v = db.ventas.find((x) => x.id === id);
      return v ? ventaCompleta(v) : null;
    },

    async crearVenta({ detalles, ...datos }) {
      const v = { id: ++seq.ventas, ...clonar(datos), creadoEn: ahora() };
      db.ventas.push(v);
      guardarLineas(v.id, detalles);
      return ventaCompleta(v);
    },

    async actualizarVenta(id, { detalles, ...datos }) {
      const v = db.ventas.find((x) => x.id === id);
      Object.assign(v, clonar(datos));
      guardarLineas(id, detalles);
      return ventaCompleta(v);
    },

    // ---------- Productos ----------
    async listarProductos({ q, activo } = {}) {
      const t = (q ?? '').toLowerCase();
      return db.productos
        .filter((p) => activo === undefined || p.activo === activo)
        .filter((p) => !t || p.nombre.toLowerCase().includes(t) || (p.categoria ?? '').toLowerCase().includes(t))
        .sort((a, b) => a.nombre.localeCompare(b.nombre))
        .map(clonar);
    },

    async obtenerProducto(id) {
      const p = db.productos.find((x) => x.id === id);
      return p ? clonar(p) : null;
    },

    async productosPorIds(ids) {
      return db.productos.filter((p) => ids.includes(p.id)).map(clonar);
    },

    async productoActivoConNombre(nombre, exceptoId) {
      const n = nombre.toLowerCase();
      const p = db.productos.find((x) => x.activo && x.nombre.toLowerCase() === n && x.id !== exceptoId);
      return p ? clonar(p) : null;
    },

    async crearProducto(datos) {
      const p = {
        id: ++seq.productos,
        categoria: null,
        precioCuotas: null,
        precioContado: null,
        stockMinimo: 0,
        controlaStock: true,
        activo: true,
        ...clonar(datos),
        creadoEn: ahora(),
      };
      db.productos.push(p);
      return clonar(p);
    },

    async actualizarProducto(id, datos) {
      const p = db.productos.find((x) => x.id === id);
      Object.assign(p, clonar(datos));
      return clonar(p);
    },

    // ---------- Agregados ----------
    async obtenerAgregado(id) {
      const a = db.agregados.find((x) => x.id === id);
      return a ? clonar(a) : null;
    },

    async crearAgregado(ventaId, agregado, cambiosVenta) {
      db.agregados.push({ id: ++seq.agregados, ventaId, ...clonar(agregado), creadoEn: ahora() });
      Object.assign(db.ventas.find((v) => v.id === ventaId), cambiosVenta);
    },

    async eliminarAgregado(id, ventaId, estado) {
      db.agregados.splice(db.agregados.findIndex((x) => x.id === id), 1);
      db.ventas.find((v) => v.id === ventaId).estado = estado;
    },

    async obtenerPago(id) {
      const p = db.pagos.find((x) => x.id === id);
      return p ? clonar(p) : null;
    },

    async crearPago(ventaId, pago, estado) {
      const p = { id: ++seq.pagos, ventaId, ...clonar(pago), creadoEn: ahora() };
      db.pagos.push(p);
      db.ventas.find((v) => v.id === ventaId).estado = estado;
      return clonar(p);
    },

    async actualizarPago(id, cambios, ventaId, estado) {
      const p = db.pagos.find((x) => x.id === id);
      Object.assign(p, clonar(cambios));
      db.ventas.find((v) => v.id === ventaId).estado = estado;
      return clonar(p);
    },

    async eliminarPago(id, ventaId, estado) {
      db.pagos.splice(db.pagos.findIndex((x) => x.id === id), 1);
      db.ventas.find((v) => v.id === ventaId).estado = estado;
    },

    async obtenerSeguimiento(id) {
      const s = db.seguimientos.find((x) => x.id === id);
      return s ? clonar(s) : null;
    },

    async crearSeguimiento(ventaId, datos) {
      const s = { id: ++seq.seguimientos, ventaId, ...clonar(datos), creadoEn: ahora() };
      db.seguimientos.push(s);
      return clonar(s);
    },

    async actualizarSeguimiento(id, cambios) {
      const s = db.seguimientos.find((x) => x.id === id);
      Object.assign(s, clonar(cambios));
      return clonar(s);
    },

    async eliminarSeguimiento(id) {
      db.seguimientos.splice(db.seguimientos.findIndex((x) => x.id === id), 1);
    },
  };
  return repo;
}
