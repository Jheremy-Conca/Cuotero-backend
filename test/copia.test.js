import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearApp } from '../src/app.js';
import { repoMemoria } from '../src/repos/memoria.js';
import { TABLAS, copiasParaBorrar, infoCopia, nombreCopia, revisarCopia } from '../src/lib/copia.js';

const ENV = { OWNER_EMAIL: 'dueno@example.com' };

function almacenFalso(inicial = []) {
  const archivos = new Map(inicial.map((n) => [n, '{}']));
  return {
    archivos,
    async guardar(nombre, texto) { archivos.set(nombre, texto); },
    async listar() {
      return [...archivos.keys()].map((n) => infoCopia(n, 2)).filter(Boolean).sort((a, b) => (a.nombre < b.nombre ? 1 : -1));
    },
    async borrar(nombres) { for (const n of nombres) archivos.delete(n); },
    async leer(nombre) { return archivos.has(nombre) ? JSON.parse(archivos.get(nombre)) : null; },
    async urlDescarga(nombre) { return archivos.has(nombre) ? `https://storage.test/copias/${nombre}?download=1` : null; },
  };
}

function armar({ almacen = almacenFalso(), ahora = new Date('2026-12-28T08:00:00Z') } = {}) {
  const repo = repoMemoria();
  const app = crearApp({
    repo: () => repo,
    verificarToken: async (t) => (t === 'ok' ? 'dueno@example.com' : null),
    storage: () => ({ copias: almacen }),
    hoy: () => '2026-12-28',
    ahora: () => ahora,
  });
  const api = async (metodo, ruta, body, token = 'ok') => {
    const res = await app.request(`/api${ruta}`, {
      method: metodo,
      headers: { ...(token && { Authorization: `Bearer ${token}` }), 'Content-Type': 'application/json' },
      ...(body && { body: JSON.stringify(body) }),
    }, ENV);
    return { status: res.status, body: await res.json() };
  };
  return { repo, app, api, almacen };
}

test('el nombre lleva la fecha y hora de Lima', () => {
  assert.equal(nombreCopia(new Date('2026-12-28T08:00:00Z')), 'cuotero-2026-12-28-0300.json');
  assert.equal(nombreCopia(new Date('2026-01-01T04:30:00Z')), 'cuotero-2025-12-31-2330.json');
});

test('borra las de más de 35 días pero deja siempre 7', () => {
  const dias = ['2026-12-28', '2026-12-27', '2026-11-30', '2026-11-20', '2026-11-10', '2026-11-01', '2026-10-30', '2026-10-01', '2026-09-01'];
  const copias = dias.map((d) => infoCopia(`cuotero-${d}-0300.json`));
  // límite: 2026-11-23. Las 7 más nuevas se quedan aunque sean viejas; solo sobran las 2 últimas
  assert.deepEqual(copiasParaBorrar(copias, '2026-12-28'), ['cuotero-2026-10-01-0300.json', 'cuotero-2026-09-01-0300.json']);
  assert.deepEqual(copiasParaBorrar(copias.slice(0, 7), '2026-12-28'), []);
});

test('revisarCopia rechaza archivos que no son copias', () => {
  assert.throws(() => revisarCopia({ foo: 1 }), /no es una copia/);
  assert.throws(() => revisarCopia({ app: 'cuotero', version: 99, tablas: {} }), /Versión/);
  assert.throws(() => revisarCopia({ app: 'cuotero', version: 1, tablas: { Cliente: [] } }), /le falta/);
});

test('POST /copias guarda todas las tablas y devuelve la URL de descarga', async () => {
  const { api, almacen } = armar();
  const { body: cli } = await api('POST', '/clientes', { nombre: 'Ana Prueba', zona: 'El Progreso' });
  const { body: venta } = await api('POST', '/ventas', { clienteId: cli.id, articulo: 'Ropero', precioTotal: 500, cuotaPactada: 50, frecuencia: 'SEMANAL', diaSemana: 1, fechaVenta: '2026-12-01' });
  await api('POST', `/ventas/${venta.id}/pagos`, { fecha: '2026-12-07', monto: 50 });

  const r = await api('POST', '/copias');
  assert.equal(r.status, 201);
  assert.equal(r.body.nombre, 'cuotero-2026-12-28-0300.json');
  assert.equal(r.body.url, 'https://storage.test/copias/cuotero-2026-12-28-0300.json?download=1');
  assert.equal(r.body.conteo.Cliente, 1);
  assert.equal(r.body.conteo.Pago, 1);

  const copia = revisarCopia(JSON.parse(almacen.archivos.get(r.body.nombre)));
  assert.deepEqual(Object.keys(copia.tablas), TABLAS);
  assert.equal(copia.tablas.Cliente[0].nombre, 'Ana Prueba');
  assert.equal(copia.tablas.Venta[0].articulo, 'Ropero');
  assert.equal(copia.tablas.Pago[0].monto, 50);
});

