import {
  APPOINTMENT_STATUSES,
  APPOINTMENT_TRANSITIONS,
  CURRENCIES,
  DESKTOP_COLUMNS,
  FONT_OPTIONS,
  LIMITS,
  LOCALES,
  LOYALTY_EVENTS,
  RADIUS_OPTIONS,
  SECTION_TYPES,
  SERVICE_CARD_STYLES,
  SLOT_MINUTES,
  TEMPLATES,
  THEME_COLORS,
  TIME_ZONES,
  WEEKDAYS,
} from "../../shared/catalog.js";
import { GALLERY_DEFAULTS, SECTION_DEFAULT_PROPS, SERVICE_DEFAULTS, STAFF_DEFAULTS } from "../../shared/defaults.js";

const META = Object.freeze({
  templates: TEMPLATES,
  fonts: FONT_OPTIONS,
  themeColors: THEME_COLORS,
  radiusOptions: RADIUS_OPTIONS,
  sectionTypes: SECTION_TYPES,
  sectionDefaults: SECTION_DEFAULT_PROPS,
  serviceDefaults: SERVICE_DEFAULTS,
  staffDefaults: STAFF_DEFAULTS,
  galleryDefaults: GALLERY_DEFAULTS,
  serviceCardStyles: SERVICE_CARD_STYLES,
  desktopColumns: DESKTOP_COLUMNS,
  currencies: CURRENCIES,
  locales: LOCALES,
  timeZones: TIME_ZONES,
  weekdays: WEEKDAYS,
  slotMinutes: SLOT_MINUTES,
  appointmentStatuses: APPOINTMENT_STATUSES,
  appointmentTransitions: APPOINTMENT_TRANSITIONS,
  loyaltyEvents: LOYALTY_EVENTS,
  limits: LIMITS,
});

const CACHE_CONTROL = "public, max-age=3600";

/** Opciones válidas del sistema: el frontend arma sus formularios con esto. */
export default async function metaRoutes(app) {
  app.get("/meta", async (_request, reply) => reply.header("Cache-Control", CACHE_CONTROL).send(META));
}
