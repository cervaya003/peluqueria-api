// Contratos de las rutas de citas. Fastify valida y quita campos extra. Los precios NO viajan:
// el servidor los recalcula con el catálogo publicado.
import { APPOINTMENT_STATUSES, LIMITS } from "../../shared/catalog.js";
import { TEXT_PATTERNS as P } from "../../shared/textRules.js";

const text = (maxLength, pattern = P.SAFE_LINE) => ({ type: "string", maxLength, pattern, default: "" });
const object = (properties, required = []) => ({ type: "object", additionalProperties: false, required, properties });

const ID = { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" };
const DATE = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" };
const TIME = { type: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" };
// "any" = sin preferencia (el sistema asigna a quien tenga el horario libre).
const STAFF = { type: "string", pattern: "^(any|[A-Za-z0-9_-]{1,64})$" };
const SERVICE_IDS = { type: "array", minItems: 1, maxItems: LIMITS.APPOINTMENT_SERVICES, items: ID };

const customer = object(
  {
    name: { type: "string", minLength: 3, maxLength: 80, pattern: P.PERSON_NAME },
    // +52 (México), +1 (EE. UU. / Canadá) y exactamente 10 dígitos: "+524421234567".
    phone: { type: "string", pattern: "^\\+(?:52|1)[0-9]{10}$" },
    email: { type: "string", maxLength: 120, default: "", pattern: P.OPTIONAL_EMAIL },
  },
  ["name", "phone"],
);

export const createAppointmentSchema = object(
  {
    // Lo genera el navegador una vez por reserva: si se reintenta el envío, no se duplica.
    requestId: { type: "string", pattern: "^[A-Za-z0-9-]{16,64}$" },
    customer,
    serviceIds: SERVICE_IDS,
    staffId: STAFF,
    date: DATE,
    time: TIME,
    notes: text(500, P.SAFE_MULTILINE),
    // Trampa para bots: un campo oculto que una persona nunca llena.
    website: text(200),
  },
  ["requestId", "customer", "serviceIds", "staffId", "date", "time"],
);

// Cita creada desde el panel (cliente que llega sin cita o reserva por teléfono).
export const adminCreateSchema = object(
  {
    requestId: { type: "string", pattern: "^[A-Za-z0-9-]{16,64}$" },
    customer: object(
      {
        name: { type: "string", minLength: 2, maxLength: 80, pattern: P.SAFE_LINE },
        phone: { type: "string", pattern: "^\\+(?:52|1)[0-9]{10}$" },
        email: { type: "string", maxLength: 120, default: "", pattern: P.OPTIONAL_EMAIL },
      },
      ["name", "phone"],
    ),
    serviceIds: SERVICE_IDS,
    staffId: STAFF,
    date: DATE,
    time: TIME,
    notes: text(500, P.SAFE_MULTILINE),
    notifyCustomer: { type: "boolean", default: false },
  },
  ["requestId", "customer", "serviceIds", "staffId", "date", "time"],
);

export const availabilitySchema = object(
  {
    date: DATE,
    // "fade,barba": ids separados por coma.
    services: { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}(,[A-Za-z0-9_-]{1,64}){0,9}$" },
    staff: { ...STAFF, default: "any" },
  },
  ["date", "services"],
);

// «Mis citas» y «Mi tarjeta»: teléfono + nombre o correo. Va en el cuerpo (no en la URL) para que no quede en logs.
export const customerIdentitySchema = object(
  {
    phone: { type: "string", pattern: "^\\+?[0-9 ().-]{8,20}$" },
    name: text(80),
    email: { type: "string", maxLength: 120, default: "", pattern: P.OPTIONAL_EMAIL },
  },
  ["phone"],
);

export const publicIdParamsSchema = object({ publicId: { type: "string", pattern: "^[0-9a-f-]{36}$" } }, ["publicId"]);
export const cancelSchema = object({ phone: { type: "string", pattern: "^\\+?[0-9 ().-]{8,20}$" } }, ["phone"]);

// Admin.
export const adminListSchema = object(
  {
    from: DATE,
    to: DATE,
    staff: { type: "string", pattern: "^[A-Za-z0-9_-]{0,64}$", default: "" },
  },
  ["from", "to"],
);
export const adminUpcomingSchema = object({
  staff: { type: "string", pattern: "^[A-Za-z0-9_-]{0,64}$", default: "" },
  limit: { type: "integer", minimum: 1, maximum: 500, default: 10 },
});
export const numberParamsSchema = object({ number: { type: "integer", minimum: 1 } }, ["number"]);
export const changeStatusSchema = object({ status: { type: "string", enum: Object.keys(APPOINTMENT_STATUSES) } }, ["status"]);
export const internalNotesSchema = object({ internalNotes: { type: "string", maxLength: 1000, pattern: P.ADMIN_TEXT } }, ["internalNotes"]);
