// Producto que el cliente suma a un pedido en curso: sube el saldo desde su fecha.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { crearApp } from '../src/app.js';
import { repoMemoria } from '../src/repos/memoria.js';
import { calendarioPendiente, calcularSaldo } from '../src/lib/cobranza.js';

const ENV = { OWNER_EMAIL: 'dueno@example.com', WEB_ORIGIN: 'http://localhost:3000' };
let repo, app, hoy;

beforeEach(() => {
  repo = repoMemoria();
  hoy = '2026-12-18'; // viernes
  app = crearApp({ repo: () => repo, verificarToken: async () => 'dueno@example.com', hoy: () => hoy });
});

async function api(metodo, ruta, body) {
  const res = await app.request(
    `/api${ruta}`,
    { method: metodo, headers: { Authorization: 'Bearer ok', 'Content-Type': 'application/json' }, ...(body !== undefined && { body: JSON.stringify(body) }) },
    ENV,
  );
  return { status: res.status, body: await res.json() };
}

// Pedido semanal (viernes) de S/ 600 con un pago de 50
async function pedidoConPago() {
  const cli = (await api('POST', '/clientes', { nombre: 'Cliente Inventado' })).body;
  const venta = (
    await api('POST', '/ventas', {
      clienteId: cli.id,
      articulo: 'Mesa demo',
      precioTotal: 600,
      cuotaPactada: 50,
      frecuencia: 'SEMANAL',
      diaSemana: 5,
      fechaVenta: '2026-12-04',
    })
  ).body;
  await api('POST', `/ventas/${venta.id}/pagos`, { monto: 50, fecha: '2026-12-11' });
  return { cli, venta };
}

test('agregar un producto sube el saldo, suma al artículo y no cambia los pagos anteriores', async () => {
  const { cli, venta } = await pedidoConPago();
  const prod = (await api('POST', '/productos', { nombre: 'Cubrecama demo' })).body;

  const r = await api('POST', `/ventas/${venta.id}/agregados`, { productoId: prod.id, cantidad: 2, precioUnitario: 45, descripcion: 'ignorado' });
  assert.equal(r.status, 201);
  assert.equal(r.body.cobro.saldo, 640); // 600 − 50 + 2 × 45
  assert.equal(r.body.articulo, 'Mesa demo + 2 × Cubrecama demo');
  assert.equal(r.body.articuloBase, 'Mesa demo');
  assert.equal(r.body.precioTotal, 600); // el precio de la venta original no cambia
  assert.deepEqual(
    r.body.agregados.map((a) => [a.fecha, a.descripcion, a.monto, a.saldoDespues]),
    [['2026-12-18', 'Cubrecama demo', 90, 640]],
  );
  assert.deepEqual(r.body.pagos.map((p) => p.saldoDespues), [550]);

  // También en cobranza, listados y deuda del cliente
  const cob = (await api('GET', '/cobranza/hoy')).body;
  assert.equal(cob.tocaHoy[0].pedidos[0].articulo, 'Mesa demo + 2 × Cubrecama demo');
  assert.equal(cob.tocaHoy[0].pedidos[0].saldo, 640);
  assert.equal((await api('GET', '/clientes')).body[0].deudaTotal, 640);
  assert.equal((await api('GET', `/clientes/${cli.id}`)).body.deudaTotal, 640);

  // Un pago de todo el saldo nuevo lo deja pagado
  const pago = await api('POST', `/ventas/${venta.id}/pagos`, { monto: 640 });
  assert.equal(pago.body.estado, 'PAGADA');
});

test('agregado de texto libre, con nueva cuota; editar el artículo no duplica lo agregado', async () => {
  const { venta } = await pedidoConPago();
  const r = await api('POST', `/ventas/${venta.id}/agregados`, { descripcion: 'Cojín', precioUnitario: 30, cuotaPactada: 60, fecha: '2026-12-12' });
  assert.equal(r.status, 201);
  assert.equal(r.body.cuotaPactada, 60);
  assert.equal(r.body.agregados[0].cantidad, 1);
  // el agregado del 12 va después del pago del 11
  assert.deepEqual(r.body.agregados.map((a) => a.saldoDespues), [580]);

  const e = await api('PATCH', `/ventas/${venta.id}`, { articulo: 'Mesa demo grande' });
  assert.equal(e.status, 200);
  assert.equal(e.body.articulo, 'Mesa demo grande + Cojín');
  assert.equal(e.body.articuloBase, 'Mesa demo grande');
  assert.equal(e.body.cobro.saldo, 580);
});

test('agregar a un pedido ya pagado lo reactiva y el cobro arranca desde la fecha del agregado', async () => {
  const { venta } = await pedidoConPago();
  await api('POST', `/ventas/${venta.id}/pagos`, { monto: 550, fecha: '2026-12-12' });
  assert.equal((await api('GET', `/ventas/${venta.id}`)).body.estado, 'PAGADA');

  hoy = '2027-03-10'; // miércoles, meses después
  const r = await api('POST', `/ventas/${venta.id}/agregados`, { descripcion: 'Silla', precioUnitario: 120 });
  assert.equal(r.status, 201);
  assert.equal(r.body.estado, 'ACTIVA');
  assert.equal(r.body.cobro.saldo, 120);
  // no sale como atrasado desde diciembre: el próximo viernes después del agregado
  assert.equal(r.body.cobro.proximoCobro, '2027-03-12');
  assert.equal(r.body.cobro.categoria, 'oculto');
});

