// Catálogo de opciones válidas. Lo usan los esquemas de validación y se publica en GET /meta.

export const FONT_OPTIONS = [
  { family: "Epilogue", fallback: "sans-serif", weights: "400;500;600;700;800" },
  { family: "Space Grotesk", fallback: "sans-serif", weights: "400;500;600;700" },
  { family: "Inter", fallback: "sans-serif", weights: "400;500;600;700" },
  { family: "DM Sans", fallback: "sans-serif", weights: "400;500;600;700" },
  { family: "Poppins", fallback: "sans-serif", weights: "400;500;600;700" },
  { family: "Montserrat", fallback: "sans-serif", weights: "400;500;600;700;800" },
  { family: "Manrope", fallback: "sans-serif", weights: "400;500;600;700;800" },
  { family: "Archivo", fallback: "sans-serif", weights: "400;500;600;700;800" },
  { family: "Oswald", fallback: "sans-serif", weights: "400;500;600;700" },
  { family: "Bebas Neue", fallback: "sans-serif", weights: "400" },
  { family: "Anton", fallback: "sans-serif", weights: "400" },
  { family: "Raleway", fallback: "sans-serif", weights: "400;500;600;700" },
  { family: "Fraunces", fallback: "serif", weights: "400;500;600;700" },
  { family: "Playfair Display", fallback: "serif", weights: "400;500;600;700" },
  { family: "Cormorant Garamond", fallback: "serif", weights: "400;500;600;700" },
  { family: "DM Serif Display", fallback: "serif", weights: "400" },
  { family: "Lora", fallback: "serif", weights: "400;500;600;700" },
  { family: "Rye", fallback: "serif", weights: "400" },
];

export const FONT_FAMILIES = FONT_OPTIONS.map((font) => font.family);

export const THEME_COLORS = {
  background: "Fondo",
  surface: "Superficie (tarjetas, barras)",
  text: "Texto",
  muted: "Texto secundario",
  primary: "Botones",
  primaryText: "Texto de botones",
  accent: "Acento (precios, activos)",
  accentSoft: "Acento suave (chips, etiquetas)",
  inverse: "Sección oscura",
  inverseText: "Texto de sección oscura",
};

export const RADIUS_OPTIONS = {
  none: { label: "Rectas", value: "0px" },
  sm: { label: "Sutiles", value: "0.375rem" },
  md: { label: "Medias", value: "0.75rem" },
  lg: { label: "Redondeadas", value: "1.25rem" },
  xl: { label: "Muy redondeadas", value: "1.75rem" },
};

// Plantillas del sitio público: mismos datos, distinto acomodo (ver peluqueria-app/src/site/templates).
export const TEMPLATES = {
  atelier: "Atelier",
  classic: "Clásica",
  noir: "Noir",
};

export const SECTION_TYPES = {
  hero: "Portada",
  quickContact: "Contacto rápido",
  loyalty: "Tarjeta de lealtad",
  services: "Servicios",
  team: "Equipo",
  gallery: "Galería de trabajos",
  testimonials: "Opiniones",
  steps: "Cómo reservar",
  cta: "Invitación",
  visit: "Visítanos",
};

// Cómo se ven las tarjetas de servicio.
export const SERVICE_CARD_STYLES = { list: "Lista con foto", grid: "Mosaico", compact: "Carta (nombre ···· precio)" };
export const DESKTOP_COLUMNS = [2, 3, 4];
export const CURRENCIES = ["MXN", "USD", "EUR", "COP", "PEN", "CLP", "ARS", "GTQ"];
export const LOCALES = ["es-MX", "es-ES", "es-CO", "es-AR", "es-CL", "es-PE", "en-US"];

// Zonas horarias del negocio: las horas de las citas se calculan en la zona que se elija aquí.
export const TIME_ZONES = {
  "America/Mexico_City": "Centro de México (CDMX, Guadalajara, Monterrey)",
  "America/Cancun": "Quintana Roo (Cancún)",
  "America/Chihuahua": "Chihuahua",
  "America/Mazatlan": "Pacífico (Sinaloa, Nayarit, BCS)",
  "America/Hermosillo": "Sonora",
  "America/Tijuana": "Baja California (Tijuana)",
  "America/Bogota": "Colombia",
  "America/Lima": "Perú",
  "America/Guatemala": "Guatemala / Centroamérica",
  "America/Santiago": "Chile",
  "America/Argentina/Buenos_Aires": "Argentina",
  "America/New_York": "EE. UU. Este",
  "America/Chicago": "EE. UU. Centro",
  "America/Los_Angeles": "EE. UU. Pacífico",
  "Europe/Madrid": "España",
};

export const WEEKDAYS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];

// Cada cuántos minutos se ofrece un horario (10:00, 10:15, 10:30…).
export const SLOT_MINUTES = [10, 15, 20, 30, 45, 60];
// Bloques internos para apartar horarios: todas las duraciones y horarios son múltiplos de 5 minutos.
export const LOCK_MINUTES = 5;

export const LIMITS = Object.freeze({
  SECTIONS: 20,
  CATEGORIES: 30,
  SERVICES: 200,
  FEATURED_SERVICES: 12,
  SERVICE_GALLERY: 4,
  SERVICE_INCLUDES: 8,
  SERVICE_STYLES: 8,
  SERVICE_DURATION_MIN: 5,
  SERVICE_DURATION_MAX: 600,
  STAFF: 30,
  GALLERY: 150,
  AMENITIES: 10,
  SECTION_ITEMS: 12,
  CLOSED_DATES: 100,
  // Servicios en una sola cita (corte + barba + cejas…).
  APPOINTMENT_SERVICES: 6,
  MIN_NOTICE_MAX: 7 * 24 * 60,
  MAX_DAYS_AHEAD: 180,
  CANCEL_HOURS_MAX: 168,
  STAMPS_MIN: 2,
  STAMPS_MAX: 30,
});

// Ciclo de vida de una cita.
export const APPOINTMENT_STATUSES = {
  pending: "Por confirmar",
  confirmed: "Confirmada",
  completed: "Completada",
  cancelled: "Cancelada",
  no_show: "No asistió",
};

// Estados que ocupan el horario del estilista (los demás lo liberan).
export const ACTIVE_STATUSES = ["pending", "confirmed"];

// A qué estados puede pasar una cita desde cada estado.
export const APPOINTMENT_TRANSITIONS = {
  pending: ["confirmed", "completed", "cancelled", "no_show"],
  confirmed: ["completed", "cancelled", "no_show"],
  completed: [],
  cancelled: [],
  no_show: [],
};

// Movimientos de la tarjeta de lealtad.
export const LOYALTY_EVENTS = {
  stamp: "Sello por visita",
  manual: "Sello manual",
  removed: "Sello quitado",
  reward: "Recompensa ganada",
  redeem: "Recompensa canjeada",
};
