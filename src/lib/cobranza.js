// Lógica pura de cobranza (sin base de datos): fácil de probar.
// Entradas con fechas "YYYY-MM-DD" y montos como número.
import { proximaFechaPatron, diferenciaDias } from './fechas.js';

const redondear = (n) => Math.round(n * 100) / 100;

function ordenar(arr) {
  return [...arr].sort((a, b) => (a.fecha === b.fecha ? (a.id ?? 0) - (b.id ?? 0) : a.fecha < b.fecha ? -1 : 1));
}

export function calcularSaldo(venta, pagos) {
  const base = venta.saldoInicial != null ? venta.saldoInicial : venta.precioTotal - venta.inicial;
  return redondear(base - pagos.reduce((acc, p) => acc + p.monto, 0));
}

function patronDe(venta) {
  return { frecuencia: venta.frecuencia, diaSemana: venta.diaSemana, diasMes: venta.diasMes };
}

// Próxima fecha de cobro según el calendario pactado (sin mirar promesas).
// Después de un pago, vuelve al patrón: primera fecha posterior al cobro que ese pago atendió
// (o a la fecha del pago, si fue posterior).
export function calendarioPendiente(venta, pagos) {
  const ultimo = ordenar(pagos).at(-1);
  if (!ultimo) return venta.primerCobro ?? proximaFechaPatron(patronDe(venta), venta.fechaVenta);
  const base = ultimo.cobroAtendido && ultimo.cobroAtendido > ultimo.fecha ? ultimo.cobroAtendido : ultimo.fecha;
  return proximaFechaPatron(patronDe(venta), base);
}

// La promesa vigente es la del último seguimiento (si prometió pago) y solo
// mientras no haya un pago registrado desde ese día. La última promesa reemplaza a las anteriores.
export function promesaVigente(seguimientos, pagos) {
  const ultimo = ordenar(seguimientos).at(-1);
  if (!ultimo || ultimo.resultado !== 'PROMETIO_PAGO' || !ultimo.fechaPromesa) return null;
  const pagoPosterior = pagos.some((p) => p.fecha >= ultimo.fecha);
  return pagoPosterior ? null : ultimo;
}

// Situación del último aviso, solo si sigue en pie (no hubo pago desde ese día):
// 'NO_RESPONDIO' | 'SIN_FECHA' | 'PROMESA' (vigente, hoy o futura) | 'PROMESA_INCUMPLIDA' | null
export function estadoAviso(seguimientos, pagos, hoy) {
  const ultimo = ordenar(seguimientos).at(-1);
  if (!ultimo || pagos.some((p) => p.fecha >= ultimo.fecha)) return null;
  if (ultimo.resultado !== 'PROMETIO_PAGO') return ultimo.resultado;
  if (!ultimo.fechaPromesa) return null;
  return ultimo.fechaPromesa < hoy ? 'PROMESA_INCUMPLIDA' : 'PROMESA';
}

// categoria: 'atrasado' | 'tocaHoy' | 'promesaHoy' | 'promesaProxima' (prometió pagar más adelante) | 'oculto'
export function clasificarVenta(venta, pagos, seguimientos, hoy) {
  const saldo = calcularSaldo(venta, pagos);
  if (venta.estado !== 'ACTIVA' || saldo <= 0) return null;

  const promesa = promesaVigente(seguimientos, pagos);
  const origen = promesa ? 'promesa' : 'calendario';
  const fechaObjetivo = promesa ? promesa.fechaPromesa : calendarioPendiente(venta, pagos);

  let categoria;
  if (fechaObjetivo < hoy) categoria = 'atrasado';
  else if (fechaObjetivo === hoy) categoria = promesa ? 'promesaHoy' : 'tocaHoy';
  else categoria = promesa ? 'promesaProxima' : 'oculto';

  const ultimo = ordenar(seguimientos).at(-1);
  return {
    ventaId: venta.id,
    articulo: venta.articulo,
    saldo,
    cuotaPactada: venta.cuotaPactada,
    fechaObjetivo,
    origen,
    categoria,
    diasAtraso: categoria === 'atrasado' ? diferenciaDias(hoy, fechaObjetivo) : 0,
    aviso: estadoAviso(seguimientos, pagos, hoy),
    ultimoSeguimiento: ultimo
      ? { fecha: ultimo.fecha, resultado: ultimo.resultado, fechaPromesa: ultimo.fechaPromesa ?? null, nota: ultimo.nota ?? null }
      : null,
  };
}

// ventas: [{ ...venta, cliente, pagos, seguimientos }]
// Devuelve las listas agrupadas por cliente (un cliente con varios pedidos = una fila).
// proximasPromesas: clientes que prometieron pagar en una fecha futura (no se cobran hoy; solo para tenerlos a la vista).
export function armarCobranza(ventas, hoy) {
  const nombreLista = { tocaHoy: 'tocaHoy', atrasado: 'atrasados', promesaHoy: 'promesasHoy', promesaProxima: 'proximasPromesas' };
  const grupos = { tocaHoy: new Map(), atrasados: new Map(), promesasHoy: new Map(), proximasPromesas: new Map() };

  for (const v of ventas) {
    const r = clasificarVenta(v, v.pagos, v.seguimientos, hoy);
    if (!r || r.categoria === 'oculto') continue;
    const mapa = grupos[nombreLista[r.categoria]];
    if (!mapa.has(v.cliente.id)) {
      const { id, nombre, telefono, zona } = v.cliente;
      mapa.set(v.cliente.id, { cliente: { id, nombre, telefono, zona }, pedidos: [], totalSugerido: 0 });
    }
    const g = mapa.get(v.cliente.id);
    g.pedidos.push(r);
    g.totalSugerido = redondear(g.totalSugerido + Math.min(r.cuotaPactada, r.saldo));
  }

  const maxAtraso = (g) => Math.max(...g.pedidos.map((p) => p.diasAtraso));
  const porNombre = (a, b) => (a.cliente.zona ?? '').localeCompare(b.cliente.zona ?? '') || a.cliente.nombre.localeCompare(b.cliente.nombre);

  const tocaHoy = [...grupos.tocaHoy.values()].sort(porNombre);
  const promesasHoy = [...grupos.promesasHoy.values()].sort(porNombre);
  const atrasados = [...grupos.atrasados.values()].sort((a, b) => maxAtraso(b) - maxAtraso(a));
  const minPromesa = (g) => g.pedidos.reduce((m, p) => (p.fechaObjetivo < m ? p.fechaObjetivo : m), g.pedidos[0].fechaObjetivo);
  const proximasPromesas = [...grupos.proximasPromesas.values()].sort(
    (a, b) => (minPromesa(a) < minPromesa(b) ? -1 : minPromesa(a) > minPromesa(b) ? 1 : a.cliente.nombre.localeCompare(b.cliente.nombre)),
  );

  return {
    fecha: hoy,
    resumen: { tocaHoy: tocaHoy.length, promesasHoy: promesasHoy.length, atrasados: atrasados.length, proximasPromesas: proximasPromesas.length },
    tocaHoy,
    promesasHoy,
    atrasados,
    proximasPromesas,
  };
}
