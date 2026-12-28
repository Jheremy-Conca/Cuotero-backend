// Reglas para crear y corregir pedidos, pagos y seguimientos (R1, R3, R4, R5, R8).
// Pura: recibe objetos planos (fechas "YYYY-MM-DD", montos number) y devuelve
// lo que hay que guardar, o lanza ErrorApi. No toca la base de datos.
import { calcularSaldo, calendarioPendiente, clasificarVenta, lineaDeTiempo, montoAgregado, primerSaldoNegativo, promesaVigente } from './cobranza.js';
import { fechaCortaTexto } from './fechas.js';
import { normalizarPatron, parseFecha, sumarDias } from './fechas.js';
import { invalido, conflicto } from './errores.js';

const redondear = (n) => Math.round(n * 100) / 100;

function patronValido(datos) {
  try {
    return normalizarPatron(datos);
  } catch (e) {
    throw invalido(e.message);
  }
}

// Ordena por fecha y luego por id, igual que cobranza.js
export function ordenarPorFecha(arr) {
  return [...arr].sort((a, b) => (a.fecha === b.fecha ? (a.id ?? 0) - (b.id ?? 0) : a.fecha < b.fecha ? -1 : 1));
}

// ---------- Pedidos ----------

export const totalDetalles = (detalles) => redondear(detalles.reduce((acc, d) => acc + d.cantidad * d.precioUnitario, 0));
const igual = (a, b) => Math.abs(a - b) < 0.005;

// Un pago (o un cambio) no puede dejar el saldo negativo en ningún momento de la tarjeta.
function exigirSaldoNoNegativo(venta, pagos, mensaje) {
  const neg = primerSaldoNegativo(venta, pagos);
  if (neg) throw invalido(mensaje(neg), neg);
}
const msgPagoAntes = (m) => `Con esa fecha el saldo de la tarjeta quedaría negativo el ${fechaCortaTexto(m.fecha)}. Revisa la fecha o el monto.`;

// Resumen de las líneas para `articulo` (lo que muestran la cobranza y los listados)
export function resumenDetalles(detalles) {
  const txt = detalles.map((d) => (d.cantidad > 1 ? `${d.cantidad} × ${d.descripcion}` : d.descripcion)).join(' + ');
  return txt.length > 200 ? `${txt.slice(0, 199)}…` : txt;
}

/**
 * Líneas validadas por Zod -> líneas a guardar + `articulo`.
 * @param {object[]} detalles   [{ productoId?, descripcion?, cantidad, precioUnitario }]
 * @param {object[]} productos  productos del catálogo con esos ids
 * @param {Set<number>} [yaUsados] productos que el pedido ya tenía (se aceptan aunque estén archivados)
 */
export function prepararDetalles(detalles, productos, yaUsados = new Set()) {
  const porId = new Map(productos.map((p) => [p.id, p]));
  const lineas = detalles.map((d) => {
    if (!d.productoId) {
      return { productoId: null, descripcion: d.descripcion, cantidad: d.cantidad, precioUnitario: d.precioUnitario, cantidadRecogida: 0 };
    }
    const p = porId.get(d.productoId);
    if (!p) throw invalido('Uno de los productos ya no existe');
    if (!p.activo && !yaUsados.has(p.id)) throw invalido(`El producto “${p.nombre}” está archivado`);
    return { productoId: p.id, descripcion: p.nombre, cantidad: d.cantidad, precioUnitario: d.precioUnitario, cantidadRecogida: 0 };
  });
  return { detalles: lineas, articulo: resumenDetalles(lineas) };
}

// datos validados por Zod (crearVentaSchema). Devuelve los campos a guardar.
export function prepararVenta(datos) {
  const patron = patronValido(datos);
  if (datos.detalles && !igual(datos.precioTotal, totalDetalles(datos.detalles))) {
    throw invalido(`El precio total debe ser la suma de los productos (S/ ${totalDetalles(datos.detalles).toFixed(2)})`);
  }
  const inicial = datos.inicial ?? 0;
  if (inicial > datos.precioTotal) throw invalido('La inicial no puede ser mayor al precio total');
  if (datos.saldoInicial != null && datos.saldoInicial > datos.precioTotal) {
    throw invalido('El saldo actual no puede ser mayor al precio total');
  }
  if (datos.primerCobro && datos.primerCobro < datos.fechaVenta) {
    throw invalido('El próximo cobro no puede ser anterior a la fecha de venta');
  }
  const base = datos.saldoInicial != null ? datos.saldoInicial : datos.precioTotal - inicial;
  if (base <= 0) throw invalido('El pedido no tiene saldo por cobrar');
  return {
    clienteId: datos.clienteId,
    articulo: datos.articulo,
    ...(datos.detalles && { detalles: datos.detalles }),
    precioTotal: datos.precioTotal,
    precioContado: datos.precioContado ?? null,
    inicial,
    saldoInicial: datos.saldoInicial ?? null,
    cuotaPactada: datos.cuotaPactada,
    frecuencia: datos.frecuencia,
    ...patron,
    fechaVenta: datos.fechaVenta,
    primerCobro: datos.primerCobro ?? null,
    estado: 'ACTIVA',
    notas: datos.notas ?? null,
    fotoTarjetaUrl: datos.fotoTarjetaUrl ?? null,
  };
}

