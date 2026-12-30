// Correos de la cita: aviso al negocio, confirmación para el cliente y cambios de estado.
// Diseño con tablas y estilos en línea (lo único que respetan Gmail, Outlook y Apple Mail), con los colores
// y el logo del negocio guardados en la cita (`appointment.brand`). Todo texto se escapa.
import { escape, formatDuration, formatFolio, formatLongDate, formatPhone, formatTime, priceFormatter } from "./appointments.message.js";

const WIDTH = 640;
const THUMB = 56;
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const DEFAULT_COLORS = { primary: "#1c1b19", primaryText: "#ffffff", accent: "#80551f", background: "#f6f1ea", surface: "#ffffff", text: "#1c1b19", muted: "#6e6a63", inverse: "#1c1b19", inverseText: "#f6f1ea" };

const isHex = (value) => /^#[0-9a-f]{6}$/i.test(value ?? "");

function palette(appointment) {
  const brand = appointment.brand?.colors ?? {};
  return Object.fromEntries(Object.entries(DEFAULT_COLORS).map(([key, fallback]) => [key, isHex(brand[key]) ? brand[key] : fallback]));
}

/** Versión clara de un color (mezclado con blanco): los correos no soportan rgba de forma fiable. */
function tint(hex, amount) {
  const value = Number.parseInt(hex.slice(1), 16);
  const mix = (channel) => Math.round(255 - (255 - channel) * amount);
  return `#${[(value >> 16) & 255, (value >> 8) & 255, value & 255].map((channel) => mix(channel).toString(16).padStart(2, "0")).join("")}`;
}

/** Miniatura cuadrada. Solo URLs https públicas: Gmail no puede descargar fotos de localhost. */
export function thumbnail(url, size = THUMB * 2) {
  if (!/^https:\/\//.test(url ?? "")) return "";
  try {
    const parsed = new URL(url);
    if (parsed.hostname === "images.unsplash.com") {
      for (const [key, value] of Object.entries({ w: size, h: size, fit: "crop", q: 70, fm: "jpg" })) parsed.searchParams.set(key, value);
      return parsed.toString();
    }
    if (parsed.hostname === "res.cloudinary.com" && parsed.pathname.includes("/upload/")) {
      return url.replace("/upload/", `/upload/c_fill,w_${size},h_${size},q_auto,f_jpg/`);
    }
    return url;
  } catch {
    return "";
  }
}

const compactUtc = (date) => new Date(date).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/** Enlace para agregar la cita a Google Calendar. */
export function calendarLink(appointment) {
  const brand = appointment.brand ?? {};
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: `${appointment.services.map((service) => service.name).join(" + ")} · ${brand.name ?? ""}`.trim(),
    dates: `${compactUtc(appointment.startAt)}/${compactUtc(appointment.endAt)}`,
    details: `Folio ${formatFolio(appointment.number)} · con ${appointment.staff.name}`,
    location: brand.address ?? "",
  });
  return `https://calendar.google.com/calendar/render?${params}`;
}

export function mapsLink(brand = {}) {
  if (/^https?:\/\//.test(brand.mapsUrl ?? "")) return brand.mapsUrl;
  return brand.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(brand.address)}` : "";
}

// ── Piezas del diseño ──────────────────────────────────────────────────────────────────────────

function header(appointment, colors) {
  const brand = appointment.brand ?? {};
  const name = escape(brand.name || appointment.businessName || "Tu cita");
  const logo = /^https:\/\//.test(brand.logoUrl ?? "")
    ? `<img src="${escape(brand.logoUrl)}" alt="${name}" height="44" style="display:block;height:44px;max-width:220px;width:auto;border:0;margin:0 auto">`
    : `<div style="font-size:24px;font-weight:800;letter-spacing:-.02em;color:${colors.inverseText}">${name}</div>`;
  return `<tr><td align="center" style="background:${colors.inverse};padding:28px 32px;border-radius:16px 16px 0 0">
    ${logo}
    ${brand.tagline ? `<div style="margin-top:6px;font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:${colors.inverseText};opacity:.75">${escape(brand.tagline)}</div>` : ""}
  </td></tr>`;
}

const button = (href, label, colors, { primary = true } = {}) =>
  `<a href="${escape(href)}" style="display:inline-block;margin:4px;padding:12px 20px;border-radius:999px;font-size:14px;font-weight:600;text-decoration:none;${
    primary ? `background:${colors.primary};color:${colors.primaryText}` : `background:#ffffff;color:${colors.text};border:1px solid ${tint(colors.text, 0.2)}`
  }">${label}</a>`;

