import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { crearApp } from '../src/app.js';
import { repoMemoria } from '../src/repos/memoria.js';
import { prepararDetalles, resumenDetalles } from '../src/lib/operaciones.js';

const ENV = { OWNER_EMAIL: 'dueno@example.com', WEB_ORIGIN: 'http://localhost:3000' };
let repo, app;

beforeEach(() => {
  repo = repoMemoria();
  app = crearApp({ repo: () => repo, verificarToken: async (t) => (t === 'ok' ? 'dueno@example.com' : null), hoy: () => '2026-12-18' });
});

async function api(metodo, ruta, body) {
  const res = await app.request(
    `/api${ruta}`,
    { method: metodo, headers: { Authorization: 'Bearer ok', 'Content-Type': 'application/json' }, ...(body !== undefined && { body: JSON.stringify(body) }) },
    ENV,
  );
  return { status: res.status, body: await res.json() };
}

const pedido = (clienteId, extra) => ({
  clienteId,
  precioTotal: 1100,
  cuotaPactada: 50,
  frecuencia: 'SEMANAL',
  diaSemana: 5,
  fechaVenta: '2026-12-10',
  ...extra,
});

async function base() {
  const ropero = (await api('POST', '/productos', { nombre: 'Ropero demo', categoria: 'Roperos', precioCuotas: 650 })).body;
  const colchon = (await api('POST', '/productos', { nombre: 'Colchón demo 2 plazas', precioCuotas: 450 })).body;
  const cli = (await api('POST', '/clientes', { nombre: 'Cliente Inventado' })).body;
  return { ropero, colchon, cli };
}

// ---------- Lógica pura ----------
test('resumenDetalles: une con " + " y muestra la cantidad si es mayor a 1', () => {
  assert.equal(
    resumenDetalles([
      { descripcion: 'Silla', cantidad: 4 },
      { descripcion: 'Mesa', cantidad: 1 },
    ]),
    '4 × Silla + Mesa',
  );
  const largo = resumenDetalles([{ descripcion: 'x'.repeat(150), cantidad: 1 }, { descripcion: 'y'.repeat(150), cantidad: 1 }]);
  assert.equal(largo.length, 200);
  assert.ok(largo.endsWith('…'));
});

test('prepararDetalles: usa el nombre del catálogo, acepta líneas libres y rechaza archivados nuevos', () => {
  const productos = [{ id: 1, nombre: 'Ropero demo', activo: true }, { id: 2, nombre: 'Viejo', activo: false }];
  const r = prepararDetalles(
    [
      { productoId: 1, descripcion: 'otro nombre', cantidad: 1, precioUnitario: 650 },
      { descripcion: 'Mueble a medida', cantidad: 1, precioUnitario: 300 },
    ],
    productos,
  );
  assert.equal(r.articulo, 'Ropero demo + Mueble a medida');
  assert.deepEqual(r.detalles.map((d) => d.productoId), [1, null]);
  assert.throws(() => prepararDetalles([{ productoId: 2, cantidad: 1, precioUnitario: 1 }], productos), /archivado/);
  assert.doesNotThrow(() => prepararDetalles([{ productoId: 2, cantidad: 1, precioUnitario: 1 }], productos, new Set([2])));
  assert.throws(() => prepararDetalles([{ productoId: 9, cantidad: 1, precioUnitario: 1 }], productos), /no existe/);
});

// ---------- Catálogo ----------
test('productos: crear, buscar, nombre repetido 409, archivar y filtrar', async () => {
  const { ropero } = await base();
  assert.equal(ropero.stockMinimo, 0);
  assert.equal(ropero.controlaStock, true);

  assert.equal((await api('POST', '/productos', { nombre: 'ropero DEMO' })).status, 409);
  assert.equal((await api('POST', '/productos', { nombre: 'x' })).status, 400);

  assert.deepEqual((await api('GET', '/productos?q=roper')).body.map((p) => p.nombre), ['Ropero demo']);
  assert.deepEqual((await api('GET', '/productos?q=roperos')).body.length, 1); // por categoría

  const arch = await api('PUT', `/productos/${ropero.id}`, { activo: false });
  assert.equal(arch.body.activo, false);
  assert.deepEqual((await api('GET', '/productos?activo=true')).body.map((p) => p.nombre), ['Colchón demo 2 plazas']);
  assert.equal((await api('GET', '/productos?activo=false')).body.length, 1);

  // archivado: se puede crear otro con el mismo nombre, pero no reactivar el viejo
  assert.equal((await api('POST', '/productos', { nombre: 'Ropero demo' })).status, 201);
  assert.equal((await api('PUT', `/productos/${ropero.id}`, { activo: true })).status, 409);

  assert.equal((await api('GET', '/productos/999')).status, 404);
  assert.equal((await api('PUT', `/productos/${ropero.id}`, {})).status, 400);
});

