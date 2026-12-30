// Reglas de una cita sin base de datos: servicios, quién puede atender, horario del día y huecos libres.
// Todas las horas son minutos desde la medianoche en la zona horaria del negocio (990 = 16:30).
import { httpError } from "../../lib/httpError.js";
import { addDays, addMinutes, daysBetween, fromMinutes, isRealDate, toMinutes, weekdayOf, zonedParts, zonedToUtc } from "../../lib/time.js";
import { LIMITS, LOCK_MINUTES } from "../../shared/catalog.js";

const clean = (value = "") => value.trim().replace(/\s+/g, " ");
export const cleanText = clean;

// ── Cliente ─────────────────────────────────────────────────────────────────────────────────────

// Ladas aceptadas: México (+52, por defecto), Estados Unidos y Canadá (+1). Siempre 10 dígitos.
export const PHONE_PATTERN = /^\+(?:52|1)\d{10}$/;

/** Teléfono en formato internacional: "+524421234567". Sin lada (10 dígitos) se asume México. */
export function normalizePhone(phone = "") {
  const digits = phone.replace(/\D/g, "");
  if (phone.trim().startsWith("+")) return `+${digits}`;
  return digits.length === 10 ? `+52${digits}` : `+${digits}`;
}

/** Los 10 dígitos locales. */
export const localPhone = (phone) => phone.replace(/\D/g, "").slice(-10);

export const normalizeCustomer = ({ name = "", phone = "", email = "" }) => ({
  name: clean(name),
  phone: normalizePhone(phone),
  email: clean(email).toLowerCase(),
});

const nameWords = (name = "") => name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);

/** ¿Es la misma persona? Sin importar acentos ni mayúsculas, y aunque uno de los dos tenga menos apellidos:
 * «Juan Perez» = «Juan Pérez López». Quien se identifica con una sola palabra solo coincide si así está registrado. */
function isSameName(saved, given) {
  const savedWords = nameWords(saved);
  const givenWords = nameWords(given);
  if (!savedWords.length || !givenWords.length) return false;
  return savedWords.every((word) => givenWords.includes(word)) || (givenWords.length > 1 && givenWords.every((word) => savedWords.includes(word)));
}

/** Segundo dato, además del teléfono, para reconocer a un cliente: su correo (opcional) o su nombre. */
export const isSameCustomer = (saved, given) => Boolean(given.email && saved.email === given.email) || isSameName(saved.name, given.name);

// ── Servicios y equipo ──────────────────────────────────────────────────────────────────────────

/** Servicios pedidos, en el orden en que se eligieron, con nombre, precio y duración vigentes. */
export function resolveServices(services, ids) {
  if (!ids.length) throw httpError(400, "Elige al menos un servicio");
  if (ids.length > LIMITS.APPOINTMENT_SERVICES) throw httpError(400, `Puedes reservar hasta ${LIMITS.APPOINTMENT_SERVICES} servicios por cita`);
  if (new Set(ids).size !== ids.length) throw httpError(400, "Elegiste el mismo servicio dos veces");
  const byId = new Map(services.filter((service) => service.active !== false).map((service) => [service.id, service]));
  return ids.map((id) => {
    const service = byId.get(id);
    if (!service) throw httpError(409, "Uno de los servicios que elegiste ya no está disponible. Vuelve a elegirlos.");
    return service;
  });
}

/** Resumen de los servicios para guardar en la cita (si luego cambian los precios, la cita conserva los suyos). */
export const serviceSnapshot = (service) => ({
  id: service.id,
  name: service.name,
  price: service.price,
  priceFrom: Boolean(service.priceFrom),
  durationMin: service.durationMin,
  imageUrl: service.imageUrl ?? "",
});

export const totalDuration = (services) => services.reduce((sum, service) => sum + service.durationMin, 0);
export const totalPrice = (services) => services.reduce((sum, service) => sum + service.price, 0);

/** Personas que aceptan citas en línea. */
export const bookableStaff = (staff) => staff.filter((member) => member.active !== false && member.bookable !== false);

/** Si nadie del equipo recibe citas, las citas son del negocio: una a la vez, con el horario del negocio. */
export const SHOP_ID = "negocio";
export const shopMember = (business) => ({ id: SHOP_ID, name: business?.name || "El negocio", role: "", days: [], from: "", to: "", bookable: true, active: true });

/** Quién puede recibir citas: el equipo que acepta citas o, si no hay nadie, el negocio. */
export const bookingPool = (site) => {
  const staff = bookableStaff(site.staff ?? []);
  return staff.length ? staff : [shopMember(site.business)];
};

/** ¿Esta persona hace todos los servicios? (Un servicio sin lista de personas lo hace todo el equipo; el negocio, todos.) */
export const canPerform = (member, services) => member.id === SHOP_ID || services.every((service) => !service.staffIds?.length || service.staffIds.includes(member.id));

