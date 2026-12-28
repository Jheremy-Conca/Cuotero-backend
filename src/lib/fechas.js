// Fechas como texto "YYYY-MM-DD" (sin hora) para evitar problemas de zona horaria.
const MS_DIA = 86_400_000;

export function parseFecha(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? '');
  if (!m) throw new Error(`Fecha inválida: ${s}`);
  const [y, mes, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mes - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mes - 1 || dt.getUTCDate() !== d) {
    throw new Error(`Fecha inválida: ${s}`);
  }
  return dt;
}

export function formatFecha(dt) {
  return dt.toISOString().slice(0, 10);
}

export function sumarDias(s, n) {
  return formatFecha(new Date(parseFecha(s).getTime() + n * MS_DIA));
}

// a - b en días
export function diferenciaDias(a, b) {
  return Math.round((parseFecha(a).getTime() - parseFecha(b).getTime()) / MS_DIA);
}

// "Hoy" según la hora de Lima (UTC-5), no la del servidor
export function hoyLima(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function diasEnMes(anio, mes0) {
  return new Date(Date.UTC(anio, mes0 + 1, 0)).getUTCDate();
}

function diaIsoSemana(dt) {
  const d = dt.getUTCDay();
  return d === 0 ? 7 : d;
}

// patron: { frecuencia, diaSemana, diasMes }
export function coincidePatron(fecha, patron) {
  const dt = parseFecha(fecha);
  if (patron.frecuencia === 'SEMANAL') return diaIsoSemana(dt) === patron.diaSemana;
  const dim = diasEnMes(dt.getUTCFullYear(), dt.getUTCMonth());
  // Un día 31 en febrero cae el último día del mes
  return (patron.diasMes ?? []).some((d) => Math.min(d, dim) === dt.getUTCDate());
}

// Primera fecha del patrón estrictamente posterior a `despuesDe`
export function proximaFechaPatron(patron, despuesDe) {
  for (let i = 1; i <= 62; i++) {
    const f = sumarDias(despuesDe, i);
    if (coincidePatron(f, patron)) return f;
  }
  throw new Error('Patrón de cobro inválido');
}

// Valida y completa el patrón. Devuelve { diaSemana, diasMes } listo para guardar.
export function normalizarPatron({ frecuencia, diaSemana, diasMes }) {
  if (frecuencia === 'SEMANAL') {
    if (!Number.isInteger(diaSemana) || diaSemana < 1 || diaSemana > 7) {
      throw new Error('Para cobro semanal indica diaSemana (1 = lunes ... 7 = domingo)');
    }
    return { diaSemana, diasMes: [] };
  }
  if (frecuencia === 'QUINCENAL') {
    const dias = diasMes?.length ? diasMes : [1, 16];
    if (dias.length !== 2) throw new Error('Cobro quincenal necesita 2 días del mes, ej. [1, 16]');
    if (dias[0] === dias[1]) throw new Error('Los dos días del cobro quincenal deben ser distintos');
    return { diaSemana: null, diasMes: [...dias].sort((a, b) => a - b) };
  }
  if (frecuencia === 'MENSUAL') {
    if (diasMes?.length !== 1) throw new Error('Cobro mensual necesita 1 día del mes, ej. [30]');
    return { diaSemana: null, diasMes };
  }
  throw new Error(`Frecuencia inválida: ${frecuencia}`);
}

// "2026-12-20" -> "20/12/2026" (para mensajes al usuario)
export function fechaCortaTexto(s) {
  if (!s) return '';
  const [a, m, d] = s.split('-');
  return `${d}/${m}/${a}`;
}
