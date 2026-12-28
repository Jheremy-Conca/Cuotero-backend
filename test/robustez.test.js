// Pagos con mala señal (reintentos, envíos simultáneos) y validaciones de fechas y nombres.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { crearApp } from '../src/app.js';
import { repoMemoria } from '../src/repos/memoria.js';

const ENV = { OWNER_EMAIL: 'dueno@example.com', WEB_ORIGIN: 'http://localhost:3000' };
let repo, app;

beforeEach(() => {
  repo = repoMemoria();
  app = crearApp({ repo: () => repo, verificarToken: async () => 'dueno@example.com', hoy: () => '2026-12-28' });
});

async function api(metodo, ruta, body) {
  const res = await app.request(
    `/api${ruta}`,
    { method: metodo, headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) },
    ENV,
  );
  return { status: res.status, body: await res.json() };
}

async function pedido(extra = {}) {
  const { body: cli } = await api('POST', '/clientes', { nombre: 'Clienta Inventada' });
  const { body: v } = await api('POST', '/ventas', {
    clienteId: cli.id, articulo: 'Colchón de prueba', precioTotal: 150, cuotaPactada: 50,
    frecuencia: 'SEMANAL', diaSemana: 1, fechaVenta: '2026-12-01', ...extra,
  });
  return v;
}

test('el mismo pago enviado dos veces (misma clave) se guarda una sola vez', async () => {
  const v = await pedido();
  const body = { clave: 'pago-0001-abcd', monto: 50, fecha: '2026-12-28' };
  const a = await api('POST', `/ventas/${v.id}/pagos`, body);
  const b = await api('POST', `/ventas/${v.id}/pagos`, body);
  assert.equal(a.status, 201);
  assert.equal(b.status, 200);
  assert.equal(b.body.repetido, true);
  assert.equal(b.body.pago.id, a.body.pago.id);
  assert.equal(b.body.saldo, 100);
  assert.equal(a.body.pago.clave, undefined);
  assert.equal((await api('GET', `/ventas/${v.id}`)).body.pagos.length, 1);
});

test('reintento del pago que terminó de pagar el pedido: no falla por "pedido pagado"', async () => {
  const v = await pedido();
  const body = { clave: 'pago-final-0001', monto: 150 };
  assert.equal((await api('POST', `/ventas/${v.id}/pagos`, body)).status, 201);
  const b = await api('POST', `/ventas/${v.id}/pagos`, body);
  assert.equal(b.status, 200);
  assert.equal(b.body.estado, 'PAGADA');
});

test('dos pagos simultáneos no pueden pasar el saldo', async () => {
  const v = await pedido();
  const [a, b] = await Promise.all([
    api('POST', `/ventas/${v.id}/pagos`, { clave: 'simultaneo-a1', monto: 100 }),
    api('POST', `/ventas/${v.id}/pagos`, { clave: 'simultaneo-b2', monto: 100 }),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [201, 400]);
  assert.equal((await api('GET', `/ventas/${v.id}`)).body.cobro.saldo, 50);
});

test('el mismo seguimiento enviado dos veces se guarda una sola vez', async () => {
  const v = await pedido();
  const body = { clave: 'seg-0001-abcd', resultado: 'NO_RESPONDIO' };
  assert.equal((await api('POST', `/ventas/${v.id}/seguimientos`, body)).status, 201);
  assert.equal((await api('POST', `/ventas/${v.id}/seguimientos`, body)).status, 200);
  assert.equal((await api('GET', `/ventas/${v.id}`)).body.seguimientos.length, 1);
});

test('quincenal con los dos días iguales se rechaza', async () => {
  const { body: cli } = await api('POST', '/clientes', { nombre: 'Otra Inventada' });
  const r = await api('POST', '/ventas', {
    clienteId: cli.id, articulo: 'Mesa', precioTotal: 100, cuotaPactada: 50, frecuencia: 'QUINCENAL', diasMes: [15, 15], fechaVenta: '2026-12-01',
  });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /distintos/);
});

test('la fecha de venta no puede quedar después de un pago ya anotado', async () => {
  const v = await pedido();
  await api('POST', `/ventas/${v.id}/pagos`, { monto: 50, fecha: '2026-12-08' });
  const r = await api('PATCH', `/ventas/${v.id}`, { fechaVenta: '2026-12-20' });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /08\/12\/2026/);
  assert.equal((await api('PATCH', `/ventas/${v.id}`, { fechaVenta: '2026-12-05' })).status, 200);
});

test('seguimiento anterior a la venta y promesa a más de 3 meses se rechazan', async () => {
  const v = await pedido();
  assert.equal((await api('POST', `/ventas/${v.id}/seguimientos`, { resultado: 'NO_RESPONDIO', fecha: '2026-11-20' })).status, 400);
  const lejos = await api('POST', `/ventas/${v.id}/seguimientos`, { resultado: 'PROMETIO_PAGO', fechaPromesa: '2030-01-01' });
  assert.equal(lejos.status, 400);
  assert.match(lejos.body.error, /3 meses/);
  assert.equal((await api('POST', `/ventas/${v.id}/seguimientos`, { resultado: 'PROMETIO_PAGO', fechaPromesa: '2027-03-28' })).status, 201);
});

test('cliente con nombre repetido: avisa y se puede crear igual', async () => {
  await api('POST', '/clientes', { nombre: 'Juana Inventada', zona: 'Zona A' });
  const r = await api('POST', '/clientes', { nombre: '  juana   inventada ' });
  assert.equal(r.status, 409);
  assert.equal(r.body.detalles.repetido.zona, 'Zona A');
  const ok = await api('POST', '/clientes', { nombre: 'Juana  Inventada', permitirRepetido: true });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.nombre, 'Juana Inventada');
});
