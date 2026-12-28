// Esquemas Zod de las entradas de la API (mensajes en español).
import { z } from 'zod';
import { esFechaValida } from './operaciones.js';

z.config(z.locales.es());

const texto = (max) => z.string().trim().min(1, 'No puede estar vacío').max(max);
const textoOpcional = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

export const fecha = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha con formato AAAA-MM-DD')
  .refine(esFechaValida, 'Fecha inválida');

const dosDecimales = (n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6;
const monto = z
  .number({ error: 'Debe ser un número' })
  .finite()
  .max(99_999_999.99)
  .refine(dosDecimales, 'Máximo 2 decimales');
const montoPositivo = monto.refine((n) => n > 0, 'Debe ser mayor a 0');
const montoNoNegativo = monto.refine((n) => n >= 0, 'No puede ser negativo');

const id = z.coerce.number().int().positive();

// Ruta del objeto en el bucket privado de fotos (la sube el frontend con URL firmada)
export const rutaFoto = z
  .string()
  .regex(/^tarjetas\/[a-z0-9-]{8,64}\.(jpg|jpeg|png|webp)$/, 'Ruta de foto inválida');

export const frecuencia = z.enum(['SEMANAL', 'QUINCENAL', 'MENSUAL']);
export const estadoVenta = z.enum(['ACTIVA', 'PAGADA', 'RECOGIDA']);
export const resultado = z.enum(['NO_RESPONDIO', 'SIN_FECHA', 'PROMETIO_PAGO']);

const diaSemana = z.number().int().min(1).max(7);
const diasMes = z.array(z.number().int().min(1).max(31)).max(2);

// ---------- Clientes ----------
// Nombre sin espacios repetidos ("Rosa  Pérez" = "Rosa Pérez")
const nombreCliente = texto(120).transform((s) => s.replace(/\s+/g, ' '));

export const crearClienteSchema = z.object({
  nombre: nombreCliente,
  telefono: textoOpcional(30),
  direccion: textoOpcional(200),
  zona: textoOpcional(60),
  notas: textoOpcional(1000),
});
export const actualizarClienteSchema = crearClienteSchema.partial();
// Al crear: si ya hay un cliente con ese nombre se avisa, salvo que se confirme
export const nuevoClienteSchema = crearClienteSchema.extend({ permitirRepetido: z.boolean().optional() });

// Código que genera la app por cada registro (idempotencia ante reintentos)
const clave = z.string().regex(/^[A-Za-z0-9-]{8,64}$/, 'Clave inválida');

export const buscarClientesQuery = z.object({ q: z.string().trim().max(120).optional() });

// ---------- Productos (catálogo) ----------
const booleanoQuery = z.enum(['true', 'false']).transform((v) => v === 'true');

export const crearProductoSchema = z.object({
  nombre: z.string().trim().min(2, 'Mínimo 2 caracteres').max(80),
  categoria: textoOpcional(60),
  precioCuotas: montoPositivo.nullish(),
  precioContado: montoPositivo.nullish(),
  stockMinimo: z.number().int().min(0).max(9999).optional(),
  controlaStock: z.boolean().optional(),
});
export const actualizarProductoSchema = crearProductoSchema
  .extend({ activo: z.boolean() })
  .partial()
  .refine((o) => Object.keys(o).length > 0, 'No hay cambios');

export const listarProductosQuery = z.object({
  q: z.string().trim().max(80).optional(),
  activo: booleanoQuery.optional(),
});

// Línea de un pedido: un producto del catálogo o un texto libre
export const detalleSchema = z
  .object({
    productoId: id.nullish(),
    descripcion: textoOpcional(120),
    cantidad: z.number().int('Cantidad entera').min(1, 'Cantidad mínima 1').max(999),
    precioUnitario: montoPositivo,
  })
  .refine((d) => d.productoId || d.descripcion, { message: 'Elige un producto o escribe la descripción', path: ['descripcion'] });

const detalles = z.array(detalleSchema).min(1, 'Agrega al menos un producto').max(20, 'Máximo 20 productos por pedido');

// ---------- Ventas ----------
export const crearVentaSchema = z
  .object({
    clienteId: id,
    articulo: texto(200).optional(), // texto libre (pedidos sin líneas); con líneas se arma solo
    detalles: detalles.optional(),
    precioTotal: montoPositivo,
    precioContado: montoPositivo.nullish(),
    inicial: montoNoNegativo.optional(),
    saldoInicial: montoPositivo.nullish(),
    cuotaPactada: montoPositivo,
    frecuencia,
    diaSemana: diaSemana.nullish(),
    diasMes: diasMes.optional(),
    fechaVenta: fecha,
    primerCobro: fecha.nullish(),
    notas: textoOpcional(2000),
    fotoTarjetaUrl: rutaFoto.nullish(),
  })
  .refine((o) => o.articulo || o.detalles, { message: 'Escribe el artículo o agrega productos', path: ['articulo'] });

export const actualizarVentaSchema = z
  .object({
    articulo: texto(200),
    precioTotal: montoPositivo,
    precioContado: montoPositivo.nullable(),
    inicial: montoNoNegativo,
    saldoInicial: montoPositivo.nullable(),
    cuotaPactada: montoPositivo,
    frecuencia,
    diaSemana: diaSemana.nullable(),
    diasMes,
    fechaVenta: fecha,
    primerCobro: fecha.nullable(),
    estado: estadoVenta,
    notas: textoOpcional(2000),
    fotoTarjetaUrl: rutaFoto.nullable(),
    detalles, // reemplaza todas las líneas del pedido
  })
  .partial()
  .refine((o) => Object.keys(o).length > 0, 'No hay cambios');

// Producto que se suma a un pedido en curso
export const crearAgregadoSchema = z
  .object({
    productoId: id.nullish(),
    descripcion: textoOpcional(120),
    cantidad: z.number().int('Cantidad entera').min(1, 'Cantidad mínima 1').max(999).optional(),
    precioUnitario: montoPositivo,
    fecha: fecha.optional(), // por defecto hoy (Lima)
    cuotaPactada: montoPositivo.optional(), // nueva cuota, si cambia
    nota: textoOpcional(500),
  })
  .refine((d) => d.productoId || d.descripcion, { message: 'Elige un producto o escribe la descripción', path: ['descripcion'] });

export const listarVentasQuery = z.object({
  estado: estadoVenta.optional(),
  clienteId: id.optional(),
});

// ---------- Pagos ----------
export const crearPagoSchema = z.object({
  clave: clave.optional(),
  monto: montoPositivo,
  fecha: fecha.optional(), // por defecto hoy (Lima)
  nota: textoOpcional(500),
});
export const actualizarPagoSchema = z
  .object({ monto: montoPositivo, fecha, nota: textoOpcional(500) })
  .partial()
  .refine((o) => Object.keys(o).length > 0, 'No hay cambios');

// ---------- Seguimientos ----------
export const crearSeguimientoSchema = z.object({
  clave: clave.optional(),
  resultado,
  fecha: fecha.optional(), // por defecto hoy (Lima)
  fechaPromesa: fecha.nullish(),
  nota: textoOpcional(500),
});
export const actualizarSeguimientoSchema = z
  .object({ resultado, fecha, fechaPromesa: fecha.nullable(), nota: textoOpcional(500) })
  .partial()
  .refine((o) => Object.keys(o).length > 0, 'No hay cambios');

// ---------- Otros ----------
export const cobranzaQuery = z.object({ fecha: fecha.optional() });
export const urlSubidaSchema = z.object({ tipo: z.enum(['image/jpeg', 'image/png', 'image/webp']) });
export const idParam = z.object({ id });
