import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { crearApp } from '../src/app.js';
import { repoMemoria } from '../src/repos/memoria.js';

const ENV = { OWNER_EMAIL: 'dueno@example.com', WEB_ORIGIN: 'http://localhost:3000' };
const TOKENS = { 'token-dueno': 'Dueno@Example.com', 'token-otro': 'otro@example.com' };
let repo, app, hoy;

beforeEach(() => {
  repo = repoMemoria();
  hoy = '2026-12-18';
  app = crearApp({
    repo: () => repo,
    verificarToken: async (t) => TOKENS[t] ?? null,
    storage: () => ({
      urlSubida: async (ruta) => ({ bucket: 'tarjetas', objeto: ruta.slice(9), token: 'x', url: `https://storage.test/subir/${ruta}?token=x` }),
      urlLectura: async (ruta) => `https://storage.test/ver/${ruta}?token=y`,
    }),
    hoy: () => hoy,
  });
});

async function api(metodo, ruta, body, token = 'token-dueno') {
  const res = await app.request(
    `/api${ruta}`,
    {
      method: metodo,
      headers: { ...(token && { Authorization: `Bearer ${token}` }), 'Content-Type': 'application/json' },
      ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    },
    ENV,
  );
  return { status: res.status, body: await res.json() };
}

async function crearClienteYVenta(venta = {}) {
  const { body: cli } = await api('POST', '/clientes', { nombre: 'Rosa Prueba', zona: 'El Progreso', telefono: '999000111' });
  const { body: v } = await api('POST', '/ventas', {
    clienteId: cli.id,
    articulo: 'Mesa baby de plástico 3 en 1',
    precioTotal: 600,
    cuotaPactada: 50,
    frecuencia: 'SEMANAL',
    diaSemana: 4,
    fechaVenta: '2026-12-10',
    ...venta,
  });
  return { cli, v };
}

// ---------- Infra ----------
test('GET /health responde sin token', async () => {
  const res = await app.request('/health', {}, ENV);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, hoy: '2026-12-18' });
});

test('sin token 401, token inválido 401, otro correo 403', async () => {
  assert.equal((await api('GET', '/clientes', undefined, null)).status, 401);
  assert.equal((await api('GET', '/clientes', undefined, 'basura')).status, 401);
  const r = await api('GET', '/clientes', undefined, 'token-otro');
  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'No tienes acceso');
});

