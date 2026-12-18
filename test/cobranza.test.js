import { test } from 'node:test';
import assert from 'node:assert/strict';
import { armarCobranza, calcularSaldo, calendarioPendiente, clasificarVenta, estadoAviso, promesaVigente } from '../src/lib/cobranza.js';
import { registrarPagos, tarjetas, ventaDeTarjeta } from './ayuda.js';

// ---------- Apéndice C: los saldos calculados = los escritos a mano ----------
for (const t of tarjetas) {
  test(`tarjeta ${t.tarjeta}: saldo tras cada pago coincide con la tarjeta`, () => {
    const { venta, saldos } = registrarPagos(t);
    assert.deepEqual(saldos, t.pagos.map((p) => p.saldoEnTarjeta));
    assert.equal(calcularSaldo(venta, venta.pagos), t.pagos.at(-1).saldoEnTarjeta);
    assert.equal(venta.estado, 'ACTIVA');
  });
}

test('R3: pagos menores a la cuota se marcan, sin cambiar el calendario', () => {
  const { venta } = registrarPagos(tarjetas.find((t) => t.tarjeta === 'D'));
  const menores = venta.pagos.filter((p) => p.menorACuota).map((p) => p.monto);
  assert.equal(menores.length, 9);
  assert.ok(menores.every((m) => m === 50));
});

const C = () => registrarPagos(tarjetas.find((t) => t.tarjeta === 'C')).venta;
const cliente = (id, nombre, zona) => ({ id, nombre, telefono: null, zona });

test('R4 tarjeta C (jueves): sin pagos el primer cobro es el jueves siguiente a la venta', () => {
  const v = ventaDeTarjeta(tarjetas.find((t) => t.tarjeta === 'C'));
  assert.equal(calendarioPendiente(v, []), '2026-12-17');
});

test('R4 tarjeta C: el pago del día de la venta atiende el cobro del 17, el siguiente es el 24', () => {
  const v = C();
  assert.equal(v.pagos[0].cobroAtendido, '2026-12-17');
  assert.equal(calendarioPendiente(v, v.pagos), '2026-12-24');
  assert.equal(clasificarVenta(v, v.pagos, [], '2026-12-18').categoria, 'oculto');
  assert.equal(clasificarVenta(v, v.pagos, [], '2026-12-24').categoria, 'tocaHoy');
  const r = clasificarVenta(v, v.pagos, [], '2026-12-28');
  assert.equal(r.categoria, 'atrasado');
  assert.equal(r.diasAtraso, 4);
});

test('R4: un pago tardío no salta cobros futuros', () => {
  const lunes = { id: 1, frecuencia: 'SEMANAL', diaSemana: 1, diasMes: [], fechaVenta: '2026-11-30', precioTotal: 500, inicial: 0, cuotaPactada: 50, estado: 'ACTIVA' };
  // debía el lunes 7, paga el miércoles 9 => el siguiente es el lunes 14
  const pagos = [{ id: 1, fecha: '2026-12-09', monto: 50, cobroAtendido: '2026-12-07' }];
  assert.equal(calendarioPendiente(lunes, pagos), '2026-12-14');
  // pago adelantado el sábado 5 atiende el lunes 7 => el siguiente es el 14
  assert.equal(calendarioPendiente(lunes, [{ id: 1, fecha: '2026-12-05', monto: 50, cobroAtendido: '2026-12-07' }]), '2026-12-14');
});

test('R4: con primerCobro (tarjeta migrada) el primer cobro es ese', () => {
  const v = { ...ventaDeTarjeta(tarjetas.find((t) => t.tarjeta === 'B')), primerCobro: '2026-12-21' };
  assert.equal(calendarioPendiente(v, []), '2026-12-21');
});

// ---------- R5: promesas ----------
const segs = (...xs) => xs.map((x, i) => ({ id: i + 1, ...x }));

