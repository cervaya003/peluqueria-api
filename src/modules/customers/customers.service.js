// Clientes y tarjeta de lealtad.
// Regla de oro: un sello solo se suma cuando el negocio marca la cita como «completada» (o lo agrega a mano
// desde el panel). El cliente nunca puede darse sellos a sí mismo.
import { httpError } from "../../lib/httpError.js";
import { LOYALTY_EVENTS } from "../../shared/catalog.js";
import { isSameCustomer, localPhone, normalizeCustomer } from "../appointments/appointments.rules.js";

const LEDGER_LIMIT = 30;
const ADMIN_LIST_LIMIT = 60;
const MIN_PHONE_DIGITS = 10;

/** ¿La cita suma sello? Con lista vacía cuentan todos los servicios. */
export const countsForLoyalty = (loyalty, services) =>
  Boolean(loyalty?.enabled) && (!loyalty.serviceIds?.length || services.some((service) => loyalty.serviceIds.includes(service.id)));

const toLedgerEntry = ({ type, count, appointmentNumber, note, at }) => ({
  type,
  label: LOYALTY_EVENTS[type] ?? type,
  count: count ?? 1,
  appointmentNumber: appointmentNumber ?? null,
  note: note ?? "",
  at,
});

/** Tarjeta como la ve su dueño en «Mi perfil». */
const toCard = (customer, loyalty, ledger) => ({
  name: customer.name,
  stamps: customer.stamps ?? 0,
  required: loyalty.stampsRequired,
  rewardsAvailable: customer.rewardsAvailable ?? 0,
  rewardsRedeemed: customer.rewardsRedeemed ?? 0,
  visits: customer.visits ?? 0,
  title: loyalty.title,
  rewardText: loyalty.rewardText,
  enabled: Boolean(loyalty.enabled),
  history: ledger.map(toLedgerEntry),
});

/** Cliente para el panel. */
export const toAdminCustomer = (customer) => ({
  id: customer._id,
  phone: customer._id,
  name: customer.name ?? "",
  email: customer.email ?? "",
  visits: customer.visits ?? 0,
  stamps: customer.stamps ?? 0,
  rewardsAvailable: customer.rewardsAvailable ?? 0,
  rewardsRedeemed: customer.rewardsRedeemed ?? 0,
  totalSpent: customer.totalSpent ?? 0,
  notes: customer.notes ?? "",
  createdAt: customer.createdAt ?? null,
  lastVisitAt: customer.lastVisitAt ?? null,
  lastBookingAt: customer.lastBookingAt ?? null,
});

