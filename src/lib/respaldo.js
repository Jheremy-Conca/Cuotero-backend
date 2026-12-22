// Respaldo completo (para el Excel que descarga el dueño): todo en filas planas,
// con el saldo y el próximo cobro ya calculados. Sin Hono ni Prisma.
import { calcularSaldo, montoAgregado } from './cobranza.js';
import { estadoCobro } from './operaciones.js';

const r2 = (n) => Math.round(n * 100) / 100;
const suma = (lista, f) => r2(lista.reduce((acc, x) => acc + f(x), 0));

export function armarRespaldo({ clientes, ventas, productos }, hoy) {
  const nombreCliente = new Map(clientes.map((c) => [c.id, c.nombre]));
  const pagos = [];
  const agregados = [];
  const seguimientos = [];

  const pedidos = ventas
    .slice()
    .sort((a, b) => a.id - b.id)
    .map((v) => {
      const cliente = nombreCliente.get(v.clienteId) ?? '';
      const articulo = v.articuloBase ?? v.articulo;
      const ref = { pedidoId: v.id, cliente, articulo };
      for (const p of v.pagos ?? []) pagos.push({ ...ref, id: p.id, fecha: p.fecha, monto: p.monto, nota: p.nota ?? null });
      for (const a of v.agregados ?? []) {
        agregados.push({ ...ref, id: a.id, fecha: a.fecha, producto: a.descripcion, cantidad: a.cantidad, precioUnitario: a.precioUnitario, total: montoAgregado(a), nota: a.nota ?? null });
      }
      for (const s of v.seguimientos ?? []) {
        seguimientos.push({ ...ref, id: s.id, fecha: s.fecha, resultado: s.resultado, fechaPromesa: s.fechaPromesa ?? null, nota: s.nota ?? null });
      }
      const cobro = estadoCobro({ ...v, pagos: v.pagos ?? [], seguimientos: v.seguimientos ?? [] }, hoy);
      return {
        id: v.id,
        clienteId: v.clienteId,
        cliente,
        articulo,
        articuloCompleto: v.articulo,
        fechaVenta: v.fechaVenta,
        precioTotal: v.precioTotal,
        precioContado: v.precioContado ?? null,
        inicial: v.inicial ?? 0,
        saldoInicial: v.saldoInicial ?? null,
        agregado: suma(v.agregados ?? [], montoAgregado),
        pagado: suma(v.pagos ?? [], (p) => p.monto),
        saldo: calcularSaldo(v, v.pagos ?? []),
        cuotaPactada: v.cuotaPactada,
        frecuencia: v.frecuencia,
        diaSemana: v.diaSemana ?? null,
        diasMes: v.diasMes ?? [],
        primerCobro: v.primerCobro ?? null,
        proximoCobro: cobro.proximoCobro,
        diasAtraso: cobro.diasAtraso,
        estado: v.estado,
        notas: v.notas ?? null,
      };
    });

  const porFecha = (a, b) => (a.fecha === b.fecha ? a.pedidoId - b.pedidoId || a.id - b.id : a.fecha < b.fecha ? -1 : 1);
  pagos.sort(porFecha);
  agregados.sort(porFecha);
  seguimientos.sort(porFecha);

  const activos = pedidos.filter((p) => p.estado === 'ACTIVA');
  const filasClientes = clientes
    .slice()
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
    .map((c) => {
      const suyos = activos.filter((p) => p.clienteId === c.id);
      return {
        id: c.id,
        nombre: c.nombre,
        telefono: c.telefono ?? null,
        direccion: c.direccion ?? null,
        zona: c.zona ?? null,
        notas: c.notas ?? null,
        pedidosActivos: suyos.length,
        deuda: suma(suyos, (p) => p.saldo),
      };
    });

  return {
    fecha: hoy,
    resumen: {
      clientes: clientes.length,
      pedidos: pedidos.length,
      pedidosActivos: activos.length,
      deudaTotal: suma(activos, (p) => p.saldo),
      totalCobrado: suma(pagos, (p) => p.monto),
      atrasados: activos.filter((p) => p.diasAtraso > 0).length,
    },
    clientes: filasClientes,
    pedidos: pedidos.map(({ clienteId, ...p }) => p),
    pagos,
    agregados,
    seguimientos,
    productos: productos
      .slice()
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
      .map((p) => ({ id: p.id, nombre: p.nombre, categoria: p.categoria ?? null, activo: p.activo })),
  };
}
