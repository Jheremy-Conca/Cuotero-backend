// Copia de seguridad: todas las filas de todas las tablas tal cual están en la base,
// para poder restaurarlas (scripts/restaurar.js). Sin Hono, Prisma ni Storage.
import { hoyLima } from './fechas.js';
import { mapAgregado, mapCliente, mapPago, mapProducto, mapSeguimiento, mapVenta } from './mapeo.js';

// En orden de dependencias: así se restauran sin romper llaves foráneas
export const TABLAS = ['Cliente', 'Producto', 'Venta', 'VentaDetalle', 'Pago', 'Seguimiento', 'Agregado'];

export const VERSION_COPIA = 1;
export const DIAS_GUARDADAS = 35; // las automáticas más viejas se borran…
export const MINIMO_GUARDADAS = 7; // …pero siempre quedan al menos estas

export const NOMBRE_COPIA = /^cuotero-(\d{4}-\d{2}-\d{2})-(\d{2})(\d{2})\.json$/;

function horaLima(now) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Lima', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(now)
    .replace(':', '');
}

// "cuotero-2026-12-28-0300.json" (fecha y hora de Lima)
export function nombreCopia(now = new Date()) {
  return `cuotero-${hoyLima(now)}-${horaLima(now)}.json`;
}

export function armarCopia(tablas, now = new Date()) {
  const datos = {};
  const conteo = {};
  for (const t of TABLAS) {
    datos[t] = tablas[t] ?? [];
    conteo[t] = datos[t].length;
  }
  return { app: 'cuotero', version: VERSION_COPIA, creada: now.toISOString(), conteo, tablas: datos };
}

// Datos de un archivo de la lista del bucket (los que no son copias se ignoran)
export function infoCopia(nombre, bytes = null) {
  const m = NOMBRE_COPIA.exec(nombre);
  if (!m) return null;
  return { nombre, fecha: m[1], hora: `${m[2]}:${m[3]}`, bytes };
}

// Más nueva primero
export function ordenarCopias(lista) {
  return lista.filter(Boolean).sort((a, b) => (a.nombre < b.nombre ? 1 : a.nombre > b.nombre ? -1 : 0));
}

// Nombres que ya se pueden borrar: más de DIAS_GUARDADAS días, sin bajar de MINIMO_GUARDADAS
export function copiasParaBorrar(copias, hoy) {
  const limite = new Date(`${hoy}T00:00:00Z`);
  limite.setUTCDate(limite.getUTCDate() - DIAS_GUARDADAS);
  const corte = limite.toISOString().slice(0, 10);
  return ordenarCopias([...copias])
    .slice(MINIMO_GUARDADAS)
    .filter((c) => c.fecha < corte)
    .map((c) => c.nombre);
}

// Revisa que un archivo sea una copia de Cuotero antes de restaurarla
export function revisarCopia(obj) {
  if (!obj || obj.app !== 'cuotero' || !obj.tablas) throw new Error('El archivo no es una copia de Cuotero');
  if (obj.version !== VERSION_COPIA) throw new Error(`Versión de copia no soportada: ${obj.version}`);
  for (const t of TABLAS) {
    if (!Array.isArray(obj.tablas[t])) throw new Error(`A la copia le falta la tabla ${t}`);
  }
  return obj;
}

/**
 * Hace una copia ahora: la guarda en el almacén y borra las muy viejas.
 * @param {{ volcado: () => Promise<object> }} repo
 * @param {{ guardar, listar, borrar }} almacen  ver storage.js (copias)
 */
export async function hacerCopia(repo, almacen, now = new Date()) {
  const copia = armarCopia(await repo.volcado(), now);
  const nombre = nombreCopia(now);
  const texto = JSON.stringify(copia);
  await almacen.guardar(nombre, texto);
  try {
    const viejas = copiasParaBorrar(await almacen.listar(), hoyLima(now));
    if (viejas.length) await almacen.borrar(viejas);
  } catch (e) {
    console.error('No se pudieron borrar copias viejas', e); // la copia nueva ya quedó guardada
  }
  return { ...infoCopia(nombre, new TextEncoder().encode(texto).length), conteo: copia.conteo };
}

// Copia -> los mismos objetos que da el repositorio, para armar el Excel de ese día (armarRespaldo).
// "hoy" es el día en que se hizo la copia: atrasos y próximos cobros quedan como estaban entonces.
export function datosDeCopia(copia) {
  const t = revisarCopia(copia).tablas;
  const porFecha = (a, b) => (a.fecha === b.fecha ? a.id - b.id : a.fecha < b.fecha ? -1 : 1);
  const de = (filas, ventaId) => filas.filter((f) => f.ventaId === ventaId);
  const ventas = t.Venta.map((v) =>
    mapVenta({
      ...v,
      pagos: de(t.Pago, v.id).map(mapPago).sort(porFecha),
      seguimientos: de(t.Seguimiento, v.id).map(mapSeguimiento).sort(porFecha),
      detalles: de(t.VentaDetalle, v.id).sort((a, b) => a.id - b.id),
      agregados: de(t.Agregado, v.id).map(mapAgregado).sort(porFecha),
    }),
  );
  return {
    hoy: hoyLima(new Date(copia.creada)),
    clientes: t.Cliente.map(mapCliente),
    ventas,
    productos: t.Producto.map(mapProducto),
  };
}
