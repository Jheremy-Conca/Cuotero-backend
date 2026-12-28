// App Hono sin dependencias de infraestructura: el repositorio, la verificación del
// token, el storage y el reloj se inyectan (Prisma/Supabase en el Worker; memoria en pruebas).
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { ErrorApi, conflicto, invalido, noEncontrado } from './lib/errores.js';
import { hoyLima } from './lib/fechas.js';
import { armarCobranza, calcularSaldo } from './lib/cobranza.js';
import * as op from './lib/operaciones.js';
import * as v from './lib/validacion.js';
import { armarRespaldo } from './lib/respaldo.js';
import { NOMBRE_COPIA, datosDeCopia, hacerCopia } from './lib/copia.js';

function validar(schema, datos) {
  const r = schema.safeParse(datos);
  if (r.success) return r.data;
  const detalles = r.error.issues.map((i) => ({ campo: i.path.join('.') || null, mensaje: i.message }));
  throw invalido('Datos inválidos', detalles);
}

async function cuerpo(c) {
  try {
    return await c.req.json();
  } catch {
    throw invalido('El cuerpo debe ser JSON');
  }
}

const idDe = (c) => validar(v.idParam, { id: c.req.param('id') }).id;

// Resumen de un pedido para listados (cliente, búsqueda)
function resumenVenta(venta, hoy) {
  const { pagos, seguimientos, cliente, agregados, ...resto } = venta;
  return { ...resto, ...op.estadoCobro({ ...venta, seguimientos: seguimientos ?? [] }, hoy) };
}

function deudaTotal(ventas) {
  const n = ventas.filter((x) => x.estado === 'ACTIVA').reduce((acc, x) => acc + calcularSaldo(x, x.pagos), 0);
  return Math.round(n * 100) / 100;
}

/**
 * @param {object} deps
 * @param {(c) => object} deps.repo             repositorio para el request
 * @param {(token, env) => Promise<string|null>} deps.verificarToken  devuelve el email o null
 * @param {(env) => object} [deps.storage]      fotos (urlSubida, urlLectura)
 * @param {() => string} [deps.hoy]             "YYYY-MM-DD" (por defecto hoy en Lima)
 * @param {() => Date} [deps.ahora]             reloj para el nombre de las copias
 */
