// Único módulo que conoce las colecciones de citas.
//
// Para que dos clientes nunca reserven el mismo horario con la misma persona, cada cita aparta sus
// bloques de 5 minutos en `slot_locks` con un _id único ("carlos|2026-12-06|990"). Si dos reservas
// llegan al mismo tiempo, MongoDB rechaza la segunda (clave duplicada) y se le pide elegir otro horario.
const COLLECTIONS = Object.freeze({ APPOINTMENTS: "appointments", COUNTERS: "counters", LOCKS: "slot_locks" });
const COUNTER_ID = "appointments";
const DUPLICATE_KEY = 11000;
// Lo que el admin no necesita ver de una cita.
const ADMIN_PROJECTION = { requestId: 0, brand: 0, notifications: 0 };

export const NOTIFICATION = Object.freeze({ PENDING: "pending", SENT: "sent", FAILED: "failed", ABANDONED: "abandoned", SKIPPED: "skipped" });
const OPEN_STATUSES = [NOTIFICATION.PENDING, NOTIFICATION.FAILED];
// Sin estado (null): el canal se configuró después de crear la cita; también se envía.
const OPEN_OR_MISSING = [...OPEN_STATUSES, null];

export const isDuplicateKeyError = (error) => error?.code === DUPLICATE_KEY || error?.writeErrors?.some?.((item) => item.code === DUPLICATE_KEY);

// Estado de cada canal en `notifications.<canal>`: { status, attempts, lastError, lockedUntil, sentAt }.
const field = (channel, key) => `notifications.${channel}.${key}`;

export const newNotification = () => ({ status: NOTIFICATION.PENDING, attempts: 0, lastError: "", lockedUntil: null });

const lockId = (staffId, date, block) => `${staffId}|${date}|${block}`;