test('al copiar se borran las muy viejas', async () => {
  const viejas = Array.from({ length: 8 }, (_, i) => `cuotero-2026-10-${String(i + 1).padStart(2, '0')}-0300.json`);
  const { api, almacen } = armar({ almacen: almacenFalso([...viejas, 'otro-archivo.txt']) });
  await api('POST', '/copias');
  // 9 copias: quedan las 7 más nuevas; el archivo ajeno no se toca
  assert.equal(almacen.archivos.size, 8);
  assert.ok(!almacen.archivos.has('cuotero-2026-10-01-0300.json'));
  assert.ok(!almacen.archivos.has('cuotero-2026-10-02-0300.json'));
  assert.ok(almacen.archivos.has('otro-archivo.txt'));
});

test('GET /copias lista y GET /copias/:nombre da la descarga', async () => {
  const { api } = armar({ almacen: almacenFalso(['cuotero-2026-12-27-0300.json', 'cuotero-2026-12-28-0300.json']) });
  const l = await api('GET', '/copias');
  assert.deepEqual(l.body.copias.map((c) => c.fecha), ['2026-12-28', '2026-12-27']);
  assert.equal(l.body.copias[0].hora, '03:00');

  const d = await api('GET', '/copias/cuotero-2026-12-27-0300.json');
  assert.equal(d.status, 200);
  assert.match(d.body.url, /cuotero-2026-12-27-0300\.json/);

  assert.equal((await api('GET', '/copias/cuotero-2020-01-01-0300.json')).status, 404);
  assert.equal((await api('GET', '/copias/..%2F..%2Fsecreto')).status, 404);
});

test('las copias piden sesión del dueño', async () => {
  const { api } = armar();
  assert.equal((await api('GET', '/copias', undefined, null)).status, 401);
  assert.equal((await api('POST', '/copias', undefined, 'malo')).status, 401);
});

test('GET /copias/:nombre/respaldo da el mismo Excel que había ese día', async () => {
  const { api } = armar();
  const { body: cli } = await api('POST', '/clientes', { nombre: 'Ana Prueba', zona: 'El Progreso' });
  await api('POST', '/clientes', { nombre: 'Beto Prueba' });
  const { body: prod } = await api('POST', '/productos', { nombre: 'Cubrecama' });
  const { body: v1 } = await api('POST', '/ventas', { clienteId: cli.id, articulo: 'Ropero', precioTotal: 500, inicial: 50, cuotaPactada: 50, frecuencia: 'SEMANAL', diaSemana: 1, fechaVenta: '2026-11-02' });
  await api('POST', `/ventas/${v1.id}/pagos`, { fecha: '2026-11-16', monto: 50 });
  await api('POST', `/ventas/${v1.id}/pagos`, { fecha: '2026-11-09', monto: 30 });
  await api('POST', `/ventas/${v1.id}/agregados`, { fecha: '2026-11-20', productoId: prod.id, descripcion: 'Cubrecama', cantidad: 2, precioUnitario: 40 });
  await api('POST', `/ventas/${v1.id}/seguimientos`, { fecha: '2026-12-21', resultado: 'NO_RESPONDIO' });

  const actual = await api('GET', '/respaldo');
  const { body: copia } = await api('POST', '/copias');
  const r = await api('GET', `/copias/${copia.nombre}/respaldo`);
  assert.equal(r.status, 200);
  assert.equal(r.body.fecha, '2026-12-28');
  assert.deepEqual(r.body, actual.body);
  assert.equal(r.body.clientes.find((c) => c.nombre === 'Ana Prueba').deuda, 500 - 50 + 80 - 80);

  // Después de la copia se registra otro pago: el Excel de la copia no cambia
  await api('POST', `/ventas/${v1.id}/pagos`, { fecha: '2026-12-28', monto: 100 });
  assert.deepEqual((await api('GET', `/copias/${copia.nombre}/respaldo`)).body, actual.body);

  assert.equal((await api('GET', '/copias/cuotero-2020-01-01-0300.json/respaldo')).status, 404);
});
