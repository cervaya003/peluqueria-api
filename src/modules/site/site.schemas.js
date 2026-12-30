// Contrato de datos del sitio. Fastify valida y limpia (quita campos extra) cada petición con esto.
import {
  CURRENCIES,
  DESKTOP_COLUMNS,
  FONT_FAMILIES,
  LIMITS,
  LOCALES,
  RADIUS_OPTIONS,
  SECTION_TYPES,
  SERVICE_CARD_STYLES,
  SLOT_MINUTES,
  TEMPLATES,
  THEME_COLORS,
  TIME_ZONES,
} from "../../shared/catalog.js";
import { TEXT_PATTERNS as P } from "../../shared/textRules.js";

// Admin: textos abiertos (sin caracteres de control). Los nombres que el cliente ve en su cita, además, sin < > { } …
const text = (maxLength) => ({ type: "string", maxLength, default: "", pattern: P.ADMIN_TEXT });
const name = (maxLength) => ({ type: "string", minLength: 1, maxLength, pattern: P.SAFE_LINE });
const object = (properties, required = []) => ({ type: "object", additionalProperties: false, required, properties });
const withDefault = (schema) => ({ ...schema, default: {} });

const ID = { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" };
const OPTIONAL_ID = { type: "string", pattern: "^[A-Za-z0-9_-]{0,64}$", default: "" };
const HEX_COLOR = { type: "string", pattern: "^#[0-9a-fA-F]{6}$" };
// http(s) o una ruta relativa sin ":" (bloquea javascript:, data:, etc.).
const URL_PATTERN = "^(https?://[^\\s]+|[\\w./-]+)?$";
const URL = { type: "string", maxLength: 2048, default: "", pattern: URL_PATTERN };
const IMAGE_URL = { type: "string", minLength: 1, maxLength: 2048, pattern: URL_PATTERN };
// "09:30". Vacío permitido donde es opcional.
const TIME = { type: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" };
const OPTIONAL_TIME = { type: "string", pattern: "^(([01]\\d|2[0-3]):[0-5]\\d)?$", default: "" };
const DATE = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" };
const WEEKDAY = { type: "integer", minimum: 0, maximum: 6 };

const textItems = (maxItems) => ({
  type: "array",
  maxItems,
  default: [],
  items: object({ title: text(80), text: text(400) }),
});

const business = object(
  {
    name: name(80),
    logoUrl: URL,
    // Ícono de la pestaña y de la app instalada. Vacío: el logo.
    iconUrl: URL,
    tagline: text(120),
    description: text(600),
    whatsapp: { type: "string", pattern: "^\\d{0,15}$", default: "" },
    phone: { type: "string", pattern: "^[0-9+ ()-]{0,20}$", default: "" },
    email: { type: "string", maxLength: 120, default: "", pattern: P.OPTIONAL_EMAIL },
    instagram: URL,
    facebook: URL,
    tiktok: URL,
    address: text(200),
    // Enlace de Google Maps (opcional). Vacío: se busca la dirección.
    mapsUrl: URL,
    amenities: { type: "array", maxItems: LIMITS.AMENITIES, default: [], items: { type: "string", maxLength: 40, pattern: P.ADMIN_TEXT } },
    currency: { type: "string", enum: CURRENCIES, default: "MXN" },
    locale: { type: "string", enum: LOCALES, default: "es-MX" },
    timeZone: { type: "string", enum: Object.keys(TIME_ZONES), default: "America/Mexico_City" },
  },
  ["name"],
);

const theme = object(
  {
    template: { type: "string", enum: Object.keys(TEMPLATES), default: "atelier" },
    colors: object(
      Object.fromEntries(Object.keys(THEME_COLORS).map((key) => [key, HEX_COLOR])),
      Object.keys(THEME_COLORS),
    ),
    fonts: object(
      {
        heading: { type: "string", enum: FONT_FAMILIES },
        body: { type: "string", enum: FONT_FAMILIES },
      },
      ["heading", "body"],
    ),
    radius: { type: "string", enum: Object.keys(RADIUS_OPTIONS), default: "md" },
    backgroundImageUrl: URL,
  },
  ["colors", "fonts"],
);

// Horario semanal (un registro por día, 0 = domingo) y días cerrados (festivos, vacaciones).
const scheduleDay = object(
  {
    day: WEEKDAY,
    open: { type: "boolean", default: false },
    from: TIME,
    to: TIME,
    breakFrom: OPTIONAL_TIME,
    breakTo: OPTIONAL_TIME,
  },
  ["day", "from", "to"],
);

const schedule = object(
  {
    days: { type: "array", minItems: 7, maxItems: 7, items: scheduleDay },
    closedDates: {
      type: "array",
      maxItems: LIMITS.CLOSED_DATES,
      default: [],
      items: object({ date: DATE, label: text(60) }, ["date"]),
    },
  },
  ["days"],
);

const booking = object({
  enabled: { type: "boolean", default: true },
  slotMinutes: { type: "integer", enum: SLOT_MINUTES, default: 15 },
  minNoticeMinutes: { type: "integer", minimum: 0, maximum: LIMITS.MIN_NOTICE_MAX, default: 60 },
  maxDaysAhead: { type: "integer", minimum: 1, maximum: LIMITS.MAX_DAYS_AHEAD, default: 30 },
  cancelHours: { type: "integer", minimum: 0, maximum: LIMITS.CANCEL_HOURS_MAX, default: 2 },
  requireEmail: { type: "boolean", default: false },
  autoConfirm: { type: "boolean", default: true },
  // false: el cliente no elige barbero; se asigna a quien tenga el horario libre.
  chooseStaff: { type: "boolean", default: false },
  allowAnyStaff: { type: "boolean", default: true },
  policy: text(400),
});

const loyalty = object({
  enabled: { type: "boolean", default: true },
  title: text(60),
  stampsRequired: { type: "integer", minimum: LIMITS.STAMPS_MIN, maximum: LIMITS.STAMPS_MAX, default: 10 },
  rewardText: text(120),
  serviceIds: { type: "array", maxItems: LIMITS.SERVICES, default: [], items: ID },
});

// Un solo esquema con todos los campos posibles de las secciones; cada tipo usa los suyos.
const sectionProps = object({
  navLabel: text(40),
  eyebrow: text(60),
  title: text(160),
  highlight: text(80),
  text: text(600),
  ctaLabel: text(40),
  secondaryLabel: text(40),
  imageUrl: URL,
  secondaryImageUrl: URL,
  badgeTitle: text(60),
  badgeText: text(80),
  showStatus: { type: "boolean" },
  showWhatsapp: { type: "boolean" },
  showCall: { type: "boolean" },
  showDirections: { type: "boolean" },
  showMap: { type: "boolean" },
  onlyFeatured: { type: "boolean" },
  showFilters: { type: "boolean" },
  cardStyle: { type: "string", enum: Object.keys(SERVICE_CARD_STYLES) },
  columns: { type: "integer", enum: DESKTOP_COLUMNS },
  limit: { type: "integer", minimum: 2, maximum: 24 },
  items: textItems(LIMITS.SECTION_ITEMS),
});

const section = object(
  {
    id: { type: "string", pattern: "^[a-z0-9-]{1,40}$" },
    type: { type: "string", enum: Object.keys(SECTION_TYPES) },
    enabled: { type: "boolean", default: true },
    props: sectionProps,
  },
  ["id", "type", "props"],
);

const category = object({ id: ID, name: name(60) }, ["id", "name"]);

const service = object(
  {
    id: ID,
    name: name(100),
    categoryId: ID,
    price: { type: "number", minimum: 0, maximum: 10_000_000 },
    priceFrom: { type: "boolean", default: false },
    durationMin: { type: "integer", minimum: LIMITS.SERVICE_DURATION_MIN, maximum: LIMITS.SERVICE_DURATION_MAX, default: 30 },
    description: text(600),
    imageUrl: URL,
    gallery: { type: "array", maxItems: LIMITS.SERVICE_GALLERY, default: [], items: IMAGE_URL },
    badge: text(30),
    // «¿Qué incluye?»: pasos del servicio.
    includes: textItems(LIMITS.SERVICE_INCLUDES),
    // Estilos de referencia (Low fade, Mid fade…).
    styles: {
      type: "array",
      maxItems: LIMITS.SERVICE_STYLES,
      default: [],
      items: object({ name: text(60), text: text(120), imageUrl: URL, badge: text(30) }),
    },
    // Quién lo realiza. Vacío: todo el equipo que acepta citas.
    staffIds: { type: "array", maxItems: LIMITS.STAFF, default: [], items: ID },
    featured: { type: "boolean", default: false },
    active: { type: "boolean", default: true },
  },
  ["id", "name", "categoryId", "price"],
);

const staffMember = object(
  {
    id: ID,
    name: name(80),
    role: text(60),
    badge: text(30),
    photoUrl: URL,
    bio: text(400),
    instagram: URL,
    days: { type: "array", maxItems: 7, uniqueItems: true, default: [], items: WEEKDAY },
    from: OPTIONAL_TIME,
    to: OPTIONAL_TIME,
    bookable: { type: "boolean", default: true },
    // Aparece en «Conoce al equipo» (informativo; no afecta las citas).
    showInTeam: { type: "boolean", default: true },
    active: { type: "boolean", default: true },
  },
  ["id", "name"],
);

const galleryItem = object(
  {
    id: ID,
    imageUrl: IMAGE_URL,
    // Foto «antes» para el comparador antes/después. Vacío: foto normal.
    beforeUrl: URL,
    title: text(80),
    caption: text(200),
    tag: text(40),
    staffId: OPTIONAL_ID,
    serviceId: OPTIONAL_ID,
    featured: { type: "boolean", default: false },
  },
  ["id", "imageUrl"],
);

export const siteBodySchema = object(
  {
    business,
    theme,
    schedule,
    booking: withDefault(booking),
    loyalty: withDefault(loyalty),
    layout: object({ sections: { type: "array", maxItems: LIMITS.SECTIONS, items: section } }, ["sections"]),
    categories: { type: "array", maxItems: LIMITS.CATEGORIES, items: category },
    services: { type: "array", maxItems: LIMITS.SERVICES, items: service },
    staff: { type: "array", maxItems: LIMITS.STAFF, default: [], items: staffMember },
    gallery: { type: "array", maxItems: LIMITS.GALLERY, default: [], items: galleryItem },
  },
  ["business", "theme", "schedule", "layout", "categories", "services"],
);