// venta: plana con pagos. cambios: validados por Zod (actualizarVentaSchema).
export function prepararCambiosVenta(venta, cambios) {
  if ('articulo' in cambios && !cambios.detalles && venta.detalles?.length) {
    throw invalido('Este pedido tiene productos: el artículo se arma con ellos');
  }
  const out = { ...cambios };
  // Con productos, el precio total es su suma: si cambian las líneas, el total las sigue.
  const conLineas = cambios.detalles ?? (venta.detalles?.length ? venta.detalles : null);
  if (conLineas) {
    const suma = totalDetalles(conLineas);
    const tocaTotal = 'precioTotal' in cambios && !igual(cambios.precioTotal, venta.precioTotal);
    if (cambios.detalles && !('precioTotal' in cambios)) out.precioTotal = suma;
    else if ((cambios.detalles || tocaTotal) && !igual(cambios.precioTotal, suma)) {
      throw invalido(`El precio total debe ser la suma de los productos (S/ ${suma.toFixed(2)})`);
    }
  }
  const fusion = { ...venta, ...out };

  if ('frecuencia' in cambios || 'diaSemana' in cambios || 'diasMes' in cambios) {
    // Al cambiar de frecuencia, se ignoran los días del patrón anterior
    const cambiaFrec = 'frecuencia' in cambios && cambios.frecuencia !== venta.frecuencia;
    const patron = patronValido({
      frecuencia: fusion.frecuencia,
      diaSemana: 'diaSemana' in cambios ? cambios.diaSemana : cambiaFrec ? undefined : venta.diaSemana,
      diasMes: 'diasMes' in cambios ? cambios.diasMes : cambiaFrec ? undefined : venta.diasMes,
    });
    out.frecuencia = fusion.frecuencia;
    Object.assign(out, patron);
  }

  if (fusion.inicial > fusion.precioTotal) throw invalido('La inicial no puede ser mayor al precio total');
  if ('fechaVenta' in cambios) {
    const registros = [...(venta.pagos ?? []), ...(venta.agregados ?? []), ...(venta.seguimientos ?? [])];
    const primero = registros.reduce((m, r) => (!m || r.fecha < m ? r.fecha : m), null);
    if (primero && fusion.fechaVenta > primero) {
      throw invalido(`La fecha de venta no puede ser posterior a lo ya anotado en la tarjeta (${fechaCortaTexto(primero)})`);
    }
  }
  if (fusion.primerCobro && fusion.primerCobro < fusion.fechaVenta) {
    throw invalido('El próximo cobro no puede ser anterior a la fecha de venta');
  }

  const saldo = calcularSaldo(fusion, venta.pagos);
  if (saldo < 0) throw invalido('Con esos montos el saldo quedaría negativo', { saldo });
  exigirSaldoNoNegativo(fusion, venta.pagos, (m) => `Con esos montos el saldo quedaría negativo el ${fechaCortaTexto(m.fecha)}`);

  if ('estado' in cambios) {
    if (cambios.estado === 'PAGADA' && saldo > 0) {
      throw conflicto('No se puede marcar como pagada: todavía tiene saldo');
    }
    if (cambios.estado === 'ACTIVA' && saldo <= 0) {
      throw conflicto('No se puede activar: el saldo ya es 0');
    }
  } else if (fusion.estado !== 'RECOGIDA') {
    // Si cambió el precio o el saldo de arranque, el estado sigue al saldo
    out.estado = saldo <= 0 ? 'PAGADA' : 'ACTIVA';
    if (out.estado === venta.estado) delete out.estado;
  }
  return out;
}

// ---------- Agregados (producto sumado a un pedido en curso) ----------

/**
 * @param {object} venta    plana con pagos y agregados
 * @param {object} datos    validados por crearAgregadoSchema, con `fecha` ya resuelta
 * @param {object|null} producto  del catálogo, si vino productoId
 * Devuelve { agregado, cambiosVenta } (cambiosVenta: estado y/o cuotaPactada)
 */
