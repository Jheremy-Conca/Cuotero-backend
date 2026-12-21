// Conversión entre filas de Prisma (Decimal, Date) y objetos planos de la API
// (montos como number, fechas como "YYYY-MM-DD"). Sin dependencias de Prisma.

export function aNumero(v) {
  if (v == null) return null;
  return typeof v === 'number' ? v : Number(v.toString());
}

// Fecha @db.Date (Date a medianoche UTC) -> "YYYY-MM-DD"
export function aFecha(v) {
  if (v == null) return null;
  if (typeof v === 'string') return v.slice(0, 10);
  return v.toISOString().slice(0, 10);
}

// "YYYY-MM-DD" -> Date a medianoche UTC (lo que espera una columna @db.Date)
export function aDate(s) {
  if (s == null) return null;
  return new Date(`${s}T00:00:00.000Z`);
}

function aInstante(v) {
  if (v == null) return null;
  return typeof v === 'string' ? v : v.toISOString();
}

export function mapCliente(c) {
  if (!c) return null;
  return {
    id: c.id,
    nombre: c.nombre,
    telefono: c.telefono ?? null,
    direccion: c.direccion ?? null,
    zona: c.zona ?? null,
    notas: c.notas ?? null,
    creadoEn: aInstante(c.creadoEn),
  };
}

export function mapPago(p) {
  return {
    id: p.id,
    ventaId: p.ventaId,
    fecha: aFecha(p.fecha),
    monto: aNumero(p.monto),
    cobroAtendido: aFecha(p.cobroAtendido),
    menorACuota: Boolean(p.menorACuota),
    nota: p.nota ?? null,
    creadoEn: aInstante(p.creadoEn),
  };
}

export function mapSeguimiento(s) {
  return {
    id: s.id,
    ventaId: s.ventaId,
    fecha: aFecha(s.fecha),
    resultado: s.resultado,
    fechaPromesa: aFecha(s.fechaPromesa),
    nota: s.nota ?? null,
    creadoEn: aInstante(s.creadoEn),
  };
}

export function mapProducto(p) {
  if (!p) return null;
  return {
    id: p.id,
    nombre: p.nombre,
    categoria: p.categoria ?? null,
    precioCuotas: aNumero(p.precioCuotas),
    precioContado: aNumero(p.precioContado),
    stockMinimo: p.stockMinimo ?? 0,
    controlaStock: p.controlaStock ?? true,
    activo: p.activo ?? true,
    creadoEn: aInstante(p.creadoEn),
  };
}

export function mapDetalle(d) {
  return {
    id: d.id,
    ventaId: d.ventaId,
    productoId: d.productoId ?? null,
    descripcion: d.descripcion,
    cantidad: d.cantidad,
    precioUnitario: aNumero(d.precioUnitario),
    cantidadRecogida: d.cantidadRecogida ?? 0,
  };
}

export function mapAgregado(a) {
  return {
    id: a.id,
    ventaId: a.ventaId,
    fecha: aFecha(a.fecha),
    productoId: a.productoId ?? null,
    descripcion: a.descripcion,
    cantidad: a.cantidad ?? 1,
    precioUnitario: aNumero(a.precioUnitario),
    nota: a.nota ?? null,
    creadoEn: aInstante(a.creadoEn),
  };
}

// Lo que muestran la cobranza y los listados: el artículo de la venta más lo que se agregó después.
// `articuloBase` es lo guardado en la venta (lo que se edita).
export function conAgregados(venta) {
  if (!venta.agregados) return venta;
  const extra = venta.agregados.map((a) => (a.cantidad > 1 ? `${a.cantidad} × ${a.descripcion}` : a.descripcion));
  const txt = [venta.articulo, ...extra].join(' + ');
  return { ...venta, articuloBase: venta.articulo, articulo: txt.length > 200 ? `${txt.slice(0, 199)}…` : txt };
}

// Venta con (opcionalmente) cliente, pagos y seguimientos incluidos.
export function mapVenta(v) {
  if (!v) return null;
  const out = {
    id: v.id,
    clienteId: v.clienteId,
    articulo: v.articulo,
    precioTotal: aNumero(v.precioTotal),
    precioContado: aNumero(v.precioContado),
    inicial: aNumero(v.inicial) ?? 0,
    saldoInicial: aNumero(v.saldoInicial),
    cuotaPactada: aNumero(v.cuotaPactada),
    frecuencia: v.frecuencia,
    diaSemana: v.diaSemana ?? null,
    diasMes: v.diasMes ?? [],
    fechaVenta: aFecha(v.fechaVenta),
    primerCobro: aFecha(v.primerCobro),
    estado: v.estado,
    notas: v.notas ?? null,
    fotoTarjetaUrl: v.fotoTarjetaUrl ?? null,
    creadoEn: aInstante(v.creadoEn),
  };
  if (v.cliente) out.cliente = mapCliente(v.cliente);
  if (v.pagos) out.pagos = v.pagos.map(mapPago);
  if (v.seguimientos) out.seguimientos = v.seguimientos.map(mapSeguimiento);
  if (v.detalles) out.detalles = v.detalles.map(mapDetalle);
  if (v.agregados) out.agregados = v.agregados.map(mapAgregado);
  return conAgregados(out);
}

// Objeto plano de la API -> datos para Prisma (solo las claves presentes).
const CAMPOS_FECHA = new Set(['fechaVenta', 'primerCobro', 'fecha', 'cobroAtendido', 'fechaPromesa']);

export function aDatosPrisma(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    out[k] = CAMPOS_FECHA.has(k) ? aDate(v) : v;
  }
  return out;
}
