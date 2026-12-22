// Respaldo completo para el Excel: todo el negocio en filas, con saldos calculados.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { crearApp } from '../src/app.js';
import { repoMemoria } from '../src/repos/memoria.js';

const ENV = { OWNER_EMAIL: 'dueno@example.com', WEB_ORIGIN: 'http://localhost:3000' };
let repo, app;

beforeEach(() => {
  repo = repoMemoria();
  app = crearApp({ repo: () => repo, verificarToken: async () => 'dueno@example.com', hoy: () => '2026-12-18' });
});

async function api(metodo, ruta, body) {
  const res = await app.request(
    `/api${ruta}`,
    { method: metodo, headers: { Authorization: 'Bearer ok', 'Content-Type': 'application/json' }, ...(body !== undefined && { body: JSON.stringify(body) }) },
    ENV,
  );
  return { status: res.status, body: await res.json() };
}

test('el respaldo trae clientes, pedidos con saldo, pagos, agregados, seguimientos y productos', async () => {
  const ana = (await api('POST', '/clientes', { nombre: 'Ana Inventada', telefono: '900000001', zona: 'Zona A' })).body;
  const beto = (await api('POST', '/clientes', { nombre: 'Beto Inventado' })).body; // sin pedidos: igual aparece
  const prod = (await api('POST', '/productos', { nombre: 'Cubrecama demo', categoria: 'Ropa de cama' })).body;
  const venta = (
    await api('POST', '/ventas', {
      clienteId: ana.id, articulo: 'Mesa demo', precioTotal: 600, cuotaPactada: 50,
      frecuencia: 'SEMANAL', diaSemana: 5, fechaVenta: '2026-12-04',
    })
  ).body;
  await api('POST', `/ventas/${venta.id}/pagos`, { monto: 50, fecha: '2026-12-11', nota: 'en casa' });
  await api('POST', `/ventas/${venta.id}/agregados`, { productoId: prod.id, cantidad: 2, precioUnitario: 45, fecha: '2026-12-12' });
  await api('POST', `/ventas/${venta.id}/seguimientos`, { resultado: 'NO_RESPONDIO', fecha: '2026-12-18' });

  const r = await api('GET', '/respaldo');
  assert.equal(r.status, 200);
  const b = r.body;
  assert.equal(b.fecha, '2026-12-18');
  assert.deepEqual(b.resumen, { clientes: 2, pedidos: 1, pedidosActivos: 1, totalVendido: 690, totalPagado: 50, deudaTotal: 640, totalCobrado: 50, atrasados: 0 });
  assert.deepEqual(b.clientes.map((c) => [c.nombre, c.pedidosActivos, c.totalComprado, c.pagado, c.deuda]), [['Ana Inventada', 1, 690, 50, 640], ['Beto Inventado', 0, 0, 0, 0]]);
  const [cAna, cBeto] = b.clientes;
  assert.deepEqual(
    [cAna.articulos, cAna.cuota, cAna.ultimoPago, cAna.montoUltimoPago, cAna.proximoCobro, cAna.diasAtraso],
    ['Mesa demo + 2 × Cubrecama demo', 50, '2026-12-11', 50, '2026-12-18', 0],
  );
  assert.deepEqual([cBeto.articulos, cBeto.ultimoPago, cBeto.proximoCobro, cBeto.diasAtraso], [null, null, null, 0]);

  const [p] = b.pedidos;
  assert.equal(p.cliente, 'Ana Inventada');
  assert.equal(p.articulo, 'Mesa demo');
  assert.equal(p.articuloCompleto, 'Mesa demo + 2 × Cubrecama demo');
  assert.deepEqual([p.precioTotal, p.agregado, p.pagado, p.saldo], [600, 90, 50, 640]);
  assert.equal(p.proximoCobro, '2026-12-18');
  assert.equal(p.estado, 'ACTIVA');

  assert.deepEqual(b.pagos.map((x) => [x.fecha, x.cliente, x.monto, x.nota]), [['2026-12-11', 'Ana Inventada', 50, 'en casa']]);
  assert.deepEqual(b.agregados.map((x) => [x.fecha, x.producto, x.cantidad, x.total]), [['2026-12-12', 'Cubrecama demo', 2, 90]]);
  assert.deepEqual(b.seguimientos.map((x) => [x.fecha, x.resultado]), [['2026-12-18', 'NO_RESPONDIO']]);
  assert.deepEqual(b.productos, [{ id: prod.id, nombre: 'Cubrecama demo', categoria: 'Ropa de cama', activo: true }]);
});

test('el respaldo con la base vacía no falla', async () => {
  const r = await api('GET', '/respaldo');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.resumen, { clientes: 0, pedidos: 0, pedidosActivos: 0, totalVendido: 0, totalPagado: 0, deudaTotal: 0, totalCobrado: 0, atrasados: 0 });
  assert.deepEqual(r.body.pedidos, []);
});

test('control por cliente: una tarjeta migrada cuenta lo que ya pagó antes; un pedido recogido no suma', async () => {
  const cli = (await api('POST', '/clientes', { nombre: 'Carla Inventada' })).body;
  const migrada = (
    await api('POST', '/ventas', {
      clienteId: cli.id, articulo: 'Ropero demo', precioTotal: 1000, saldoInicial: 400, cuotaPactada: 100,
      frecuencia: 'QUINCENAL', diasMes: [1, 16], fechaVenta: '2025-06-01', primerCobro: '2026-12-01',
    })
  ).body;
  await api('POST', `/ventas/${migrada.id}/pagos`, { monto: 100, fecha: '2026-12-02' });
  const devuelta = (
    await api('POST', '/ventas', {
      clienteId: cli.id, articulo: 'Silla demo', precioTotal: 300, cuotaPactada: 30,
      frecuencia: 'SEMANAL', diaSemana: 1, fechaVenta: '2026-11-02',
    })
  ).body;
  await api('PATCH', `/ventas/${devuelta.id}`, { estado: 'RECOGIDA' });

  const b = (await api('GET', '/respaldo')).body;
  const [c] = b.clientes;
  assert.deepEqual(
    [c.pedidos, c.pedidosActivos, c.totalComprado, c.pagado, c.deuda, c.cuota, c.ultimoPago, c.montoUltimoPago, c.proximoCobro, c.diasAtraso],
    [1, 1, 1000, 700, 300, 100, '2026-12-02', 100, '2026-12-16', 2],
  );
  assert.equal(b.resumen.totalVendido, 1000);
  assert.equal(b.resumen.totalPagado, 700);
  assert.equal(b.resumen.totalCobrado, 100);
});
