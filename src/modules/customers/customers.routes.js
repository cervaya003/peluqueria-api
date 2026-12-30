import { DEFAULT_SITE } from "../../shared/defaults.js";
import { TEXT_PATTERNS as P } from "../../shared/textRules.js";
import { createAppointmentsRepository } from "../appointments/appointments.repository.js";
import { customerIdentitySchema } from "../appointments/appointments.schemas.js";
import { toAdminAppointment } from "../appointments/appointments.service.js";
import { createSiteRepository } from "../site/site.repository.js";
import { withDefaults } from "../site/site.service.js";
import { createCustomersRepository } from "./customers.repository.js";
import { createCustomersService } from "./customers.service.js";
import { createStampPassService } from "./stampPass.js";

const object = (properties, required = []) => ({ type: "object", additionalProperties: false, required, properties });

// El id del cliente es su teléfono internacional: "+524421234567".
const idParams = object({ id: { type: "string", pattern: "^\\+(?:52|1)[0-9]{10}$" } }, ["id"]);
const listSchema = object({
  q: { type: "string", maxLength: 80, default: "" },
  filter: { type: "string", enum: ["", "rewards", "inactive"], default: "" },
});
const updateSchema = object({
  notes: { type: "string", maxLength: 1000, pattern: P.ADMIN_TEXT },
  name: { type: "string", maxLength: 80, pattern: P.SAFE_LINE },
  email: { type: "string", maxLength: 120, pattern: P.OPTIONAL_EMAIL },
});
const stampsSchema = object({ count: { type: "integer", minimum: 1, maximum: 10, default: 1 }, note: { type: "string", maxLength: 120, pattern: P.SAFE_LINE, default: "" } });
const redeemSchema = object({ note: { type: "string", maxLength: 120, pattern: P.SAFE_LINE, default: "" } });

const passSchema = object({ appointmentNumber: { type: "integer", minimum: 1 } });
const passParams = object({ passId: { type: "string", pattern: "^[A-Za-z0-9_-]{12}$" } }, ["passId"]);
const claimSchema = object({ token: { type: "string", pattern: "^[A-Za-z0-9_-]{12}\\.[A-Za-z0-9_-]{12}$" } }, ["token"]);

// En el local varios clientes comparten el mismo WiFi (misma IP).
const CLAIM_RATE_LIMIT = { max: 60, timeWindow: "10 minutes" };
const CARD_RATE_LIMIT = { max: 30, timeWindow: "10 minutes" };
const HISTORY_LIMIT = 50;

/** Tarjeta de lealtad (pública con el teléfono), sello con QR y fichas de clientes (panel). */
export default async function customersRoutes(app) {
  const repository = createCustomersRepository(app.mongo);
  const service = createCustomersService({ repository, log: app.log });
  const siteRepository = createSiteRepository(app.mongo);
  const appointments = createAppointmentsRepository(app.mongo);
  const passes = createStampPassService({ repository, appointments, customers: service, log: app.log });
  await passes.ensureIndexes();
  const loyaltyConfig = async () => withDefaults((await siteRepository.findPublished()) ?? DEFAULT_SITE).loyalty;

  app.post("/loyalty/card", { schema: { body: customerIdentitySchema }, config: { rateLimit: CARD_RATE_LIMIT } }, async (request) => {
    const loyalty = await loyaltyConfig();
    return { card: await service.card(request.body, loyalty) };
  });

  app.post("/loyalty/stamp", { schema: { body: claimSchema }, config: { rateLimit: CLAIM_RATE_LIMIT } }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    return passes.claim(request.body.token, await loyaltyConfig());
  });

  app.register(async (admin) => {
    admin.addHook("onRequest", app.authenticate);
    admin.addHook("onRequest", async (_request, reply) => {
      reply.header("Cache-Control", "no-store");
    });

    admin.get("/admin/customers", { schema: { querystring: listSchema } }, async (request) => service.list(request.query));

    admin.get("/admin/customers/:id", { schema: { params: idParams } }, async (request) => {
      const [detail, history] = await Promise.all([service.get(request.params.id), appointments.findByPhone(request.params.id, HISTORY_LIMIT)]);
      return { ...detail, appointments: history.map(toAdminAppointment) };
    });

    admin.patch("/admin/customers/:id", { schema: { params: idParams, body: updateSchema } }, async (request) => service.update(request.params.id, request.body));

    admin.post("/admin/customers/:id/stamps", { schema: { params: idParams, body: stampsSchema } }, async (request) =>
      service.addManualStamps(request.params.id, request.body, await loyaltyConfig()),
    );

    admin.post("/admin/customers/:id/stamps/remove", { schema: { params: idParams } }, async (request) => service.removeStamp(request.params.id, await loyaltyConfig()));

    admin.post("/admin/customers/:id/stamp-pass", { schema: { params: idParams, body: passSchema } }, async (request, reply) =>
      reply.status(201).send(await passes.create(request.params.id, request.body, await loyaltyConfig())),
    );

    admin.get("/admin/stamp-passes/:passId", { schema: { params: passParams } }, async (request) => passes.status(request.params.passId));

    admin.post("/admin/customers/:id/redeem", { schema: { params: idParams, body: redeemSchema } }, async (request) => service.redeem(request.params.id, request.body));
  });
}
