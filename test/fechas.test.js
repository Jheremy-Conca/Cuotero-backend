import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coincidePatron, diferenciaDias, hoyLima, normalizarPatron, parseFecha, proximaFechaPatron, sumarDias } from '../src/lib/fechas.js';

test('parseFecha rechaza fechas que no existen', () => {
  assert.throws(() => parseFecha('2026-02-30'));
  assert.throws(() => parseFecha('18/12/26'));
  assert.equal(parseFecha('2028-02-29').getUTCDate(), 29);
});

test('sumarDias y diferenciaDias cruzan meses y años', () => {
  assert.equal(sumarDias('2026-12-31', 1), '2027-01-01');
  assert.equal(diferenciaDias('2027-01-01', '2026-12-25'), 7);
});

test('hoyLima usa la hora de Lima, no la del servidor', () => {
  // 03:00 UTC del 19 = 22:00 del 18 en Lima
  assert.equal(hoyLima(new Date('2026-12-19T03:00:00Z')), '2026-12-18');
  assert.equal(hoyLima(new Date('2026-12-19T05:00:00Z')), '2026-12-19');
});

test('semanal: el próximo lunes, estrictamente después', () => {
  const lunes = { frecuencia: 'SEMANAL', diaSemana: 1 };
  assert.equal(proximaFechaPatron(lunes, '2026-12-14'), '2026-12-21'); // 14 es lunes
  assert.equal(proximaFechaPatron(lunes, '2026-12-16'), '2026-12-21');
});

test('quincenal 1 y 16', () => {
  const q = { frecuencia: 'QUINCENAL', diasMes: [1, 16] };
  assert.equal(proximaFechaPatron(q, '2026-12-02'), '2026-12-16');
  assert.equal(proximaFechaPatron(q, '2026-12-16'), '2027-01-01');
});

test('día 29-31 en un mes corto cae el último día del mes', () => {
  const m = { frecuencia: 'MENSUAL', diasMes: [31] };
  assert.equal(proximaFechaPatron(m, '2027-01-31'), '2027-02-28');
  assert.equal(proximaFechaPatron(m, '2027-02-28'), '2027-03-31');
  assert.equal(proximaFechaPatron({ frecuencia: 'QUINCENAL', diasMes: [15, 30] }, '2027-02-15'), '2027-02-28');
  assert.ok(coincidePatron('2028-02-29', { frecuencia: 'MENSUAL', diasMes: [30] }));
});

test('normalizarPatron valida y completa', () => {
  assert.deepEqual(normalizarPatron({ frecuencia: 'QUINCENAL' }), { diaSemana: null, diasMes: [1, 16] });
  assert.deepEqual(normalizarPatron({ frecuencia: 'QUINCENAL', diasMes: [16, 1] }).diasMes, [1, 16]);
  assert.deepEqual(normalizarPatron({ frecuencia: 'SEMANAL', diaSemana: 4 }), { diaSemana: 4, diasMes: [] });
  assert.throws(() => normalizarPatron({ frecuencia: 'SEMANAL' }));
  assert.throws(() => normalizarPatron({ frecuencia: 'MENSUAL', diasMes: [1, 2] }));
  assert.throws(() => normalizarPatron({ frecuencia: 'DIARIO' }));
});