test('calendario: un agregado a un pedido con saldo no mueve el próximo cobro', () => {
  const venta = {
    precioTotal: 600, inicial: 0, saldoInicial: null, frecuencia: 'SEMANAL', diaSemana: 5, diasMes: [], fechaVenta: '2026-12-04',
    agregados: [{ id: 1, fecha: '2026-12-15', cantidad: 1, precioUnitario: 100 }],
  };
  const pagos = [{ id: 1, fecha: '2026-12-11', monto: 50, cobroAtendido: '2026-12-11' }];
  assert.equal(calcularSaldo(venta, pagos), 650);
  assert.equal(calendarioPendiente(venta, pagos), '2026-12-18');
});

test('validaciones: recogido, fecha futura o anterior a la venta, producto archivado, sin descripción', async () => {
  const { venta } = await pedidoConPago();
  const prod = (await api('POST', '/productos', { nombre: 'Viejo demo' })).body;
  await api('PUT', `/productos/${prod.id}`, { activo: false });

  const casos = [
    [{ descripcion: 'X', precioUnitario: 10, fecha: '2026-12-25' }, 400, /futura/],
    [{ descripcion: 'X', precioUnitario: 10, fecha: '2026-12-01' }, 400, /anterior a la venta/],
    [{ productoId: prod.id, precioUnitario: 10 }, 400, /archivado/],
    [{ precioUnitario: 10 }, 400, /Datos inválidos/],
    [{ descripcion: 'X', precioUnitario: 0 }, 400, /Datos inválidos/],
  ];
  for (const [body, status, msg] of casos) {
    const r = await api('POST', `/ventas/${venta.id}/agregados`, body);
    assert.equal(r.status, status, JSON.stringify(body));
    assert.match(r.body.error, msg);
  }
  assert.equal((await api('POST', '/ventas/999/agregados', { descripcion: 'X', precioUnitario: 10 })).status, 404);

  await api('PATCH', `/ventas/${venta.id}`, { estado: 'RECOGIDA' });
  const r = await api('POST', `/ventas/${venta.id}/agregados`, { descripcion: 'X', precioUnitario: 10 });
  assert.equal(r.status, 409);
});

test('quitar un agregado devuelve el saldo; no se puede si los pagos ya lo cubrían', async () => {
  const { venta } = await pedidoConPago();
  const a = (await api('POST', `/ventas/${venta.id}/agregados`, { descripcion: 'Silla', precioUnitario: 100 })).body.agregados[0];

  // Pagan todo (650): quitar la silla dejaría el saldo en −100
  await api('POST', `/ventas/${venta.id}/pagos`, { monto: 650 });
  const no = await api('DELETE', `/agregados/${a.id}`);
  assert.equal(no.status, 400);
  assert.match(no.body.error, /No se puede quitar/);

  // Con el pago corregido a 550, sí se puede y el pedido queda pagado
  const ficha = (await api('GET', `/ventas/${venta.id}`)).body;
  await api('PATCH', `/pagos/${ficha.pagos.at(-1).id}`, { monto: 550 });
  const si = await api('DELETE', `/agregados/${a.id}`);
  assert.equal(si.status, 200);
  assert.equal(si.body.cobro.saldo, 0);
  assert.equal(si.body.estado, 'PAGADA');
  assert.equal(si.body.articulo, 'Mesa demo');
  assert.equal((await api('DELETE', `/agregados/${a.id}`)).status, 404);
});

test('un pago con fecha anterior a un agregado no puede dejar el saldo negativo ese día', async () => {
  const { body: cli } = await api('POST', '/clientes', { nombre: 'Cliente Demo Saldo' });
  const { body: v } = await api('POST', '/ventas', {
    clienteId: cli.id, articulo: 'Mesa demo', precioTotal: 300, cuotaPactada: 50, frecuencia: 'SEMANAL', diaSemana: 1, fechaVenta: '2026-12-01',
  });
  await api('POST', `/ventas/${v.id}/agregados`, { descripcion: 'Silla demo', cantidad: 1, precioUnitario: 500, fecha: '2026-12-10' });

  // el 05/12 solo debía 300
  const antes = await api('POST', `/ventas/${v.id}/pagos`, { monto: 400, fecha: '2026-12-05' });
  assert.equal(antes.status, 400);
  assert.match(antes.body.error, /05\/12\/2026/);
  // el mismo pago después del agregado sí entra
  const despues = await api('POST', `/ventas/${v.id}/pagos`, { monto: 400, fecha: '2026-12-10' });
  assert.equal(despues.status, 201);
  // corregirlo a una fecha anterior al agregado: no
  assert.equal((await api('PATCH', `/pagos/${despues.body.pago.id}`, { fecha: '2026-12-05' })).status, 400);
  // quitar el agregado: no (el pago se hizo a cuenta de él)
  const ficha = await api('GET', `/ventas/${v.id}`);
  assert.equal((await api('DELETE', `/agregados/${ficha.body.agregados[0].id}`)).status, 400);
});