test('R5: promesa vigente saca al cliente de la cobranza (queda en próximas promesas) hasta la fecha prometida', () => {
  const v = C(); // le toca el 24
  const s = segs({ fecha: '2026-12-24', resultado: 'PROMETIO_PAGO', fechaPromesa: '2026-12-31' });
  const antes = clasificarVenta(v, v.pagos, s, '2026-12-28');
  assert.equal(antes.categoria, 'promesaProxima');
  assert.equal(antes.fechaObjetivo, '2026-12-31');
  assert.equal(antes.aviso, 'PROMESA');
  assert.equal(clasificarVenta(v, v.pagos, s, '2026-12-31').categoria, 'promesaHoy');
  const tarde = clasificarVenta(v, v.pagos, s, '2027-01-03');
  assert.equal(tarde.categoria, 'atrasado');
  assert.equal(tarde.diasAtraso, 3); // cuenta desde la fecha prometida
  assert.equal(tarde.origen, 'promesa');
  assert.equal(tarde.aviso, 'PROMESA_INCUMPLIDA');
});

test('aviso: último seguimiento vigente; un pago desde ese día lo borra', () => {
  const s = segs({ fecha: '2026-12-24', resultado: 'NO_RESPONDIO' });
  assert.equal(estadoAviso(s, [], '2026-12-28'), 'NO_RESPONDIO');
  assert.equal(estadoAviso(segs({ fecha: '2026-12-24', resultado: 'SIN_FECHA' }), [], '2026-12-28'), 'SIN_FECHA');
  assert.equal(estadoAviso(s, [{ id: 1, fecha: '2026-12-24', monto: 10 }], '2026-12-28'), null);
  assert.equal(estadoAviso([], [], '2026-12-28'), null);
  const v = C();
  assert.equal(clasificarVenta(v, v.pagos, [], '2026-12-28').aviso, null);
  // sin promesa y con cobro futuro sigue oculto (no es "próxima promesa")
  assert.equal(clasificarVenta(v, v.pagos, s, '2026-12-11').categoria, 'oculto');
});

test('R5: la última promesa reemplaza a las anteriores', () => {
  const s = segs(
    { fecha: '2026-12-24', resultado: 'PROMETIO_PAGO', fechaPromesa: '2026-12-26' },
    { fecha: '2026-12-26', resultado: 'PROMETIO_PAGO', fechaPromesa: '2027-01-02' },
  );
  assert.equal(promesaVigente(s, []).fechaPromesa, '2027-01-02');
});

test('R5: un pago cierra la promesa y vuelve al calendario', () => {
  const v = C();
  const s = segs({ fecha: '2026-12-24', resultado: 'PROMETIO_PAGO', fechaPromesa: '2026-12-31' });
  const pagos = [...v.pagos, { id: 2, fecha: '2026-12-26', monto: 50, cobroAtendido: '2026-12-24' }];
  assert.equal(promesaVigente(s, pagos), null);
  const r = clasificarVenta(v, pagos, s, '2026-12-31');
  assert.equal(r.origen, 'calendario');
  assert.equal(r.fechaObjetivo, '2026-12-31'); // jueves siguiente al 26
  assert.equal(r.categoria, 'tocaHoy');
});

test('R5: un seguimiento sin fecha posterior cancela la promesa', () => {
  const v = C();
  const s = segs(
    { fecha: '2026-12-24', resultado: 'PROMETIO_PAGO', fechaPromesa: '2027-01-10' },
    { fecha: '2026-12-26', resultado: 'NO_RESPONDIO' },
  );
  assert.equal(promesaVigente(s, v.pagos), null);
  const r = clasificarVenta(v, v.pagos, s, '2026-12-28');
  assert.equal(r.categoria, 'atrasado');
  assert.equal(r.fechaObjetivo, '2026-12-24');
  assert.equal(r.ultimoSeguimiento.resultado, 'NO_RESPONDIO');
});

