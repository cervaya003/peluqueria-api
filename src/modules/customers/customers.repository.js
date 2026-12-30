// Único módulo que conoce las colecciones de clientes y del historial de la tarjeta de lealtad.
// El _id del cliente es su teléfono en formato internacional ("+524421234567"): uno por persona.
const COLLECTIONS = Object.freeze({ CUSTOMERS: "customers", LEDGER: "loyalty_ledger", PASSES: "stamp_passes" });

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function createCustomersRepository({ db }) {
  const customers = db.collection(COLLECTIONS.CUSTOMERS);
  const ledger = db.collection(COLLECTIONS.LEDGER);
  const passes = db.collection(COLLECTIONS.PASSES);

  return {
    async ensureIndexes() {
      await Promise.all([
        customers.createIndex({ lastVisitAt: -1 }),
        customers.createIndex({ lastBookingAt: -1 }),
        customers.createIndex({ email: 1 }),
        customers.createIndex({ rewardsAvailable: -1 }),
        ledger.createIndex({ customerId: 1, at: -1 }),
      ]);
    },

    findById: (id) => customers.findOne({ _id: id }),

    /** Crea al cliente si no existe y actualiza su nombre/correo con los de su última reserva. */
    upsert: ({ phone, name, email }, now = new Date()) =>
      customers.findOneAndUpdate(
        { _id: phone },
        {
          $set: { name, ...(email ? { email } : {}), lastBookingAt: now },
          $setOnInsert: { createdAt: now, visits: 0, stamps: 0, rewardsAvailable: 0, rewardsRedeemed: 0, totalSpent: 0, notes: "", ...(email ? {} : { email: "" }) },
        },
        { upsert: true, returnDocument: "after" },
      ),

    /** Suma una visita (cita completada) y lo gastado. */
    addVisit: (id, { amount, at }) =>
      customers.findOneAndUpdate({ _id: id }, { $inc: { visits: 1, totalSpent: amount }, $set: { lastVisitAt: at } }, { returnDocument: "after" }),

    addStamps: (id, count) => customers.findOneAndUpdate({ _id: id }, { $inc: { stamps: count } }, { returnDocument: "after" }),

    /** Quita un sello. Si justo se había convertido en recompensa (tarjeta en 0), la deshace. Null si no hay nada que quitar. */
    async removeStamp(id, required) {
      const updated = await customers.findOneAndUpdate({ _id: id, stamps: { $gt: 0 } }, { $inc: { stamps: -1 } }, { returnDocument: "after" });
      if (updated) return updated;
      return customers.findOneAndUpdate(
        { _id: id, stamps: { $not: { $gt: 0 } }, rewardsAvailable: { $gt: 0 } },
        { $inc: { rewardsAvailable: -1 }, $set: { stamps: required - 1 } },
        { returnDocument: "after" },
      );
    },

    /**
     * Convierte sellos en recompensas mientras alcance (10 sellos → 1 recompensa y el contador sigue).
     * Atómico: dos sellos simultáneos no generan dos recompensas por los mismos sellos.
     */
    async convertStamps(id, required) {
      let earned = 0;
      for (;;) {
        const updated = await customers.findOneAndUpdate(
          { _id: id, stamps: { $gte: required } },
          { $inc: { stamps: -required, rewardsAvailable: 1 } },
          { returnDocument: "after" },
        );
        if (!updated) break;
        earned++;
      }
      return earned;
    },

    /** Usa una recompensa si hay. Devuelve el cliente actualizado o null. */
    redeem: (id) =>
      customers.findOneAndUpdate({ _id: id, rewardsAvailable: { $gt: 0 } }, { $inc: { rewardsAvailable: -1, rewardsRedeemed: 1 } }, { returnDocument: "after" }),

    update: (id, set) => customers.findOneAndUpdate({ _id: id }, { $set: set }, { returnDocument: "after" }),

    /** Lista del admin: búsqueda por nombre, teléfono o correo. */
    list({ q, filter, limit }) {
      const query = {};
      if (q) {
        const pattern = new RegExp(escapeRegex(q), "i");
        const digits = q.replace(/\D/g, "");
        query.$or = [{ name: pattern }, { email: pattern }, ...(digits.length >= 3 ? [{ _id: new RegExp(escapeRegex(digits)) }] : [])];
      }
      if (filter === "rewards") query.rewardsAvailable = { $gt: 0 };
      if (filter === "inactive") query.lastVisitAt = { $lt: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000) };
      return customers.find(query).sort({ lastBookingAt: -1 }).limit(limit).toArray();
    },

    count: () => customers.estimatedDocumentCount(),

    addLedger: (entry) => ledger.insertOne({ ...entry, at: entry.at ?? new Date() }),

    // ── Pases de «sello con QR» (ver stampPass.js) ────────────────────────────────────────────
    // MongoDB borra solo los pases una hora después de vencer.
    ensurePassIndexes: () => passes.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 3600 }),
    insertPass: (pass) => passes.insertOne(pass),
    findPass: (id) => passes.findOne({ _id: id }),
    usePass: (id, at) => passes.findOneAndUpdate({ _id: id, usedAt: null }, { $set: { usedAt: at } }),
    finishPass: (id, set) => passes.updateOne({ _id: id }, { $set: set }),

    ledgerOf: (customerId, limit) => ledger.find({ customerId }).sort({ at: -1 }).limit(limit).toArray(),
  };
}