export function crearApp(deps) {
  const app = new Hono();
  const hoy = deps.hoy ?? (() => hoyLima());
  const ahora = deps.ahora ?? (() => new Date());

  app.use('*', async (c, next) => {
    const permitidos = (c.env?.WEB_ORIGIN ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    return cors({
      origin: (origin) => (permitidos.includes(origin) ? origin : null),
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Authorization', 'Content-Type'],
      maxAge: 86400,
    })(c, next);
  });

  app.get('/health', (c) => c.json({ ok: true, hoy: hoy() }));

  const api = new Hono();

  api.use('*', async (c, next) => {
    const m = /^Bearer (.+)$/.exec(c.req.header('Authorization') ?? '');
    if (!m) return c.json({ error: 'Falta iniciar sesión' }, 401);
    const email = await deps.verificarToken(m[1], c.env ?? {});
    if (!email) return c.json({ error: 'Sesión inválida o vencida' }, 401);
    const dueño = (c.env?.OWNER_EMAIL ?? '').toLowerCase();
    if (!dueño || email.toLowerCase() !== dueño) return c.json({ error: 'No tienes acceso' }, 403);
    const repo = deps.repo(c);
    c.set('repo', repo);
    try {
      await next();
    } finally {
      if (repo.cerrar) {
        const p = repo.cerrar();
        try {
          c.executionCtx.waitUntil(p);
        } catch {
          await p; // fuera de Workers no hay executionCtx
        }
      }
    }
  });

  // ---------- Cobranza ----------
  api.get('/cobranza/hoy', async (c) => {
    const { fecha } = validar(v.cobranzaQuery, c.req.query());
    const ventas = await c.get('repo').listarVentas({ estado: 'ACTIVA' });
    return c.json(armarCobranza(ventas, fecha ?? hoy()));
  });

  api.get('/resumen', async (c) => {
    const ventas = await c.get('repo').listarVentas({ estado: 'ACTIVA' });
    const cob = armarCobranza(ventas, hoy());
    const suma = (lista) => lista.reduce((acc, g) => acc + g.totalSugerido, 0);
    const r = (n) => Math.round(n * 100) / 100;
    return c.json({
      fecha: cob.fecha,
      ...cob.resumen,
      porCobrarHoy: r(suma(cob.tocaHoy) + suma(cob.promesasHoy) + suma(cob.atrasados)),
      deudaTotal: deudaTotal(ventas),
      pedidosActivos: ventas.length,
    });
  });

  // ---------- Clientes ----------
  api.get('/clientes', async (c) => {
    const { q } = validar(v.buscarClientesQuery, c.req.query());
    const clientes = await c.get('repo').listarClientes(q);
    return c.json(
      clientes.map(({ ventas, ...cli }) => ({
        ...cli,
        pedidosActivos: ventas.filter((x) => x.estado === 'ACTIVA').length,
        deudaTotal: deudaTotal(ventas),
      })),
    );
  });

  api.post('/clientes', async (c) => {
    const { permitirRepetido, ...datos } = validar(v.nuevoClienteSchema, await cuerpo(c));
    const repo = c.get('repo');
    const repetido = permitirRepetido ? null : await repo.clientePorNombre(datos.nombre);
    if (repetido) {
      throw new ErrorApi(409, `Ya existe un cliente llamado “${repetido.nombre}”`, {
        repetido: { id: repetido.id, nombre: repetido.nombre, zona: repetido.zona, telefono: repetido.telefono },
      });
    }
    return c.json(await repo.crearCliente(datos), 201);
  });

  api.get('/clientes/:id', async (c) => {
    const cli = await c.get('repo').obtenerCliente(idDe(c));
    if (!cli) throw noEncontrado('Cliente');
    const { ventas, ...resto } = cli;
    return c.json({ ...resto, deudaTotal: deudaTotal(ventas), ventas: ventas.map((x) => resumenVenta(x, hoy())) });
  });

  api.put('/clientes/:id', async (c) => {
    const id = idDe(c);
    const datos = validar(v.actualizarClienteSchema, await cuerpo(c));
    const repo = c.get('repo');
    if (!(await repo.clienteExiste(id))) throw noEncontrado('Cliente');
    return c.json(await repo.actualizarCliente(id, datos));
  });

  // ---------- Ventas (pedidos) ----------
  api.get('/ventas', async (c) => {
    const filtros = validar(v.listarVentasQuery, c.req.query());
    const ventas = await c.get('repo').listarVentas(filtros);
    return c.json(ventas.map((x) => ({ ...resumenVenta(x, hoy()), cliente: x.cliente })));
  });

  // Resuelve las líneas contra el catálogo y arma el `articulo`
  async function lineas(repo, detalles, yaUsados) {
    const ids = [...new Set(detalles.map((d) => d.productoId).filter(Boolean))];
    return op.prepararDetalles(detalles, await repo.productosPorIds(ids), yaUsados);
  }

  api.post('/ventas', async (c) => {
    const datos = validar(v.crearVentaSchema, await cuerpo(c));
    const repo = c.get('repo');
    if (!(await repo.clienteExiste(datos.clienteId))) throw noEncontrado('Cliente');
    if (datos.detalles) Object.assign(datos, await lineas(repo, datos.detalles));
    const venta = await repo.crearVenta(op.prepararVenta(datos));
    return c.json(await fichaVenta(c, venta), 201);
  });

  api.get('/ventas/:id', async (c) => {
    const venta = await c.get('repo').obtenerVenta(idDe(c));
    if (!venta) throw noEncontrado('Pedido');
    return c.json(await fichaVenta(c, venta));
  });

  api.patch('/ventas/:id', async (c) => {
    const id = idDe(c);
    const cambios = validar(v.actualizarVentaSchema, await cuerpo(c));
    const actualizada = await c.get('repo').enVenta(id, async (repo) => {
      const venta = await repo.obtenerVenta(id);
      if (!venta) throw noEncontrado('Pedido');
      if (cambios.detalles) {
        const yaUsados = new Set((venta.detalles ?? []).map((d) => d.productoId).filter(Boolean));
        Object.assign(cambios, await lineas(repo, cambios.detalles, yaUsados));
      }
      return repo.actualizarVenta(id, op.prepararCambiosVenta(venta, cambios));
    });
    return c.json(await fichaVenta(c, actualizada));
  });

  async function fichaVenta(c, venta) {
    let fotoUrl = null;
    if (venta.fotoTarjetaUrl && deps.storage) {
      try {
        fotoUrl = await deps.storage(c.env ?? {}).urlLectura(venta.fotoTarjetaUrl);
      } catch {
        fotoUrl = null;
      }
    }
    return {
      ...venta,
      ...op.historialConSaldo(venta),
      seguimientos: op.ordenarPorFecha(venta.seguimientos),
      cobro: op.estadoCobro(venta, hoy()),
      fotoUrl,
    };
  }

  // ---------- Productos (catálogo) ----------
  api.get('/productos', async (c) => {
    const filtros = validar(v.listarProductosQuery, c.req.query());
    return c.json(await c.get('repo').listarProductos(filtros));
  });

  api.post('/productos', async (c) => {
    const datos = validar(v.crearProductoSchema, await cuerpo(c));
    const repo = c.get('repo');
    if (await repo.productoActivoConNombre(datos.nombre)) throw conflicto(`Ya existe el producto “${datos.nombre}”`);
    return c.json(await repo.crearProducto(datos), 201);
  });

  api.get('/productos/:id', async (c) => {
    const p = await c.get('repo').obtenerProducto(idDe(c));
    if (!p) throw noEncontrado('Producto');
    return c.json(p);
  });

  api.put('/productos/:id', async (c) => {
    const id = idDe(c);
    const datos = validar(v.actualizarProductoSchema, await cuerpo(c));
    const repo = c.get('repo');
    const actual = await repo.obtenerProducto(id);
    if (!actual) throw noEncontrado('Producto');
    const nombre = datos.nombre ?? actual.nombre;
    const quedaActivo = datos.activo ?? actual.activo;
    if (quedaActivo && (await repo.productoActivoConNombre(nombre, id))) throw conflicto(`Ya existe el producto “${nombre}”`);
    return c.json(await repo.actualizarProducto(id, datos));
  });

  // ---------- Agregados (producto sumado a un pedido en curso) ----------
  api.post('/ventas/:id/agregados', async (c) => {
    const id = idDe(c);
    const datos = validar(v.crearAgregadoSchema, await cuerpo(c));
    const repo = c.get('repo');
    await repo.enVenta(id, async (rx) => {
      const venta = await rx.obtenerVenta(id);
      if (!venta) throw noEncontrado('Pedido');
      const producto = datos.productoId ? await rx.obtenerProducto(datos.productoId) : null;
      const { agregado, cambiosVenta } = op.prepararAgregado(venta, { ...datos, fecha: datos.fecha ?? hoy() }, producto, hoy());
      await rx.crearAgregado(id, agregado, cambiosVenta);
    });
    return c.json(await fichaVenta(c, await repo.obtenerVenta(id)), 201);
  });

  api.delete('/agregados/:id', async (c) => {
    const id = idDe(c);
    const repo = c.get('repo');
    const agregado = await repo.obtenerAgregado(id);
    if (!agregado) throw noEncontrado('Producto agregado');
    await repo.enVenta(agregado.ventaId, async (rx) => {
      if (!(await rx.obtenerAgregado(id))) throw noEncontrado('Producto agregado');
      const venta = await rx.obtenerVenta(agregado.ventaId);
      await rx.eliminarAgregado(id, venta.id, op.estadoTrasBorrarAgregado(venta, id));
    });
    return c.json(await fichaVenta(c, await repo.obtenerVenta(agregado.ventaId)));
  });

  // ---------- Pagos ----------
  api.post('/ventas/:id/pagos', async (c) => {
    const id = idDe(c);
    const { clave, ...datos } = validar(v.crearPagoSchema, await cuerpo(c));
    const r = await c.get('repo').enVenta(id, async (repo) => {
      const venta = await repo.obtenerVenta(id);
      if (!venta) throw noEncontrado('Pedido');
      // El mismo pago que llega otra vez (reintento): se responde lo ya guardado
      const ya = clave ? await repo.pagoPorClave(clave) : null;
      if (ya) {
        if (ya.ventaId !== id) throw conflicto('Ese código de pago ya se usó en otro pedido');
        return { status: 200, body: { pago: op.sinClave(ya), saldo: calcularSaldo(venta, venta.pagos), estado: venta.estado, repetido: true } };
      }
      const { pago, saldoDespues, estado } = op.prepararPago(venta, { ...datos, fecha: datos.fecha ?? hoy() }, hoy());
      const creado = await repo.crearPago(id, { ...pago, ...(clave && { clave }) }, estado);
      return { status: 201, body: { pago: op.sinClave(creado), saldo: saldoDespues, estado } };
    });
    return c.json(r.body, r.status);
  });

  api.patch('/pagos/:id', async (c) => {
    const id = idDe(c);
    const cambios = validar(v.actualizarPagoSchema, await cuerpo(c));
    const repo = c.get('repo');
    const previo = await repo.obtenerPago(id);
    if (!previo) throw noEncontrado('Pago');
    const out = await repo.enVenta(previo.ventaId, async (rx) => {
      const pago = await rx.obtenerPago(id);
      if (!pago) throw noEncontrado('Pago');
      const venta = await rx.obtenerVenta(pago.ventaId);
      const r = op.prepararCambiosPago(venta, pago, cambios, hoy());
      const actualizado = await rx.actualizarPago(id, r.cambios, venta.id, r.estado);
      return { pago: op.sinClave(actualizado), estado: r.estado };
    });
    return c.json(out);
  });

  api.delete('/pagos/:id', async (c) => {
    const id = idDe(c);
    const repo = c.get('repo');
    const previo = await repo.obtenerPago(id);
    if (!previo) throw noEncontrado('Pago');
    const estado = await repo.enVenta(previo.ventaId, async (rx) => {
      if (!(await rx.obtenerPago(id))) throw noEncontrado('Pago');
      const venta = await rx.obtenerVenta(previo.ventaId);
      const e = op.estadoTrasBorrarPago(venta, id);
      await rx.eliminarPago(id, venta.id, e);
      return e;
    });
    return c.json({ ok: true, estado });
  });

  // ---------- Seguimientos ----------
  api.post('/ventas/:id/seguimientos', async (c) => {
    const id = idDe(c);
    const { clave, ...datos } = validar(v.crearSeguimientoSchema, await cuerpo(c));
    const r = await c.get('repo').enVenta(id, async (repo) => {
      const venta = await repo.obtenerVenta(id);
      if (!venta) throw noEncontrado('Pedido');
      const ya = clave ? await repo.seguimientoPorClave(clave) : null;
      if (ya) {
        if (ya.ventaId !== id) throw conflicto('Ese código ya se usó en otro pedido');
        return { status: 200, body: { ...op.sinClave(ya), repetido: true } };
      }
      const seg = op.prepararSeguimiento(venta, { ...datos, fecha: datos.fecha ?? hoy() }, hoy());
      return { status: 201, body: op.sinClave(await repo.crearSeguimiento(id, { ...seg, ...(clave && { clave }) })) };
    });
    return c.json(r.body, r.status);
  });

  api.patch('/seguimientos/:id', async (c) => {
    const id = idDe(c);
    const cambios = validar(v.actualizarSeguimientoSchema, await cuerpo(c));
    const repo = c.get('repo');
    const seg = await repo.obtenerSeguimiento(id);
    if (!seg) throw noEncontrado('Seguimiento');
    const venta = await repo.obtenerVenta(seg.ventaId);
    const guardado = await repo.actualizarSeguimiento(id, op.prepararCambiosSeguimiento(seg, cambios, hoy(), venta?.fechaVenta));
    return c.json(op.sinClave(guardado));
  });

  api.delete('/seguimientos/:id', async (c) => {
    const id = idDe(c);
    const repo = c.get('repo');
    if (!(await repo.obtenerSeguimiento(id))) throw noEncontrado('Seguimiento');
    await repo.eliminarSeguimiento(id);
    return c.json({ ok: true });
  });

  // ---------- Respaldo (Excel) ----------
  api.get('/respaldo', async (c) => {
    const repo = c.get('repo');
    const clientes = await repo.todosLosClientes();
    const ventas = await repo.listarVentas();
    const productos = await repo.listarProductos();
    return c.json(armarRespaldo({ clientes, ventas, productos }, hoy()));
  });

  // ---------- Copias de seguridad (se hacen solas cada noche; ver src/index.js) ----------
  const almacenCopias = (c) => {
    const almacen = deps.storage?.(c.env ?? {})?.copias;
    if (!almacen) throw new ErrorApi(503, 'Las copias de seguridad no están configuradas');
    return almacen;
  };

  api.get('/copias', async (c) => {
    return c.json({ copias: await almacenCopias(c).listar() });
  });

  api.post('/copias', async (c) => {
    const almacen = almacenCopias(c);
    const copia = await hacerCopia(c.get('repo'), almacen, ahora());
    return c.json({ ...copia, url: await almacen.urlDescarga(copia.nombre) }, 201);
  });

  // La copia de ese día convertida en el respaldo del Excel (mismo formato que GET /respaldo)
  api.get('/copias/:nombre/respaldo', async (c) => {
    const nombre = c.req.param('nombre');
    if (!NOMBRE_COPIA.test(nombre)) throw new ErrorApi(404, 'Copia no encontrada');
    const copia = await almacenCopias(c).leer(nombre);
    if (!copia) throw new ErrorApi(404, 'Copia no encontrada');
    let datos;
    try {
      datos = datosDeCopia(copia);
    } catch {
      throw new ErrorApi(422, 'Esa copia no se puede leer');
    }
    return c.json(armarRespaldo(datos, datos.hoy));
  });

  api.get('/copias/:nombre', async (c) => {
    const nombre = c.req.param('nombre');
    if (!NOMBRE_COPIA.test(nombre)) throw new ErrorApi(404, 'Copia no encontrada');
    const url = await almacenCopias(c).urlDescarga(nombre);
    if (!url) throw new ErrorApi(404, 'Copia no encontrada');
    return c.json({ nombre, url });
  });

  // ---------- Fotos de tarjetas ----------
  api.post('/fotos/url-subida', async (c) => {
    const { tipo } = validar(v.urlSubidaSchema, await cuerpo(c));
    if (!deps.storage) throw new ErrorApi(503, 'Las fotos no están configuradas');
    const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[tipo];
    const ruta = `tarjetas/${crypto.randomUUID()}.${ext}`;
    const { bucket, objeto, token, url } = await deps.storage(c.env ?? {}).urlSubida(ruta);
    return c.json({ ruta, bucket, objeto, token, urlSubida: url });
  });

  app.route('/api', api);

  app.notFound((c) => c.json({ error: 'Ruta no encontrada' }, 404));
  app.onError((err, c) => {
    if (err instanceof ErrorApi) {
      return c.json({ error: err.message, ...(err.detalles && { detalles: err.detalles }) }, err.status);
    }
    // Clave única repetida (dos envíos idénticos que se cruzaron): ya quedó guardado
    if (err?.code === 'P2002') return c.json({ error: 'Este registro ya se había guardado. Actualiza la pantalla.' }, 409);
    console.error(err); // queda en los logs del Worker, no se envía al cliente
    return c.json({ error: 'Ocurrió un error en el servidor. Intenta de nuevo.' }, 500);
  });

  return app;
}