// ---------- R6 / R8 ----------
test('R6: agrupa por cliente, suma min(cuota, saldo) y ordena', () => {
  const base = { frecuencia: 'SEMANAL', diaSemana: 5, diasMes: [], fechaVenta: '2026-12-01', inicial: 0, estado: 'ACTIVA', seguimientos: [], pagos: [] };
  const ana = cliente(1, 'Ana', 'Zapán');
  const beto = cliente(2, 'Beto', 'El Progreso');
  const ventas = [
    { ...base, id: 1, cliente: ana, articulo: 'Ropero', precioTotal: 500, cuotaPactada: 50, primerCobro: '2026-12-18' },
    { ...base, id: 2, cliente: ana, articulo: 'Cubrecama', precioTotal: 30, cuotaPactada: 50, primerCobro: '2026-12-18' },
    { ...base, id: 3, cliente: beto, articulo: 'Mesa', precioTotal: 300, cuotaPactada: 30, primerCobro: '2026-12-18' },
    { ...base, id: 4, cliente: beto, articulo: 'Silla', precioTotal: 100, cuotaPactada: 20, primerCobro: '2026-12-04' },
    { ...base, id: 5, cliente: cliente(3, 'Carla', null), articulo: 'Cama', precioTotal: 100, cuotaPactada: 20, primerCobro: '2026-12-11' },
    { ...base, id: 6, cliente: ana, articulo: 'Recogido', precioTotal: 100, cuotaPactada: 20, primerCobro: '2026-12-01', estado: 'RECOGIDA' },
  ];
  const r = armarCobranza(ventas, '2026-12-18');
  assert.deepEqual(r.resumen, { tocaHoy: 2, promesasHoy: 0, atrasados: 2, proximasPromesas: 0 });
  assert.deepEqual(r.tocaHoy.map((g) => g.cliente.nombre), ['Beto', 'Ana']); // por zona: El Progreso < Zapán
  assert.equal(r.tocaHoy[1].totalSugerido, 80); // 50 + min(50, 30)
  assert.equal(r.tocaHoy[1].pedidos.length, 2);
  assert.deepEqual(r.atrasados.map((g) => [g.cliente.nombre, g.pedidos[0].diasAtraso]), [['Beto', 14], ['Carla', 7]]);
});

test('próximas promesas: agrupadas por cliente y ordenadas por fecha prometida', () => {
  const base = { frecuencia: 'SEMANAL', diaSemana: 5, diasMes: [], fechaVenta: '2026-12-01', inicial: 0, estado: 'ACTIVA', pagos: [], primerCobro: '2026-12-11' };
  const prom = (id, f) => [{ id, fecha: '2026-12-18', resultado: 'PROMETIO_PAGO', fechaPromesa: f }];
  const ventas = [
    { ...base, id: 1, cliente: cliente(1, 'Ana', null), articulo: 'Ropero', precioTotal: 500, cuotaPactada: 50, seguimientos: prom(1, '2026-12-30') },
    { ...base, id: 2, cliente: cliente(2, 'Beto', null), articulo: 'Mesa', precioTotal: 300, cuotaPactada: 30, seguimientos: prom(2, '2026-12-22') },
    { ...base, id: 3, cliente: cliente(3, 'Carla', null), articulo: 'Cama', precioTotal: 100, cuotaPactada: 20, seguimientos: [{ id: 3, fecha: '2026-12-18', resultado: 'NO_RESPONDIO' }] },
  ];
  const r = armarCobranza(ventas, '2026-12-18');
  assert.deepEqual(r.resumen, { tocaHoy: 0, promesasHoy: 0, atrasados: 1, proximasPromesas: 2 });
  assert.deepEqual(r.proximasPromesas.map((g) => [g.cliente.nombre, g.pedidos[0].fechaObjetivo]), [['Beto', '2026-12-22'], ['Ana', '2026-12-30']]);
  assert.equal(r.atrasados[0].pedidos[0].aviso, 'NO_RESPONDIO');
});

test('R8: pedidos pagados no aparecen en la cobranza', () => {
  const v = { ...C(), estado: 'PAGADA' };
  assert.equal(clasificarVenta(v, v.pagos, [], '2027-03-01'), null);
});
