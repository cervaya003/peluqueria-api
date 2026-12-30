// Mensajes de Telegram para el negocio. Formato HTML de Telegram: todo texto del cliente se escapa.
const FALLBACK_REGION = { locale: "es-MX", currency: "MXN" };

export const escape = (value = "") => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function priceFormatter({ locale, currency }) {
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency });
  } catch {
    return new Intl.NumberFormat(FALLBACK_REGION.locale, { style: "currency", currency: FALLBACK_REGION.currency });
  }
}

/** "sábado 12 de diciembre de 2026" (la fecha llega como AAAA-MM-DD y se lee tal cual, sin zona horaria). */
export function formatLongDate(value, locale = FALLBACK_REGION.locale) {
  if (!value) return "";
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const options = { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" };
  try {
    return date.toLocaleDateString(locale, options).replace(",", "");
  } catch {
    return date.toLocaleDateString(FALLBACK_REGION.locale, options).replace(",", "");
  }
}

/** "16:30" → "4:30 p.m." según el formato regional. */
export function formatTime(time, locale = FALLBACK_REGION.locale) {
  if (!time) return "";
  const [hours, minutes] = time.split(":").map(Number);
  const date = new Date(Date.UTC(2026, 0, 1, hours, minutes));
  try {
    return date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
  } catch {
    return time;
  }
}

/** "1 h 15 min" */
export function formatDuration(minutes) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/** "+524421234567" → "+52 442 123 4567"; "+14155550123" → "+1 (415) 555-0123". */
export function formatPhone(phone = "") {
  const mexico = phone.match(/^\+52(\d{3})(\d{3})(\d{4})$/);
  if (mexico) return `+52 ${mexico[1]} ${mexico[2]} ${mexico[3]}`;
  const northAmerica = phone.match(/^\+1(\d{3})(\d{3})(\d{4})$/);
  if (northAmerica) return `+1 (${northAmerica[1]}) ${northAmerica[2]}-${northAmerica[3]}`;
  return phone;
}

export const formatFolio = (number) => `#${String(number).padStart(4, "0")}`;

/** "sábado 6 de diciembre · 4:30 p.m. – 5:45 p.m." */
export const formatWhen = (appointment) =>
  `${formatLongDate(appointment.date, appointment.locale)} · ${formatTime(appointment.time, appointment.locale)} – ${formatTime(appointment.endTime, appointment.locale)}`;

const servicesLines = (appointment, price) =>
  appointment.services.map((service) => `• ${escape(service.name)} — ${price.format(service.price)}${service.priceFrom ? " (desde)" : ""} · ${formatDuration(service.durationMin)}`);

/** Aviso de cita nueva. */
export function formatAppointmentMessage(appointment) {
  const price = priceFormatter(appointment);
  const { customer } = appointment;
  return [
    `✂️ <b>Nueva cita ${formatFolio(appointment.number)}</b>${appointment.status === "pending" ? " · <i>por confirmar</i>" : ""}`,
    "",
    `📅 <b>${escape(formatLongDate(appointment.date, appointment.locale))}</b>`,
    `🕒 <b>${escape(formatTime(appointment.time, appointment.locale))} – ${escape(formatTime(appointment.endTime, appointment.locale))}</b> (${formatDuration(appointment.durationMin)})`,
    `💈 Con: <b>${escape(appointment.staff.name)}</b>${appointment.staff.assigned ? " (asignado: sin preferencia)" : ""}`,
    "",
    `👤 <b>${escape(customer.name)}</b>`,
    `📞 ${escape(formatPhone(customer.phone))}`,
    customer.email ? `✉️ ${escape(customer.email)}` : null,
    "",
    "🧾 <b>Servicios</b>",
    ...servicesLines(appointment, price),
    "",
    `💰 <b>Total${appointment.approximate ? " aproximado" : ""}: ${price.format(appointment.total)}</b>`,
    appointment.notes ? `\n📝 <b>Notas:</b> ${escape(appointment.notes)}` : null,
    appointment.status === "pending" ? "\nConfírmala en el panel → Agenda." : null,
  ]
    .filter((line) => line !== null)
    .join("\n");
}

/** Aviso: el cliente canceló su cita. */
export function formatCancelMessage(appointment) {
  return [
    `❌ <b>Cita cancelada por el cliente ${formatFolio(appointment.number)}</b>`,
    `👤 ${escape(appointment.customer.name)} · ${escape(formatPhone(appointment.customer.phone))}`,
    `📅 ${escape(formatWhen(appointment))}`,
    `💈 ${escape(appointment.staff.name)}`,
    "",
    "El horario quedó libre otra vez.",
  ].join("\n");
}