// ---------- Pedidos con líneas ----------
test('pedido con 2 productos: arma el artículo, guarda las líneas y cobra igual', async () => {
  const { ropero, colchon, cli } = await base();
  const r = await api(
    'POST',
    '/ventas',
    pedido(cli.id, {
      detalles: [
        { productoId: ropero.id, cantidad: 1, precioUnitario: 650 },
        { productoId: colchon.id, cantidad: 1, precioUnitario: 450 },
      ],
    }),
  );
  assert.equal(r.status, 201);
  assert.equal(r.body.articulo, 'Ropero demo + Colchón demo 2 plazas');
  assert.equal(r.body.detalles.length, 2);
  assert.deepEqual(r.body.detalles.map((d) => d.precioUnitario), [650, 450]);
  assert.equal(r.body.cobro.saldo, 1100);

  // la cobranza lo trata como cualquier pedido
  const pago = await api('POST', `/ventas/${r.body.id}/pagos`, { monto: 50, fecha: '2026-12-11' });
  assert.equal(pago.body.saldo, 1050);
  const cob = await api('GET', '/cobranza/hoy?fecha=2026-12-18');
  assert.equal(cob.body.tocaHoy[0].pedidos[0].articulo, 'Ropero demo + Colchón demo 2 plazas');
});

test('pedido: sin artículo ni líneas 400; producto archivado 400; texto libre sigue funcionando', async () => {
  const { ropero, cli } = await base();
  assert.equal((await api('POST', '/ventas', pedido(cli.id))).status, 400);
  assert.equal((await api('POST', '/ventas', pedido(cli.id, { detalles: [] }))).status, 400);
  assert.equal((await api('POST', '/ventas', pedido(cli.id, { detalles: [{ cantidad: 1, precioUnitario: 5 }] }))).status, 400);

  await api('PUT', `/productos/${ropero.id}`, { activo: false });
  const arch = await api('POST', '/ventas', pedido(cli.id, { detalles: [{ productoId: ropero.id, cantidad: 1, precioUnitario: 650 }] }));
  assert.equal(arch.status, 400);
  assert.match(arch.body.error, /archivado/);

  const libre = await api('POST', '/ventas', pedido(cli.id, { articulo: 'Mesa antigua' }));
  assert.equal(libre.status, 201);
  assert.deepEqual(libre.body.detalles, []);
});

test('editar líneas: reemplaza todas, acepta un producto ya usado aunque se archive y no deja editar el artículo suelto', async () => {
  const { ropero, colchon, cli } = await base();
  const { body: v } = await api('POST', '/ventas', pedido(cli.id, { precioTotal: 650, detalles: [{ productoId: ropero.id, cantidad: 1, precioUnitario: 650 }] }));
  await api('PUT', `/productos/${ropero.id}`, { activo: false });

  const r = await api('PATCH', `/ventas/${v.id}`, {
    detalles: [
      { productoId: ropero.id, cantidad: 1, precioUnitario: 600 },
      { productoId: colchon.id, cantidad: 2, precioUnitario: 250 },
    ],
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.articulo, 'Ropero demo + 2 × Colchón demo 2 plazas');
  assert.equal(r.body.detalles.length, 2);
  assert.equal(repo._db.detalles.length, 2); // no quedan líneas viejas
  assert.equal(r.body.precioTotal, 1100); // el total sigue a la suma de las líneas
  assert.equal(r.body.cobro.saldo, 1100);

  assert.equal((await api('PATCH', `/ventas/${v.id}`, { articulo: 'Otro texto' })).status, 400);
});

test('con productos, el precio total es la suma de las líneas (crear y editar)', async () => {
  const { ropero, colchon, cli } = await base();
  const lineas = [
    { productoId: ropero.id, cantidad: 1, precioUnitario: 650 },
    { productoId: colchon.id, cantidad: 1, precioUnitario: 450 },
  ];
  const distinto = await api('POST', '/ventas', pedido(cli.id, { precioTotal: 1000, detalles: lineas }));
  assert.equal(distinto.status, 400);
  assert.match(distinto.body.error, /suma de los productos \(S\/ 1100\.00\)/);

  const { body: v } = await api('POST', '/ventas', pedido(cli.id, { detalles: lineas }));
  // cambiar solo el total: no
  assert.equal((await api('PATCH', `/ventas/${v.id}`, { precioTotal: 900 })).status, 400);
  // mandar el mismo total junto con otros cambios: sí (la pantalla de editar siempre lo manda)
  assert.equal((await api('PATCH', `/ventas/${v.id}`, { precioTotal: 1100, cuotaPactada: 60 })).status, 200);
  // líneas nuevas con un total que no cuadra: no
  const mal = await api('PATCH', `/ventas/${v.id}`, { detalles: [...lineas, { descripcion: 'Silla', cantidad: 1, precioUnitario: 80 }], precioTotal: 1100 });
  assert.equal(mal.status, 400);
  // líneas nuevas con su suma: sí, y sube el saldo
  const bien = await api('PATCH', `/ventas/${v.id}`, { detalles: [...lineas, { descripcion: 'Silla', cantidad: 1, precioUnitario: 80 }], precioTotal: 1180 });
  assert.equal(bien.status, 200);
  assert.equal(bien.body.cobro.saldo, 1180);
});