test('CORS solo acepta el origen del frontend', async () => {
  const pre = (origin) => app.request('/api/clientes', { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' } }, ENV);
  assert.equal((await pre('http://localhost:3000')).headers.get('access-control-allow-origin'), 'http://localhost:3000');
  assert.equal((await pre('https://malo.example')).headers.get('access-control-allow-origin'), null);
});

test('errores internos no se filtran al cliente', async () => {
  const roto = crearApp({ repo: () => ({ listarClientes: async () => { throw new Error('connection string secreta'); } }), verificarToken: async () => 'dueno@example.com' });
  const orig = console.error;
  console.error = () => {};
  const res = await roto.request('/api/clientes', { headers: { Authorization: 'Bearer x' } }, ENV);
  console.error = orig;
  assert.equal(res.status, 500);
  assert.doesNotMatch(JSON.stringify(await res.json()), /secreta/);
});

test('ruta inexistente 404 y JSON inválido 400', async () => {
  assert.equal((await api('GET', '/nada')).status, 404);
  const r = await api('POST', '/clientes', '{no es json');
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'El cuerpo debe ser JSON');
});

// ---------- Clientes ----------
test('clientes: crear, validar, buscar, ver y editar', async () => {
  const malo = await api('POST', '/clientes', { nombre: '  ' });
  assert.equal(malo.status, 400);
  assert.equal(malo.body.detalles[0].campo, 'nombre');

  const { cli, v } = await crearClienteYVenta();
  await api('POST', '/clientes', { nombre: 'Pedro Inventado' });

  const busca = await api('GET', '/clientes?q=rosa');
  assert.equal(busca.body.length, 1);
  assert.equal(busca.body[0].deudaTotal, 600);
  assert.equal(busca.body[0].pedidosActivos, 1);

  const det = await api('GET', `/clientes/${cli.id}`);
  assert.equal(det.status, 200);
  assert.equal(det.body.deudaTotal, 600);
  assert.equal(det.body.ventas[0].id, v.id);
  assert.equal(det.body.ventas[0].saldo, 600);
  assert.equal(det.body.ventas[0].proximoCobro, '2026-12-17');
  assert.equal(det.body.ventas[0].categoria, 'atrasado');

  const ed = await api('PUT', `/clientes/${cli.id}`, { zona: 'Lomas de Zapán' });
  assert.equal(ed.body.zona, 'Lomas de Zapán');
  assert.equal(ed.body.nombre, 'Rosa Prueba');
  assert.equal((await api('GET', '/clientes/999')).status, 404);
  assert.equal((await api('GET', '/clientes/abc')).status, 400);
});

// ---------- Ventas ----------
test('ventas: crear valida patrón, cliente y montos', async () => {
  const { cli } = await crearClienteYVenta();
  const base = { clienteId: cli.id, articulo: 'Ropero', precioTotal: 500, cuotaPactada: 50, fechaVenta: '2026-12-01' };
  assert.equal((await api('POST', '/ventas', { ...base, frecuencia: 'SEMANAL' })).status, 400); // falta día
  assert.equal((await api('POST', '/ventas', { ...base, frecuencia: 'QUINCENAL', clienteId: 999 })).status, 404);
  assert.equal((await api('POST', '/ventas', { ...base, frecuencia: 'MENSUAL', diasMes: [31], precioTotal: -5 })).status, 400);
  assert.equal((await api('POST', '/ventas', { ...base, frecuencia: 'QUINCENAL', fechaVenta: '2026-02-30' })).status, 400);

  const ok = await api('POST', '/ventas', { ...base, frecuencia: 'QUINCENAL' });
  assert.equal(ok.status, 201);
  assert.deepEqual(ok.body.diasMes, [1, 16]);
  assert.equal(ok.body.cobro.proximoCobro, '2026-12-16');
  assert.equal(ok.body.cobro.diasAtraso, 2);
});

test('ventas: migrar tarjeta con saldoInicial, primerCobro y foto', async () => {
  const { cli } = await crearClienteYVenta();
  const r = await api('POST', '/ventas', {
    clienteId: cli.id,
    articulo: 'Ropero + cubrecama (saldo)',
    precioTotal: 1465,
    saldoInicial: 725,
    cuotaPactada: 100,
    frecuencia: 'QUINCENAL',
    diasMes: [1, 16],
    fechaVenta: '2023-12-05',
    primerCobro: '2027-01-01',
    fotoTarjetaUrl: 'tarjetas/0b1c2d3e-aaaa-bbbb.jpg',
  });
  assert.equal(r.status, 201);
  assert.equal(r.body.cobro.saldo, 725);
  assert.equal(r.body.cobro.proximoCobro, '2027-01-01');
  assert.equal(r.body.fotoUrl, 'https://storage.test/ver/tarjetas/0b1c2d3e-aaaa-bbbb.jpg?token=y');
  const mala = await api('POST', '/ventas', { ...r.body, id: undefined, clienteId: cli.id, fotoTarjetaUrl: 'https://otro.sitio/foto.jpg' });
  assert.equal(mala.status, 400);
});

test('ventas: listar con filtros y PATCH de cuota, patrón y estado', async () => {
  const { cli, v } = await crearClienteYVenta();
  assert.equal((await api('GET', `/ventas?estado=ACTIVA&clienteId=${cli.id}`)).body.length, 1);
  assert.equal((await api('GET', '/ventas?estado=PAGADA')).body.length, 0);
  assert.equal((await api('GET', '/ventas?estado=OTRO')).status, 400);

  const p = await api('PATCH', `/ventas/${v.id}`, { cuotaPactada: 60, frecuencia: 'QUINCENAL' });
  assert.equal(p.status, 200);
  assert.equal(p.body.cuotaPactada, 60);
  assert.deepEqual(p.body.diasMes, [1, 16]);
  assert.equal(p.body.diaSemana, null);

  assert.equal((await api('PATCH', `/ventas/${v.id}`, { estado: 'PAGADA' })).status, 409);
  const rec = await api('PATCH', `/ventas/${v.id}`, { estado: 'RECOGIDA', notas: 'Se recogió la mesa' });
  assert.equal(rec.body.estado, 'RECOGIDA');
  assert.equal(rec.body.cobro.proximoCobro, null);
  assert.equal((await api('PATCH', `/ventas/${v.id}`, {})).status, 400);
});

// ---------- Pagos ----------
test('pagos: monto libre, menorACuota, tope de saldo y fecha', async () => {
  const { v } = await crearClienteYVenta();
  const r = await api('POST', `/ventas/${v.id}/pagos`, { monto: 30 });
  assert.equal(r.status, 201);
  assert.equal(r.body.pago.fecha, '2026-12-18'); // hoy por defecto
  assert.equal(r.body.pago.menorACuota, true);
  assert.equal(r.body.pago.cobroAtendido, '2026-12-17');
  assert.equal(r.body.saldo, 570);

  assert.equal((await api('POST', `/ventas/${v.id}/pagos`, { monto: 0 })).status, 400);
  assert.equal((await api('POST', `/ventas/${v.id}/pagos`, { monto: 10.555 })).status, 400);
  assert.equal((await api('POST', `/ventas/${v.id}/pagos`, { monto: 50, fecha: '2026-12-25' })).status, 400);
  const tope = await api('POST', `/ventas/${v.id}/pagos`, { monto: 571 });
  assert.equal(tope.status, 400);
  assert.match(tope.body.error, /supera el saldo/);

  const ficha = await api('GET', `/ventas/${v.id}`);
  assert.equal(ficha.body.cobro.proximoCobro, '2026-12-24');
  assert.equal(ficha.body.pagos[0].saldoDespues, 570);
});

test('pagos: saldo 0 => PAGADA; borrar el pago => ACTIVA; corregir un pago', async () => {
  const { v } = await crearClienteYVenta({ precioTotal: 100 });
  const p1 = await api('POST', `/ventas/${v.id}/pagos`, { monto: 40, fecha: '2026-12-11' });
  const p2 = await api('POST', `/ventas/${v.id}/pagos`, { monto: 60 });
  assert.equal(p2.body.estado, 'PAGADA');
  assert.equal(p2.body.pago.menorACuota, false); // pagó todo lo que quedaba
  assert.equal((await api('GET', `/ventas/${v.id}`)).body.estado, 'PAGADA');
  assert.equal((await api('POST', `/ventas/${v.id}/pagos`, { monto: 1 })).status, 409);

  const del = await api('DELETE', `/pagos/${p2.body.pago.id}`);
  assert.deepEqual(del.body, { ok: true, estado: 'ACTIVA' });

  const ed = await api('PATCH', `/pagos/${p1.body.pago.id}`, { monto: 100 });
  assert.equal(ed.body.estado, 'PAGADA');
  assert.equal((await api('PATCH', `/pagos/${p1.body.pago.id}`, { monto: 101 })).status, 400);
  const ed2 = await api('PATCH', `/pagos/${p1.body.pago.id}`, { monto: 20, nota: 'era 20, no 100' });
  assert.equal(ed2.body.estado, 'ACTIVA');
  assert.equal(ed2.body.pago.menorACuota, true);
  assert.equal((await api('DELETE', '/pagos/999')).status, 404);
});

// ---------- Seguimientos y cobranza ----------
test('seguimientos: promesa oculta, vence y vuelve a atrasados; se puede corregir y borrar', async () => {
  const { v } = await crearClienteYVenta(); // le tocaba el 17: atrasado
  let cob = await api('GET', '/cobranza/hoy');
  assert.equal(cob.body.atrasados[0].pedidos[0].diasAtraso, 1);

  assert.equal((await api('POST', `/ventas/${v.id}/seguimientos`, { resultado: 'PROMETIO_PAGO' })).status, 400);
  assert.equal((await api('POST', `/ventas/${v.id}/seguimientos`, { resultado: 'PROMETIO_PAGO', fechaPromesa: '2026-12-17' })).status, 400);
  assert.equal((await api('POST', `/ventas/${v.id}/seguimientos`, { resultado: 'SIN_FECHA', fechaPromesa: '2026-12-20' })).status, 400);

  const s = await api('POST', `/ventas/${v.id}/seguimientos`, { resultado: 'PROMETIO_PAGO', fechaPromesa: '2026-12-21', nota: 'cobra su quincena' });
  assert.equal(s.status, 201);

  cob = await api('GET', '/cobranza/hoy');
  assert.deepEqual(cob.body.resumen, { tocaHoy: 0, promesasHoy: 0, atrasados: 0, proximasPromesas: 1 });
  assert.equal(cob.body.proximasPromesas[0].pedidos[0].fechaObjetivo, '2026-12-21');
  cob = await api('GET', '/cobranza/hoy?fecha=2026-12-21');
  assert.equal(cob.body.promesasHoy.length, 1);
  assert.equal(cob.body.promesasHoy[0].totalSugerido, 50);
  hoy = '2026-12-23';
  cob = await api('GET', '/cobranza/hoy');
  assert.equal(cob.body.atrasados[0].pedidos[0].diasAtraso, 2);
  assert.equal(cob.body.atrasados[0].pedidos[0].ultimoSeguimiento.fechaPromesa, '2026-12-21');

  const ed = await api('PATCH', `/seguimientos/${s.body.id}`, { resultado: 'NO_RESPONDIO' });
  assert.equal(ed.body.fechaPromesa, null);
  assert.equal((await api('DELETE', `/seguimientos/${s.body.id}`)).status, 200);
  assert.equal((await api('GET', `/ventas/${v.id}`)).body.seguimientos.length, 0);
});

test('cobranza: fecha inválida 400 y resumen con totales', async () => {
  await crearClienteYVenta();
  assert.equal((await api('GET', '/cobranza/hoy?fecha=18-12-2026')).status, 400);
  const r = await api('GET', '/resumen');
  assert.equal(r.body.atrasados, 1);
  assert.equal(r.body.porCobrarHoy, 50);
  assert.equal(r.body.deudaTotal, 600);
});

// ---------- Fotos ----------
test('fotos: URL firmada de subida con ruta generada por la API', async () => {
  const r = await api('POST', '/fotos/url-subida', { tipo: 'image/jpeg' });
  assert.equal(r.status, 200);
  assert.match(r.body.ruta, /^tarjetas\/[0-9a-f-]{36}\.jpg$/);
  assert.ok(r.body.urlSubida.includes(r.body.ruta));
  assert.equal(r.body.objeto, r.body.ruta.slice('tarjetas/'.length));
  assert.equal(r.body.token, 'x');
  assert.equal((await api('POST', '/fotos/url-subida', { tipo: 'application/pdf' })).status, 400);
});