const sectionTitle = (text, colors) =>
  `<div style="margin:28px 0 8px;font-size:12px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:${colors.muted}">${text}</div>`;

/** Tarjeta tipo boleto: día, hora y con quién. */
function ticket(appointment, colors) {
  const date = formatLongDate(appointment.date, appointment.locale);
  const [weekday, ...rest] = date.split(" ");
  const cell = (label, title, detail) => `<td valign="top" width="33%" style="padding:6px">
    <div style="background:${tint(colors.accent, 0.07)};border-radius:12px;padding:14px">
      <div style="font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${colors.muted}">${label}</div>
      <div style="margin-top:6px;font-size:16px;font-weight:700;color:${colors.text}">${escape(title)}</div>
      ${detail ? `<div style="margin-top:2px;font-size:13px;color:${colors.muted}">${escape(detail)}</div>` : ""}
    </div>
  </td>`;
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>
    ${cell("📅 Día", rest.join(" "), weekday.charAt(0).toUpperCase() + weekday.slice(1))}
    ${cell("🕒 Hora", formatTime(appointment.time, appointment.locale), `hasta ${formatTime(appointment.endTime, appointment.locale)}`)}
    ${cell("💈 Con", appointment.staff.name, appointment.staff.role ?? "")}
  </tr></table>`;
}

function servicesTable(appointment, colors) {
  const price = priceFormatter(appointment);
  const line = `border-bottom:1px solid ${tint(colors.text, 0.08)}`;
  const rows = appointment.services
    .map((service) => {
      const image = thumbnail(service.imageUrl);
      const photo = image
        ? `<img src="${escape(image)}" width="${THUMB}" height="${THUMB}" alt="" style="display:block;width:${THUMB}px;height:${THUMB}px;border-radius:10px;object-fit:cover;border:0">`
        : `<div style="width:${THUMB}px;height:${THUMB}px;border-radius:10px;background:${tint(colors.accent, 0.1)};text-align:center;line-height:${THUMB}px;font-size:22px">✂️</div>`;
      return `<tr>
        <td width="${THUMB}" valign="top" style="padding:12px 14px 12px 0;${line}">${photo}</td>
        <td valign="top" style="padding:12px 0;${line}">
          <div style="font-size:15px;font-weight:700;color:${colors.text}">${escape(service.name)}</div>
          <div style="margin-top:4px;font-size:13px;color:${colors.muted}">${formatDuration(service.durationMin)}</div>
        </td>
        <td valign="top" align="right" style="padding:12px 0 12px 12px;${line};white-space:nowrap;font-size:15px;font-weight:700;color:${colors.text}">${service.priceFrom ? "desde " : ""}${price.format(service.price)}</td>
      </tr>`;
    })
    .join("");
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0">${rows}
    <tr>
      <td colspan="2" style="padding:16px 0 4px;font-size:14px;color:${colors.muted}">${formatDuration(appointment.durationMin)} · ${appointment.approximate ? "Total aproximado" : "Total"}</td>
      <td align="right" style="padding:16px 0 4px;white-space:nowrap;font-size:24px;font-weight:800;color:${colors.accent}">${price.format(appointment.total)}</td>
    </tr>
    ${appointment.approximate ? `<tr><td colspan="3" style="font-size:12px;color:${colors.muted}">Algunos precios son «desde»: el total final se confirma en tu visita.</td></tr>` : ""}
  </table>`;
}

const notesBlock = (appointment, colors) =>
  appointment.notes
    ? `${sectionTitle("📝 Notas para tu estilista", colors)}<div style="background:${tint(colors.accent, 0.05)};border-radius:12px;padding:14px 16px;font-size:14px;line-height:1.5;color:${colors.text}">${escape(appointment.notes)}</div>`
    : "";