export function createCustomersService({ repository, log }) {
  /** Suma sellos y los convierte en recompensas. Devuelve { customer, earned }. */
  async function stamp(customerId, { count, loyalty, type, appointmentNumber = null, note = "", by = "admin" }) {
    const updated = await repository.addStamps(customerId, count);
    if (!updated) throw httpError(404, "No encontramos a ese cliente");
    const [earned] = await Promise.all([
      repository.convertStamps(customerId, loyalty.stampsRequired),
      repository.addLedger({ customerId, type, count, appointmentNumber, note, by }),
    ]);
    if (!earned) return { customer: updated, earned };
    await repository.addLedger({ customerId, type: "reward", count: earned, appointmentNumber, by: "sistema" });
    return { customer: await repository.findById(customerId), earned };
  }

  return {
    ensureIndexes: () => repository.ensureIndexes(),

    /**
     * Al reservar: crea o actualiza la ficha del cliente. Nunca impide la reserva si falla.
     * Si alguien más reserva con el mismo teléfono (p. ej. para su hijo), la ficha conserva a su dueño.
     */
    async touch(customer) {
      try {
        const saved = await repository.findById(customer.phone);
        if (saved?.name && !isSameCustomer(saved, customer)) await repository.update(customer.phone, { lastBookingAt: new Date() });
        else await repository.upsert(customer);
      } catch (error) {
        log.warn({ reason: error.message }, "No se pudo actualizar la ficha del cliente");
      }
    },

    /**
     * Cita completada: suma la visita, lo gastado y (si aplica) el sello. Devuelve { stamped, earned, customer }.
     * Solo se llama una vez por cita: el cambio de estado a «completada» es atómico.
     */
    async recordVisit(appointment, loyalty) {
      const id = appointment.customer.phone;
      const amount = appointment.reward?.appliedAt ? Math.max(0, appointment.total - (appointment.reward.amount ?? 0)) : appointment.total;
      const visit = { amount, at: appointment.startAt ?? new Date() };
      let customer = await repository.addVisit(id, visit);
      if (!customer) {
        await repository.upsert(appointment.customer);
        customer = await repository.addVisit(id, visit);
      }
      // Si ya recibió el sello de esta cita con el QR, no se suma otra vez.
      if (appointment.stampedAt || !countsForLoyalty(loyalty, appointment.services)) return { stamped: false, earned: 0, customer };
      const result = await stamp(id, { count: 1, loyalty, type: "stamp", appointmentNumber: appointment.number, by: "sistema" });
      customer = result.customer;
      return { stamped: true, earned: result.earned, customer };
    },

    /** Sellos agregados a mano desde el panel (cliente sin cita, promoción…). */
    async addManualStamps(customerId, { count, note }, loyalty) {
      if (!loyalty.enabled) throw httpError(409, "La tarjeta de lealtad está apagada. Actívala en Negocio → Lealtad.");
      const { customer, earned } = await stamp(customerId, { count, loyalty, type: "manual", note });
      return { customer: toAdminCustomer(customer), earned };
    },

    /** Quita un sello (se agregó por error). */
    async removeStamp(customerId, loyalty) {
      const updated = await repository.removeStamp(customerId, loyalty.stampsRequired);
      if (!updated) throw httpError(409, "Este cliente no tiene sellos que quitar");
      await repository.addLedger({ customerId, type: "removed", count: 1, by: "admin" });
      return { customer: toAdminCustomer(updated) };
    },

    /** Sello dado al escanear el QR del negocio. Devuelve { customer, earned }. */
    stampByPass: (customerId, { appointmentNumber }, loyalty) => stamp(customerId, { count: 1, loyalty, type: "stamp", appointmentNumber, note: "Con QR", by: "qr" }),

    exists: async (customerId) => Boolean(await repository.findById(customerId)),

    /** Canjea una recompensa (corte gratis…). */
    async redeem(customerId, { appointmentNumber = null, note = "" } = {}) {
      const updated = await repository.redeem(customerId);
      if (!updated) throw httpError(409, "Este cliente no tiene recompensas disponibles");
      await repository.addLedger({ customerId, type: "redeem", count: 1, appointmentNumber, note, by: "admin" });
      return toAdminCustomer(updated);
    },

    /**
     * «Mi tarjeta»: es del TELÉFONO, aunque la persona cambie su nombre o sus apellidos.
     * El nombre y el historial solo se devuelven si además coincide el nombre o el correo.
     */
    async card(identity, loyalty) {
      const customer = normalizeCustomer(identity);
      if (customer.phone.replace(/\D/g, "").length < MIN_PHONE_DIGITS) return null;
      const candidates = [...new Set([customer.phone, `+52${localPhone(customer.phone)}`])];
      for (const id of candidates) {
        const found = await repository.findById(id);
        if (!found) continue;
        if (!isSameCustomer(found, customer)) return toCard({ ...found, name: "" }, loyalty, []);
        return toCard(found, loyalty, await repository.ledgerOf(found._id, LEDGER_LIMIT));
      }
      return null;
    },

    async list({ q = "", filter = "" }) {
      const [docs, total] = await Promise.all([repository.list({ q: q.trim(), filter, limit: ADMIN_LIST_LIMIT }), repository.count()]);
      return { customers: docs.map(toAdminCustomer), total };
    },

    async get(customerId) {
      const [customer, ledger] = await Promise.all([repository.findById(customerId), repository.ledgerOf(customerId, LEDGER_LIMIT)]);
      if (!customer) throw httpError(404, "No encontramos a ese cliente");
      return { customer: toAdminCustomer(customer), ledger: ledger.map(toLedgerEntry) };
    },

    async update(customerId, { notes, name, email }) {
      const set = {};
      if (notes !== undefined) set.notes = notes.trim();
      if (name !== undefined && name.trim()) set.name = name.trim();
      if (email !== undefined) set.email = email.trim().toLowerCase();
      const updated = await repository.update(customerId, set);
      if (!updated) throw httpError(404, "No encontramos a ese cliente");
      return toAdminCustomer(updated);
    },
  };
}
