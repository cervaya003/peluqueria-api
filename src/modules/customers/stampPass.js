// «Sello con QR»: el negocio muestra un código que cambia cada 10 segundos y el cliente lo escanea con su cámara.
// Cada pase es de UN cliente (su teléfono) y da UN solo sello, así que una foto del código no sirve para juntar más.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { httpError } from "../../lib/httpError.js";
import { toAdminCustomer } from "./customers.service.js";

/** Cada cuánto cambia el código. */
export const CODE_MS = 10_000;
/** Códigos anteriores que aún valen: abrir la cámara y cargar la página toma unos segundos (20 a 30 s en total). */
const GRACE_CODES = 2;
/** Cuánto tiempo se muestra el QR antes de tener que pedir otro. */
export const PASS_MS = 60_000;

const windowAt = (ms) => Math.floor(ms / CODE_MS);
const codeFor = (secret, window) => createHmac("sha256", secret).update(String(window)).digest("base64url").slice(0, 12);

export const currentCode = (secret, ms) => codeFor(secret, windowAt(ms));

/** ¿El código es el actual o uno de los inmediatos anteriores? */
export function isFreshCode(secret, code, ms) {
  const given = Buffer.from(code);
  return Array.from({ length: GRACE_CODES + 1 }, (_, back) => Buffer.from(codeFor(secret, windowAt(ms) - back))).some((valid) => valid.length === given.length && timingSafeEqual(valid, given));
}

export function createStampPassService({ repository, appointments, customers, log, now = () => Date.now() }) {
  /** Lo que ve el panel: el código vigente mientras espera, y el resultado cuando el cliente lo escanea. */
  function toPanel(pass) {
    if (pass.error) return { id: pass._id, status: "failed", error: pass.error };
    if (pass.result) return { id: pass._id, status: "used", ...pass.result };
    const ms = now();
    if (ms >= pass.expiresAt.getTime()) return { id: pass._id, status: "expired" };
    return { id: pass._id, status: "waiting", token: `${pass._id}.${currentCode(pass.secret, ms)}`, refreshInMs: CODE_MS - (ms % CODE_MS), codeMs: CODE_MS };
  }

  return {
    ensureIndexes: () => repository.ensurePassIndexes(),

    async create(customerId, { appointmentNumber = null }, loyalty) {
      if (!loyalty.enabled) throw httpError(409, "La tarjeta de lealtad está apagada. Actívala en Negocio → Lealtad.");
      if (appointmentNumber) {
        const appointment = await appointments.findByNumber(appointmentNumber);
        if (!appointment || appointment.customer.phone !== customerId) throw httpError(404, "No encontramos esa cita");
        if (appointment.stampedAt || appointment.status === "completed") throw httpError(409, "Esta cita ya sumó su sello");
      }
      if (!(await customers.exists(customerId))) throw httpError(404, "No encontramos a ese cliente");
      const pass = { _id: randomBytes(9).toString("base64url"), customerId, appointmentNumber, secret: randomBytes(24).toString("base64url"), usedAt: null, createdAt: new Date(now()), expiresAt: new Date(now() + PASS_MS) };
      await repository.insertPass(pass);
      return toPanel(pass);
    },

    async status(id) {
      const pass = await repository.findPass(id);
      if (!pass) throw httpError(404, "Ese código ya no existe. Genera otro.");
      return toPanel(pass);
    },

    /** El cliente escaneó el QR. */
    async claim(token, loyalty) {
      const [id, code = ""] = token.split(".");
      const pass = await repository.findPass(id);
      if (!pass || !isFreshCode(pass.secret, code, now())) throw httpError(410, "Este código ya venció. Pide que te muestren uno nuevo.");
      // Atómico: si dos teléfonos lo escanean a la vez, solo cuenta el primero.
      if (!(await repository.usePass(id, new Date(now())))) throw httpError(409, "Este código ya se usó: tu sello ya está en la tarjeta.");
      try {
        if (!loyalty.enabled) throw httpError(409, "La tarjeta de lealtad no está disponible por ahora.");
        // También atómico: la cita suma un solo sello, sea con QR o al marcarla «Completada».
        if (pass.appointmentNumber && !(await appointments.markStamped(pass.appointmentNumber))) throw httpError(409, "Esta cita ya sumó su sello");
        const { customer, earned } = await customers.stampByPass(pass.customerId, { appointmentNumber: pass.appointmentNumber }, loyalty);
        await repository.finishPass(id, { result: { customer: toAdminCustomer(customer), earned } });
        // Sin nombre ni teléfono: esta respuesta la ve cualquiera que haya escaneado.
        return { stamps: customer.stamps ?? 0, rewardsAvailable: customer.rewardsAvailable ?? 0, earned };
      } catch (error) {
        await repository.finishPass(id, { error: error.statusCode ? error.message : "No se pudo agregar el sello. Inténtalo de nuevo." }).catch((reason) => log.warn({ err: reason }, "No se pudo cerrar el pase"));
        throw error;
      }
    },
  };
}
