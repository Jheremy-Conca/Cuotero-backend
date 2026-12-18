// Utilidades de prueba: carga las tarjetas del Apéndice C y simula registrar sus pagos
// uno por uno con la misma lógica que usa la API (prepararPago).
import { readFileSync } from 'node:fs';
import { prepararPago, prepararVenta } from '../src/lib/operaciones.js';

export const tarjetas = JSON.parse(readFileSync(new URL('./tarjetas.json', import.meta.url))).ventas;

// La tarjeta A no trae patrón ni cuota: se completa con lo que dice la tarjeta (16 y 01, cuota 100)
const PATRON_A = { frecuencia: 'QUINCENAL', diasMes: [1, 16], cuotaPactada: 100, fechaVenta: '2023-12-05' };

export function ventaDeTarjeta(t, id = 1) {
  const datos = { clienteId: 1, ...(t.tarjeta === 'A' ? PATRON_A : {}), ...t };
  delete datos.pagos;
  delete datos.tarjeta;
  return { id, ...prepararVenta(datos), pagos: [], seguimientos: [] };
}

// Registra los pagos de la tarjeta en orden; devuelve la venta y el saldo después de cada pago
export function registrarPagos(t, id = 1) {
  const venta = ventaDeTarjeta(t, id);
  const saldos = [];
  let n = 0;
  for (const p of t.pagos) {
    const r = prepararPago(venta, { fecha: p.fecha, monto: p.monto }, p.fecha);
    venta.pagos.push({ id: ++n, ventaId: id, ...r.pago });
    venta.estado = r.estado;
    saldos.push(r.saldoDespues);
  }
  return { venta, saldos };
}
