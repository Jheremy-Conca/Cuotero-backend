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
export const crearClienteSchema = z.object({
  nombre: texto(120),
  telefono: textoOpcional(30),
  direccion: textoOpcional(200),
  zona: textoOpcional(60),
  notas: textoOpcional(1000),
});
export const actualizarClienteSchema = crearClienteSchema.partial();

export const buscarClientesQuery = z.object({ q: z.string().trim().max(120).optional() });

// ---------- Ventas ----------
export const crearVentaSchema = z.object({
  clienteId: id,
  articulo: texto(200),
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
});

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
  })
  .partial()
  .refine((o) => Object.keys(o).length > 0, 'No hay cambios');

export const listarVentasQuery = z.object({
  estado: estadoVenta.optional(),
  clienteId: id.optional(),
});

// ---------- Pagos ----------
export const crearPagoSchema = z.object({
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
