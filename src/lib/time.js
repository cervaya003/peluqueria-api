// Fechas y horas en la zona horaria del negocio. El servidor puede correr en UTC (Render, Railway, Docker…):
// toda hora de cita se interpreta y se muestra en la zona que eligió el dueño, nunca en la del servidor.

const MINUTE_MS = 60_000;
export const DAY_MS = 24 * 60 * MINUTE_MS;

const pad = (value) => String(value).padStart(2, "0");

const partsFormatters = new Map();

function formatterFor(timeZone) {
  if (!partsFormatters.has(timeZone)) {
    partsFormatters.set(
      timeZone,
      new Intl.DateTimeFormat("en-US", {
        timeZone,
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        weekday: "short",
      }),
    );
  }
  return partsFormatters.get(timeZone);
}

const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Fecha, hora y día de la semana de un instante en la zona del negocio. */
export function zonedParts(date, timeZone) {
  const parts = Object.fromEntries(formatterFor(timeZone).formatToParts(date).map((part) => [part.type, part.value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
    weekday: WEEKDAYS[parts.weekday],
  };
}

/** Diferencia (ms) entre la hora de pared de la zona y UTC en ese instante. */
function offsetMs(instant, timeZone) {
  const parts = Object.fromEntries(formatterFor(timeZone).formatToParts(instant).map((part) => [part.type, part.value]));
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** "2026-12-06" + 990 minutos (16:30) en America/Mexico_City → Date (UTC). Maneja cambios de horario. */
export function zonedToUtc(isoDate, minutes, timeZone) {
  const [year, month, day] = isoDate.split("-").map(Number);
  const wall = Date.UTC(year, month - 1, day, 0, minutes);
  let guess = wall - offsetMs(new Date(wall), timeZone);
  // Segunda pasada: si el desfase cambió entre la suposición y el resultado (horario de verano).
  guess = wall - offsetMs(new Date(guess), timeZone);
  return new Date(guess);
}

/** "16:30" → 990. Null si no es una hora válida. */
export function toMinutes(time) {
  const match = /^(\d{2}):(\d{2})$/.exec(time ?? "");
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours < 24 && minutes < 60 ? hours * 60 + minutes : null;
}

/** 990 → "16:30". */
export const fromMinutes = (total) => `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;

/** ¿"AAAA-MM-DD" es una fecha real? */
export function isRealDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? "");
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Día de la semana (0 = domingo) de una fecha "AAAA-MM-DD" (sin zona: es un día de calendario). */
export function weekdayOf(isoDate) {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

/** Suma días a "AAAA-MM-DD". */
export function addDays(isoDate, days) {
  const [year, month, day] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** Días completos entre dos fechas "AAAA-MM-DD" (b - a). */
export function daysBetween(a, b) {
  const toUtc = (value) => {
    const [year, month, day] = value.split("-").map(Number);
    return Date.UTC(year, month - 1, day);
  };
  return Math.round((toUtc(b) - toUtc(a)) / DAY_MS);
}

/** ¿La zona horaria existe en este Node? */
export function isValidTimeZone(timeZone) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

export const addMinutes = (date, minutes) => new Date(date.getTime() + minutes * MINUTE_MS);
