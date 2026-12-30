import { createSiteRepository } from "../site/site.repository.js";
import { createCustomersRepository } from "../customers/customers.repository.js";
import { createCustomersService } from "../customers/customers.service.js";
import { createMessengers, createNotifiers } from "./notifiers.js";
import { createAppointmentsRepository } from "./appointments.repository.js";
import {
  adminCreateSchema,
  adminListSchema,
  adminUpcomingSchema,
  availabilitySchema,
  cancelSchema,
  changeStatusSchema,
  createAppointmentSchema,
  customerIdentitySchema,
  internalNotesSchema,
  numberParamsSchema,
  publicIdParamsSchema,
} from "./appointments.schemas.js";
import { createAppointmentsService } from "./appointments.service.js";

const RETRY_EVERY_MS = 60_000;
// Consultas de «Mis citas» por IP: de sobra para abrir la ventana varias veces, poco para adivinar datos.
const MINE_RATE_LIMIT = { max: 30, timeWindow: "10 minutes" };
const CANCEL_RATE_LIMIT = { max: 10, timeWindow: "10 minutes" };
// Disponibilidad: el cliente cambia de día varias veces; esto evita que un bot la consulte sin parar.
const AVAILABILITY_RATE_LIMIT = { max: 120, timeWindow: "1 minute" };

/**
 * POST /appointments es público (lo usa el asistente de reserva). Avisa por Telegram y/o correo según el .env.
 * `notifiers`, `messengers` y `now` se pueden inyectar en pruebas.
 */
export default async function appointmentsRoutes(app, { telegram, email, emailError, notifiers: injected, messengers: injectedMessengers, now, maxPerWindow, window }) {
  const repository = createAppointmentsRepository(app.mongo);
  const customers = createCustomersService({ repository: createCustomersRepository(app.mongo), log: app.log });
  await Promise.all([repository.ensureIndexes(), customers.ensureIndexes()]);

  if (emailError) app.log.warn(`Correo desactivado: ${emailError}`);
  const notifiers = injected ?? createNotifiers({ telegram, email });
  if (!notifiers.length) app.log.warn("Ni Telegram ni correo configurados: las citas se guardan, pero nadie recibe el aviso.");
  else app.log.info(`Avisos de citas: ${notifiers.map((notifier) => notifier.channel).join(", ")}${email ? ` (correo por ${email.provider === "gmail" ? "Gmail" : "Resend"})` : ""}`);
  if (email && !email.notifyTo.length) app.log.warn("EMAIL_BOOKINGS_TO vacío: el negocio no recibirá las citas por correo (solo la confirmación al cliente).");

  const messengers = injectedMessengers ?? createMessengers({ telegram, email });
  const service = createAppointmentsService({
    repository,
    siteRepository: createSiteRepository(app.mongo),
    customers,
    notifiers,
    messengers,
    log: app.log,
    ...(now ? { now } : {}),
  });

  app.get("/availability", { schema: { querystring: availabilitySchema }, config: { rateLimit: AVAILABILITY_RATE_LIMIT } }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    return service.availability(request.query);
  });

  app.post(
    "/appointments",
    { schema: { body: createAppointmentSchema }, config: { rateLimit: { max: maxPerWindow, timeWindow: window } } },
    async (request, reply) => reply.status(201).send(await service.create(request.body)),
  );

  // «Mis citas». Pide teléfono Y nombre (o correo): con solo el teléfono, cualquiera vería las citas de otra persona.
  app.post("/appointments/mine", { schema: { body: customerIdentitySchema }, config: { rateLimit: MINE_RATE_LIMIT } }, async (request) => ({
    appointments: await service.findMine(request.body),
  }));

  app.post(
    "/appointments/:publicId/cancel",
    { schema: { params: publicIdParamsSchema, body: cancelSchema }, config: { rateLimit: CANCEL_RATE_LIMIT } },
    async (request) => service.cancelByCustomer(request.params.publicId, request.body),
  );

  // Panel: agenda, citas manuales, estados y recompensas (con sesión).
  app.register(async (admin) => {
    admin.addHook("onRequest", app.authenticate);
    admin.addHook("onRequest", async (_request, reply) => {
      reply.header("Cache-Control", "no-store");
    });

    admin.get("/admin/appointments", { schema: { querystring: adminListSchema } }, async (request) => service.listForAdmin(request.query));
    admin.get("/admin/appointments/upcoming", { schema: { querystring: adminUpcomingSchema } }, async (request) => service.listUpcoming(request.query));
    admin.get("/admin/availability", { schema: { querystring: availabilitySchema } }, async (request) => service.adminAvailability(request.query));
    admin.post("/admin/appointments", { schema: { body: adminCreateSchema } }, async (request, reply) => reply.status(201).send(await service.createByAdmin(request.body)));
    admin.patch("/admin/appointments/:number/status", { schema: { params: numberParamsSchema, body: changeStatusSchema } }, async (request) =>
      service.changeStatus(request.params.number, request.body.status),
    );
    admin.patch("/admin/appointments/:number/notes", { schema: { params: numberParamsSchema, body: internalNotesSchema } }, async (request) =>
      service.setInternalNotes(request.params.number, request.body.internalNotes),
    );
    admin.post("/admin/appointments/:number/reward", { schema: { params: numberParamsSchema } }, async (request) => service.applyReward(request.params.number));
  });

  // Reintentos: al arrancar (avisos que quedaron pendientes) y cada minuto.
  if (notifiers.length) {
    const retry = () => service.retryPending().catch((error) => app.log.error({ err: error }, "Error al reintentar avisos de citas"));
    let timer;
    app.addHook("onReady", async () => {
      timer = setInterval(retry, RETRY_EVERY_MS);
      timer.unref();
      retry();
    });
    app.addHook("onClose", async () => {
      clearInterval(timer);
      await service.drain();
    });
  }
}