export function createAppointmentsRepository({ db }) {
  const appointments = db.collection(COLLECTIONS.APPOINTMENTS);
  const counters = db.collection(COLLECTIONS.COUNTERS);
  const locks = db.collection(COLLECTIONS.LOCKS);

  return {
    async ensureIndexes() {
      await Promise.all([
        appointments.createIndex({ requestId: 1 }, { unique: true }),
        appointments.createIndex({ publicId: 1 }, { unique: true }),
        appointments.createIndex({ number: -1 }),
        // Agenda del admin: por día y hora.
        appointments.createIndex({ date: 1, startAt: 1 }),
        // «Mis citas» y ficha del cliente.
        appointments.createIndex({ "customer.phone": 1, startAt: -1 }),
        appointments.createIndex({ status: 1, startAt: 1 }),
        appointments.createIndex({ createdAt: -1 }),
        locks.createIndex({ appointmentId: 1 }),
        locks.createIndex({ staffId: 1, date: 1 }),
      ]);
    },

    findByRequestId: (requestId) => appointments.findOne({ requestId }),
    findByPublicId: (publicId) => appointments.findOne({ publicId }, { projection: { notifications: 0, requestId: 0 } }),
    findByNumber: (number) => appointments.findOne({ number }, { projection: { requestId: 0 } }),

    // ── Horarios ocupados ─────────────────────────────────────────────────────────────────────

    /** Bloques de 5 minutos ocupados de una persona en un día. */
    async busyBlocks(staffId, date) {
      const docs = await locks.find({ staffId, date }, { projection: { block: 1 } }).toArray();
      return new Set(docs.map((doc) => doc.block));
    },

    /** Cuántos bloques tiene ocupados cada persona ese día (para repartir las citas «sin preferencia»). */
    async loadByStaff(date, staffIds) {
      const rows = await locks.aggregate([{ $match: { date, staffId: { $in: staffIds } } }, { $group: { _id: "$staffId", count: { $sum: 1 } } }]).toArray();
      return new Map(rows.map((row) => [row._id, row.count]));
    },

    /** Aparta los bloques. Devuelve false (sin dejar nada apartado) si alguno ya estaba ocupado. */
    async lockSlots({ staffId, date, blocks, appointmentId }) {
      const docs = blocks.map((block) => ({ _id: lockId(staffId, date, block), staffId, date, block, appointmentId, createdAt: new Date() }));
      try {
        await locks.insertMany(docs, { ordered: true });
        return true;
      } catch (error) {
        await locks.deleteMany({ appointmentId });
        if (isDuplicateKeyError(error)) return false;
        throw error;
      }
    },

    releaseLocks: (appointmentId) => locks.deleteMany({ appointmentId }),

    // ── Citas ─────────────────────────────────────────────────────────────────────────────────

    /** Folio consecutivo (1, 2, 3…) atómico aunque lleguen dos reservas al mismo tiempo. */
    async nextNumber() {
      const counter = await counters.findOneAndUpdate({ _id: COUNTER_ID }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: "after" });
      return counter.seq;
    },

    async insert(appointment) {
      await appointments.insertOne(appointment);
      return appointment;
    },

    /** Citas de un rango de días (agenda), por hora de inicio. */
    listRange: ({ from, to, staffId }) =>
      appointments
        .find({ date: { $gte: from, $lte: to }, ...(staffId ? { "staff.id": staffId } : {}) }, { projection: ADMIN_PROJECTION })
        .sort({ startAt: 1 })
        .toArray(),

    /** Citas programadas desde un día, de la más cercana a la más lejana, y cuántas hay en total. */
    async listUpcoming({ from, statuses, staffId, limit }) {
      const filter = { status: { $in: statuses }, date: { $gte: from }, ...(staffId ? { "staff.id": staffId } : {}) };
      const [found, total] = await Promise.all([
        appointments.find(filter, { projection: ADMIN_PROJECTION }).sort({ startAt: 1, number: 1 }).limit(limit).toArray(),
        appointments.countDocuments(filter),
      ]);
      return { found, total };
    },

    /** { estado: cantidad } de las citas de un rango. */
    async countByStatus({ from, to }) {
      const rows = await appointments.aggregate([{ $match: { date: { $gte: from, $lte: to } } }, { $group: { _id: "$status", count: { $sum: 1 } } }]).toArray();
      return Object.fromEntries(rows.map((row) => [row._id, row.count]));
    },

    /** Citas por confirmar desde hoy (número del botón «Agenda»). */
    countPending: (fromDate) => appointments.countDocuments({ status: "pending", date: { $gte: fromDate } }),

    /**
     * Cambia el estado solo si la cita sigue en uno de `from` (atómico: dos clics o dos pestañas no lo
     * cambian dos veces). Devuelve la cita actualizada o null.
     */
    changeStatus: (number, { from, to, set = {}, now = new Date(), by = "admin" }) =>
      appointments.findOneAndUpdate(
        { number, status: { $in: from } },
        { $set: { status: to, statusChangedAt: now, ...set }, $push: { statusHistory: { status: to, at: now, by } } },
        { returnDocument: "after", projection: { requestId: 0 } },
      ),

    /** Anota que la cita ya dio su sello (con QR). False si ya lo había dado o si ya está cerrada. */
    markStamped: async (number) =>
      (await appointments.updateOne({ number, stampedAt: null, status: { $in: ["pending", "confirmed"] } }, { $set: { stampedAt: new Date() } })).modifiedCount === 1,

    update: (number, set) => appointments.findOneAndUpdate({ number }, { $set: set }, { returnDocument: "after", projection: { requestId: 0 } }),

    /** Citas de un cliente: deben coincidir correo Y teléfono (`phones`: formatos aceptados). */
    findByPhones: (phones, limit) =>
      appointments
        .find({ "customer.phone": { $in: phones } }, { projection: { notifications: 0, requestId: 0, internalNotes: 0 } })
        .sort({ startAt: -1 })
        .limit(limit)
        .toArray(),

    /** Historial de un cliente para el admin. */
    findByPhone: (phone, limit) => appointments.find({ "customer.phone": phone }, { projection: ADMIN_PROJECTION }).sort({ startAt: -1 }).limit(limit).toArray(),

    // ── Avisos (patrón outbox, igual que los pedidos de PedidoListo) ──────────────────────────

    /**
     * Aparta un canal de la cita para avisarlo (evita que el envío inmediato y el reintento lo manden dos veces).
     * Devuelve la cita, o null si ya se envió, si otro proceso lo está enviando o si aún no toca reintentar.
     */
    claimForNotification(id, channel, { now = new Date(), lockMs }) {
      return appointments.findOneAndUpdate(
        {
          _id: id,
          [field(channel, "status")]: { $in: OPEN_OR_MISSING },
          $or: [{ [field(channel, "lockedUntil")]: null }, { [field(channel, "lockedUntil")]: { $lt: now } }],
        },
        { $set: { [field(channel, "lockedUntil")]: new Date(now.getTime() + lockMs) }, $inc: { [field(channel, "attempts")]: 1 } },
        { returnDocument: "after" },
      );
    },

    markSkipped: (id, channel) => appointments.updateOne({ _id: id }, { $set: { [field(channel, "status")]: NOTIFICATION.SKIPPED, [field(channel, "lockedUntil")]: null } }),

    markSent: (id, channel) =>
      appointments.updateOne(
        { _id: id },
        { $set: { [field(channel, "status")]: NOTIFICATION.SENT, [field(channel, "sentAt")]: new Date(), [field(channel, "lastError")]: "", [field(channel, "lockedUntil")]: null } },
      ),

    /** `retryAt`: no se vuelve a intentar antes de esa fecha (espera progresiva). */
    markFailed: (id, channel, message, { giveUp, retryAt }) =>
      appointments.updateOne(
        { _id: id },
        {
          $set: {
            [field(channel, "status")]: giveUp ? NOTIFICATION.ABANDONED : NOTIFICATION.FAILED,
            [field(channel, "lastError")]: String(message).slice(0, 300),
            [field(channel, "lockedUntil")]: giveUp ? null : retryAt,
          },
        },
      ),

    /** Avisos pendientes de citas recientes: [{ id, channel }], de la más vieja a la más nueva. */
    async findPending({ channels, since, maxAttempts, limit }) {
      if (!channels.length) return [];
      const isOpen = (channel) => ({ [field(channel, "status")]: { $in: OPEN_OR_MISSING }, [field(channel, "attempts")]: { $not: { $gte: maxAttempts } } });
      const docs = await appointments
        .find({ createdAt: { $gte: since }, $or: channels.map(isOpen) }, { projection: { notifications: 1 } })
        .sort({ createdAt: 1 })
        .limit(limit)
        .toArray();
      return docs.flatMap((doc) =>
        channels
          .filter((channel) => {
            const state = doc.notifications?.[channel];
            return (!state || OPEN_STATUSES.includes(state.status)) && (state?.attempts ?? 0) < maxAttempts;
          })
          .map((channel) => ({ id: doc._id, channel })),
      );
    },
  };
}