export function prepararAgregado(venta, datos, producto, hoy) {
  if (venta.estado === 'RECOGIDA') throw conflicto('Este pedido fue recogido: crea un pedido nuevo');
  if (datos.fecha > hoy) throw invalido('La fecha no puede ser futura');
  if (datos.fecha < venta.fechaVenta) throw invalido('La fecha no puede ser anterior a la venta');
  if (datos.productoId) {
    if (!producto) throw invalido('El producto ya no existe');
    if (!producto.activo) throw invalido(`El producto “${producto.nombre}” está archivado`);
  }
  const agregado = {
    fecha: datos.fecha,
    productoId: producto?.id ?? null,
    descripcion: producto?.nombre ?? datos.descripcion,
    cantidad: datos.cantidad ?? 1,
    precioUnitario: datos.precioUnitario,
    nota: datos.nota ?? null,
  };
  const cambiosVenta = {};
  if (venta.estado !== 'ACTIVA') cambiosVenta.estado = 'ACTIVA'; // un pedido pagado vuelve a tener saldo
  if (datos.cuotaPactada != null && datos.cuotaPactada !== venta.cuotaPactada) cambiosVenta.cuotaPactada = datos.cuotaPactada;
  const saldoDespues = calcularSaldo({ ...venta, agregados: [...(venta.agregados ?? []), agregado] }, venta.pagos);
  return { agregado, cambiosVenta, saldoDespues };
}

// Al quitar un agregado (si se anotó por error): no puede dejar el saldo negativo
export function estadoTrasBorrarAgregado(venta, agregadoId) {
  const otros = (venta.agregados ?? []).filter((a) => a.id !== agregadoId);
  const saldo = calcularSaldo({ ...venta, agregados: otros }, venta.pagos);
  if (saldo < 0) throw invalido('No se puede quitar: los pagos ya superan el saldo sin este producto', { saldo });
  exigirSaldoNoNegativo({ ...venta, agregados: otros }, venta.pagos, () => 'No se puede quitar: hay pagos que se hicieron a cuenta de este producto');
  return estadoSegunSaldo(venta.estado, saldo);
}

// ---------- Pagos (R3, R4) ----------

export function prepararPago(venta, datos, hoy) {
  if (venta.estado !== 'ACTIVA') throw conflicto('Solo se registran pagos en pedidos activos');
  if (datos.fecha > hoy) throw invalido('La fecha del pago no puede ser futura');
  if (datos.fecha < venta.fechaVenta) throw invalido('La fecha del pago es anterior a la venta');

  const saldo = calcularSaldo(venta, venta.pagos);
  if (datos.monto > saldo) throw invalido(`El monto supera el saldo (S/ ${saldo.toFixed(2)})`, { saldo });
  exigirSaldoNoNegativo(venta, [...venta.pagos, { id: Infinity, fecha: datos.fecha, monto: datos.monto }], msgPagoAntes);

  // Cobro del calendario que este pago atiende (mirando solo los pagos hasta esa fecha)
  const pagosPrevios = venta.pagos.filter((p) => p.fecha <= datos.fecha);
  const cobroAtendido = calendarioPendiente(venta, pagosPrevios);
  const saldoDespues = redondear(saldo - datos.monto);

  return {
    pago: {
      fecha: datos.fecha,
      monto: datos.monto,
      cobroAtendido,
      menorACuota: esMenorACuota(datos.monto, venta.cuotaPactada, saldo),
      nota: datos.nota ?? null,
    },
    saldoDespues,
    estado: saldoDespues <= 0 ? 'PAGADA' : 'ACTIVA',
  };
}

// Pagar todo lo que queda, aunque sea menos que la cuota, no es "menor a la cuota".
function esMenorACuota(monto, cuota, saldoAntes) {
  return monto < Math.min(cuota, saldoAntes);
}

// Corregir un pago (monto, fecha, nota). Devuelve cambios del pago y el nuevo estado.
export function prepararCambiosPago(venta, pago, cambios, hoy) {
  const nuevo = { ...pago, ...cambios };
  if (nuevo.fecha > hoy) throw invalido('La fecha del pago no puede ser futura');
  if (nuevo.fecha < venta.fechaVenta) throw invalido('La fecha del pago es anterior a la venta');

  const otros = venta.pagos.filter((p) => p.id !== pago.id);
  const saldoSinEste = calcularSaldo(venta, otros);
  if (nuevo.monto > saldoSinEste) {
    throw invalido(`El monto supera el saldo (S/ ${saldoSinEste.toFixed(2)})`, { saldo: saldoSinEste });
  }
  exigirSaldoNoNegativo(venta, [...otros, nuevo], msgPagoAntes);
  const out = { ...cambios, menorACuota: esMenorACuota(nuevo.monto, venta.cuotaPactada, saldoSinEste) };
  if ('fecha' in cambios && cambios.fecha !== pago.fecha) {
    out.cobroAtendido = calendarioPendiente(venta, otros.filter((p) => p.fecha <= nuevo.fecha));
  }
  const saldoDespues = redondear(saldoSinEste - nuevo.monto);
  return { cambios: out, estado: estadoSegunSaldo(venta.estado, saldoDespues) };
}