function footer(appointment, colors, closing) {
  const brand = appointment.brand ?? {};
  const lines = [brand.address && `📍 ${escape(brand.address)}`].filter(Boolean);
  const link = (href, label) => `<a href="${escape(href)}" style="color:${colors.accent};font-weight:600;text-decoration:none">${label}</a>`;
  const links = [
    brand.whatsapp && link(`https://wa.me/${brand.whatsapp}`, "WhatsApp"),
    mapsLink(brand) && link(mapsLink(brand), "Cómo llegar"),
    /^https?:\/\//.test(brand.instagram ?? "") && link(brand.instagram, "Instagram"),
  ].filter(Boolean);
  return `<tr><td align="center" style="padding:24px 32px 32px;font-size:12px;line-height:1.6;color:${colors.muted}">
    <div style="font-size:14px;font-weight:700;color:${colors.text}">${escape(brand.name || appointment.businessName || "")}</div>
    ${lines.length ? `<div style="margin-top:4px">${lines.join(" &nbsp;·&nbsp; ")}</div>` : ""}
    ${links.length ? `<div style="margin-top:6px">${links.join(" &nbsp;·&nbsp; ")}</div>` : ""}
    <div style="margin-top:12px">${closing}</div>
  </td></tr>`;
}

function layout(colors, appointment, { preheader, body, closing }) {
  const background = colors.background;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>${escape(preheader)}</title></head>
<body style="margin:0;padding:0;background:${background};font-family:${FONT};-webkit-font-smoothing:antialiased">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0">${escape(preheader)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${background}"><tr><td align="center" style="padding:24px 12px">
    <table role="presentation" width="${WIDTH}" cellspacing="0" cellpadding="0" style="width:100%;max-width:${WIDTH}px;background:#ffffff;border-radius:16px;box-shadow:0 8px 30px rgba(0,0,0,.06)">
      ${header(appointment, colors)}
      <tr><td style="padding:32px 32px 8px">${body}</td></tr>
      ${footer(appointment, colors, closing)}
    </table>
  </td></tr></table>
</body></html>`;
}

const folioPill = (appointment, colors) =>
  `<span style="display:inline-block;padding:6px 14px;border-radius:999px;background:${tint(colors.accent, 0.12)};color:${colors.accent};font-size:14px;font-weight:700;letter-spacing:.02em">Folio ${formatFolio(appointment.number)}</span>`;

const bigCheck = (colors, symbol = "✓") =>
  `<div style="margin:0 auto;width:64px;height:64px;border-radius:999px;background:${colors.primary};color:${colors.primaryText};line-height:64px;font-size:30px;font-weight:700">${symbol}</div>`;

const replyToOf = (appointment) => appointment.brand?.email || undefined;

// ── Correos ────────────────────────────────────────────────────────────────────────────────────

/** Aviso al negocio: todo para atender la cita, con botones para contactar al cliente. */
export function businessEmail(appointment) {
  const colors = palette(appointment);
  const { customer } = appointment;
  const price = priceFormatter(appointment);
  const when = `${formatLongDate(appointment.date, appointment.locale)} · ${formatTime(appointment.time, appointment.locale)}`;

  const body = `
    <div style="text-align:center">
      <div style="font-size:40px;line-height:1">✂️</div>
      <h1 style="margin:12px 0 10px;font-size:26px;line-height:1.2;color:${colors.text}">¡Tienes una cita nueva!</h1>
      ${folioPill(appointment, colors)}
      ${appointment.status === "pending" ? `<div style="margin-top:10px;font-size:14px;color:${colors.text}">⏳ Está <strong>por confirmar</strong>: confírmala en el panel → Agenda.</div>` : ""}
    </div>
    ${sectionTitle("📅 Cuándo", colors)}
    ${ticket(appointment, colors)}
    ${sectionTitle("👤 Cliente", colors)}
    <div style="font-size:18px;font-weight:700;color:${colors.text}">${escape(customer.name)}</div>
    <div style="margin-top:2px;font-size:14px;color:${colors.muted}">${escape(formatPhone(customer.phone))}${customer.email ? ` · ${escape(customer.email)}` : ""}</div>
    <div style="margin-top:10px">
      ${button(`tel:${customer.phone}`, "📞 Llamar", colors)}
      ${button(`https://wa.me/${customer.phone.replace(/\D/g, "")}`, "💬 WhatsApp", colors, { primary: false })}
    </div>
    ${sectionTitle("🧾 Servicios", colors)}
    ${servicesTable(appointment, colors)}
    ${notesBlock(appointment, colors)}`;

  return {
    subject: `✂️ Nueva cita ${formatFolio(appointment.number)} · ${customer.name} · ${when}`,
    html: layout(colors, appointment, {
      preheader: `${customer.name} reservó para el ${when} con ${appointment.staff.name} (${price.format(appointment.total)}).`,
      body,
      closing: "Aviso automático de tu sistema de reservas. También te llegó por Telegram.",
    }),
    replyTo: customer.email || undefined,
  };
}

/** Confirmación para el cliente: cuándo, con quién, qué servicios y cómo llegar. */
export function customerEmail(appointment) {
  const colors = palette(appointment);
  const brand = appointment.brand ?? {};
  const name = brand.name || appointment.businessName || "Tu cita";
  const pending = appointment.status === "pending";
  const maps = mapsLink(brand);

  const body = `
    <div style="text-align:center">
      ${bigCheck(colors, pending ? "⏳" : "✓")}
      <h1 style="margin:16px 0 6px;font-size:26px;line-height:1.2;color:${colors.text}">${pending ? "Recibimos tu solicitud" : "¡Tu cita está confirmada!"}, ${escape(appointment.customer.name.split(" ")[0])}</h1>
      <div style="font-size:16px;color:${colors.muted}">${pending ? "Te avisaremos en cuanto la confirmemos." : "Te esperamos. Llega 5 minutos antes."}</div>
      <div style="margin-top:14px">${folioPill(appointment, colors)}</div>
    </div>
    ${sectionTitle("📅 Tu cita", colors)}
    ${ticket(appointment, colors)}
    <div style="margin-top:14px;text-align:center">
      ${button(calendarLink(appointment), "📅 Agregar a mi calendario", colors)}
      ${maps ? button(maps, "📍 Cómo llegar", colors, { primary: false }) : ""}
    </div>
    ${sectionTitle("🧾 Servicios", colors)}
    ${servicesTable(appointment, colors)}
    ${notesBlock(appointment, colors)}
    ${appointment.policy ? `${sectionTitle("ℹ️ Antes de tu visita", colors)}<div style="font-size:14px;line-height:1.5;color:${colors.text}">${escape(appointment.policy)}</div>` : ""}
    ${
      brand.whatsapp
        ? `<div style="margin-top:24px;text-align:center">${button(`https://wa.me/${brand.whatsapp}?text=${encodeURIComponent(`Hola, tengo una pregunta sobre mi cita ${formatFolio(appointment.number)}`)}`, "💬 ¿Dudas? Escríbenos", colors, { primary: false })}</div>`
        : ""
    }`;

  return {
    subject: pending
      ? `⏳ Recibimos tu solicitud de cita ${formatFolio(appointment.number)} · ${name}`
      : `✅ Cita confirmada: ${formatLongDate(appointment.date, appointment.locale)} a las ${formatTime(appointment.time, appointment.locale)} · ${name}`,
    html: layout(colors, appointment, {
      preheader: `${formatLongDate(appointment.date, appointment.locale)} · ${formatTime(appointment.time, appointment.locale)} con ${appointment.staff.name}.`,
      body,
      closing: `Recibiste este correo porque reservaste en ${escape(name)}. Puedes cancelar desde «Mi perfil» en nuestra app o respondiendo a este correo.`,
    }),
    replyTo: replyToOf(appointment),
  };
}

/** Correo al cliente cuando el negocio confirma, cancela o completa su cita. `null` si ese cambio no se avisa. */
export function statusEmail(appointment, { loyalty = null } = {}) {
  const colors = palette(appointment);
  const name = appointment.brand?.name || appointment.businessName || "Tu cita";
  const folio = formatFolio(appointment.number);
  const first = escape(appointment.customer.name.split(" ")[0]);
  const closing = `Recibiste este correo por tu cita en ${escape(name)}.`;

  if (appointment.status === "confirmed") {
    const body = `
      <div style="text-align:center">
        ${bigCheck(colors)}
        <h1 style="margin:16px 0 6px;font-size:26px;line-height:1.2;color:${colors.text}">¡Confirmamos tu cita, ${first}!</h1>
        <div style="margin-top:14px">${folioPill(appointment, colors)}</div>
      </div>
      ${sectionTitle("📅 Tu cita", colors)}
      ${ticket(appointment, colors)}
      <div style="margin-top:14px;text-align:center">${button(calendarLink(appointment), "📅 Agregar a mi calendario", colors)}</div>`;
    return {
      subject: `✅ Tu cita ${folio} está confirmada · ${name}`,
      html: layout(colors, appointment, { preheader: `Cita ${folio} confirmada.`, body, closing }),
      replyTo: replyToOf(appointment),
    };
  }

  if (appointment.status === "cancelled") {
    const body = `
      <div style="text-align:center">
        <h1 style="margin:8px 0 6px;font-size:24px;line-height:1.2;color:${colors.text}">Tu cita ${folio} fue cancelada</h1>
        <div style="font-size:15px;line-height:1.5;color:${colors.muted}">${formatLongDate(appointment.date, appointment.locale)} · ${formatTime(appointment.time, appointment.locale)}. Si quieres, reserva otro horario cuando gustes.</div>
      </div>`;
    return {
      subject: `Tu cita ${folio} fue cancelada · ${name}`,
      html: layout(colors, appointment, { preheader: `Cita ${folio} cancelada.`, body, closing }),
      replyTo: replyToOf(appointment),
    };
  }

  if (appointment.status === "completed") {
    const card = loyalty?.card;
    const stamps = card
      ? `${sectionTitle(`🎟️ ${escape(card.title || "Tu tarjeta de lealtad")}`, colors)}
        <div style="background:${colors.inverse};border-radius:14px;padding:18px;text-align:center;color:${colors.inverseText}">
          <div style="font-size:30px;letter-spacing:4px">${"●".repeat(Math.min(card.stamps, card.required))}<span style="opacity:.25">${"●".repeat(Math.max(0, card.required - card.stamps))}</span></div>
          <div style="margin-top:8px;font-size:14px">${card.rewardsAvailable ? `🎁 <strong>¡Tienes ${card.rewardsAvailable} recompensa${card.rewardsAvailable === 1 ? "" : "s"}!</strong> ${escape(card.rewardText)}` : `Llevas <strong>${card.stamps} de ${card.required}</strong>. ${escape(card.rewardText)} al completar tu tarjeta.`}</div>
        </div>`
      : "";
    const body = `
      <div style="text-align:center">
        <div style="font-size:40px;line-height:1">💈</div>
        <h1 style="margin:12px 0 6px;font-size:26px;line-height:1.2;color:${colors.text}">¡Gracias por tu visita, ${first}!</h1>
        <div style="font-size:15px;color:${colors.muted}">Esperamos verte pronto.</div>
      </div>
      ${stamps}`;
    return {
      subject: `💈 Gracias por tu visita · ${name}`,
      html: layout(colors, appointment, { preheader: "Gracias por tu visita.", body, closing }),
      replyTo: replyToOf(appointment),
    };
  }

  return null;
}

/** Al negocio: el cliente canceló. */
export function cancelledByCustomerEmail(appointment) {
  const colors = palette(appointment);
  const body = `
    <div style="text-align:center">
      <div style="font-size:40px;line-height:1">❌</div>
      <h1 style="margin:12px 0 10px;font-size:24px;line-height:1.2;color:${colors.text}">${escape(appointment.customer.name)} canceló su cita</h1>
      ${folioPill(appointment, colors)}
    </div>
    ${sectionTitle("📅 Horario liberado", colors)}
    ${ticket(appointment, colors)}`;
  return {
    subject: `❌ Cita cancelada ${formatFolio(appointment.number)} · ${appointment.customer.name}`,
    html: layout(colors, appointment, { preheader: "Un cliente canceló su cita.", body, closing: "Aviso automático de tu sistema de reservas." }),
  };
}