/** Quién puede atender la cita: una persona elegida o, con "any", todas las que hacen esos servicios. */
export function candidateStaff(staff, services, staffId, { allowAny = true } = {}) {
  const available = bookableStaff(staff);
  if (staffId === "any") {
    if (!allowAny) throw httpError(400, "Elige con quién quieres tu cita");
    const able = available.filter((member) => canPerform(member, services));
    if (!able.length) throw httpError(409, "Nadie del equipo realiza todos esos servicios juntos. Prueba reservarlos por separado.");
    return able;
  }
  const member = available.find((item) => item.id === staffId);
  if (!member) throw httpError(409, "Esa persona ya no acepta citas en línea. Elige a otra.");
  if (!canPerform(member, services)) throw httpError(409, `${member.name} no realiza todos los servicios que elegiste`);
  return [member];
}

// ── Horario ─────────────────────────────────────────────────────────────────────────────────────

/**
 * Horario de una persona en un día: { open, close, breaks } en minutos, o null si ese día no atiende.
 * Respeta días cerrados del negocio, el horario semanal, el descanso, los días y el horario propio de la persona.
 */
export function workingWindow(schedule, member, date) {
  if ((schedule.closedDates ?? []).some((item) => item.date === date)) return null;
  const weekday = weekdayOf(date);
  const day = schedule.days.find((item) => item.day === weekday);
  if (!day?.open) return null;
  if (member?.days?.length && !member.days.includes(weekday)) return null;

  const open = Math.max(toMinutes(day.from), member?.from ? toMinutes(member.from) : 0);
  const close = Math.min(toMinutes(day.to), member?.to ? toMinutes(member.to) : 24 * 60);
  if (open >= close) return null;
  const breaks = day.breakFrom && day.breakTo ? [{ from: toMinutes(day.breakFrom), to: toMinutes(day.breakTo) }] : [];
  return { open, close, breaks };
}

/** ¿El negocio abre ese día (para alguien)? Lo usa la disponibilidad para explicar por qué no hay horarios. */
export function closedReason(schedule, date) {
  const closed = (schedule.closedDates ?? []).find((item) => item.date === date);
  if (closed) return closed.label ? `Cerrado: ${closed.label}` : "Ese día está cerrado";
  const day = schedule.days.find((item) => item.day === weekdayOf(date));
  return day?.open ? "" : "Ese día no abrimos";
}

/** Bloques de 5 minutos que ocupa una cita: [990, 995, 1000…]. */
export function blocksOf(start, durationMin) {
  return Array.from({ length: Math.ceil(durationMin / LOCK_MINUTES) }, (_, index) => start + index * LOCK_MINUTES);
}

const overlaps = (start, end, range) => start < range.to && end > range.from;

/**
 * Horarios de inicio libres (minutos) para una duración.
 * `busy`: Set de bloques de 5 min ya ocupados. `earliest`: Date mínima (ahora + anticipación) o null.
 */
export function freeStarts({ window, durationMin, slotMinutes, busy, date, timeZone, earliest }) {
  if (!window) return [];
  const starts = [];
  for (let start = window.open; start + durationMin <= window.close; start += slotMinutes) {
    const end = start + durationMin;
    if (window.breaks.some((range) => overlaps(start, end, range))) continue;
    if (blocksOf(start, durationMin).some((block) => busy.has(block))) continue;
    if (earliest && zonedToUtc(date, start, timeZone) < earliest) continue;
    starts.push(start);
  }
  return starts;
}

/** Valida la fecha contra hoy (en la zona del negocio) y el máximo de días por adelantado. */
export function assertBookableDate(date, { timeZone, maxDaysAhead, now = new Date(), allowPast = false }) {
  if (!isRealDate(date)) throw httpError(400, "La fecha no es válida");
  const today = zonedParts(now, timeZone).date;
  const ahead = daysBetween(today, date);
  if (ahead < 0 && !allowPast) throw httpError(400, "Esa fecha ya pasó. Elige hoy o un día posterior.");
  if (ahead > maxDaysAhead) throw httpError(400, `Solo se puede reservar con ${maxDaysAhead} días de anticipación como máximo`);
  return { today, ahead };
}

/** Hoy y el último día reservable ("AAAA-MM-DD") en la zona del negocio. */
export function bookingRange({ timeZone, maxDaysAhead, now = new Date() }) {
  const today = zonedParts(now, timeZone).date;
  return { today, last: addDays(today, maxDaysAhead) };
}

/** Momento mínimo para reservar: ahora + anticipación. */
export const earliestStart = (minNoticeMinutes, now = new Date()) => addMinutes(now, minNoticeMinutes);

export const parseTime = (time) => {
  const minutes = toMinutes(time);
  if (minutes === null) throw httpError(400, "La hora no es válida");
  return minutes;
};

export { fromMinutes };