// Al borrar un pago: PAGADA vuelve a ACTIVA si el saldo es > 0 (diagrama de ciclo de vida)
export function estadoTrasBorrarPago(venta, pagoId) {
  const saldo = calcularSaldo(venta, venta.pagos.filter((p) => p.id !== pagoId));
  return estadoSegunSaldo(venta.estado, saldo);
}

function estadoSegunSaldo(estadoActual, saldo) {
  if (estadoActual === 'RECOGIDA') return 'RECOGIDA';
  return saldo <= 0 ? 'PAGADA' : 'ACTIVA';
}

// ---------- Seguimientos (R5) ----------

export const MAX_DIAS_PROMESA = 90;

export function validarSeguimiento({ fecha, resultado, fechaPromesa }, hoy, fechaVenta) {
  if (fecha > hoy) throw invalido('La fecha del seguimiento no puede ser futura');
  if (fechaVenta && fecha < fechaVenta) throw invalido('La fecha del seguimiento es anterior a la venta');
  if (resultado === 'PROMETIO_PAGO') {
    if (!fechaPromesa) throw invalido('Indica la fecha en que prometió pagar');
    if (fechaPromesa < fecha) throw invalido('La fecha prometida no puede ser anterior al seguimiento');
    if (fechaPromesa > sumarDias(fecha, MAX_DIAS_PROMESA)) throw invalido('La fecha prometida no puede pasar de 3 meses');
  } else if (fechaPromesa) {
    throw invalido('Solo se indica fecha prometida cuando el cliente prometió pagar');
  }
}

export function prepararSeguimiento(venta, datos, hoy) {
  if (venta.estado !== 'ACTIVA') throw conflicto('Solo se registran seguimientos en pedidos activos');
  validarSeguimiento(datos, hoy, venta.fechaVenta);
  return {
    fecha: datos.fecha,
    resultado: datos.resultado,
    fechaPromesa: datos.resultado === 'PROMETIO_PAGO' ? datos.fechaPromesa : null,
    nota: datos.nota ?? null,
  };
}

export function prepararCambiosSeguimiento(seguimiento, cambios, hoy, fechaVenta) {
  const nuevo = { ...seguimiento, ...cambios };
  if (nuevo.resultado !== 'PROMETIO_PAGO') nuevo.fechaPromesa = null;
  validarSeguimiento(nuevo, hoy, fechaVenta);
  const out = { ...cambios };
  if (nuevo.resultado !== 'PROMETIO_PAGO') out.fechaPromesa = null;
  return out;
}

// ---------- Vistas ----------

// La clave de idempotencia no se devuelve (solo sirve para reconocer reintentos)
export function sinClave(obj) {
  if (!obj) return obj;
  const { clave, ...resto } = obj;
  return resto;
}

// Pagos y agregados con el saldo que queda después de cada uno (como la columna SALDO de la tarjeta).
export function historialConSaldo(venta) {
  const tl = lineaDeTiempo(venta, venta.pagos);
  const de = (tipo) => tl.filter((m) => m.tipo === tipo).map((m) => ({ ...m.item, saldoDespues: m.saldoDespues }));
  return { pagos: de('pago'), agregados: de('agregado').map((a) => ({ ...a, monto: montoAgregado(a) })) };
}

// Estado de cobro de un pedido (para la ficha y el cliente).
export function estadoCobro(venta, hoy) {
  const saldo = calcularSaldo(venta, venta.pagos);
  const promesa = promesaVigente(venta.seguimientos ?? [], venta.pagos);
  const base = { saldo, proximoCobro: null, origen: null, categoria: null, diasAtraso: 0, promesa: null };
  if (venta.estado !== 'ACTIVA' || saldo <= 0) return base;
  const r = clasificarVenta(venta, venta.pagos, venta.seguimientos ?? [], hoy);
  return {
    saldo,
    proximoCobro: r.fechaObjetivo,
    origen: r.origen,
    categoria: r.categoria,
    diasAtraso: r.diasAtraso,
    promesa: promesa ? { fecha: promesa.fecha, fechaPromesa: promesa.fechaPromesa, nota: promesa.nota ?? null } : null,
  };
}

// Valida que un string sea fecha real (para Zod)
export function esFechaValida(s) {
  try {
    parseFecha(s);
    return true;
  } catch {
    return false;
  }
}
