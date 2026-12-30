// Reservar una cita: 1) validar servicios, persona y horario contra lo publicado, 2) APARTAR el horario
// (slot_locks, a prueba de dos reservas simultáneas), 3) GUARDAR, 4) avisar al negocio y al cliente
// (primer intento con tope de tiempo), 5) responder. Si un aviso falla se reintenta solo (`retryPending`).
import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { httpError } from "../../lib/httpError.js";
import { addMinutes, zonedParts, zonedToUtc } from "../../lib/time.js";
import { ACTIVE_STATUSES, APPOINTMENT_STATUSES, APPOINTMENT_TRANSITIONS } from "../../shared/catalog.js";
import { DEFAULT_SITE } from "../../shared/defaults.js";
import { withDefaults } from "../site/site.service.js";
import { formatFolio } from "./appointments.message.js";
import { NOTIFICATION, isDuplicateKeyError, newNotification } from "./appointments.repository.js";
import {
  PHONE_PATTERN,
  assertBookableDate,
  blocksOf,
  bookingPool,
  candidateStaff,
  cleanText,
  closedReason,
  earliestStart,
  fromMinutes,
  freeStarts,
  isSameCustomer,
  localPhone,
  normalizeCustomer,
  normalizePhone,
  parseTime,
  resolveServices,
  serviceSnapshot,
  totalDuration,
  totalPrice,
  workingWindow,
} from "./appointments.rules.js";

const MY_APPOINTMENTS_LIMIT = 30;
const MIN_PHONE_DIGITS = 10;
const HOUR_MS = 60 * 60 * 1000;
const MAX_RANGE_DAYS = 62;

export const NOTIFY_POLICY = Object.freeze({
  LOCK_MS: 30_000,
  // Tope de espera de los avisos antes de responder al cliente (Telegram tarda <1 s, Gmail 1-3 s).
  WAIT_BEFORE_REPLY_MS: 8_000,
  // 1, 2, 4, 8, 16 y luego cada 30 min: cubre una caída de Telegram o del correo de varias horas.
  MAX_ATTEMPTS: 12,
  FIRST_RETRY_MS: 60_000,
  MAX_RETRY_MS: 30 * 60_000,
  // Al configurar un canal tarde, solo se envían las citas recientes (no todo el historial).
  RETRY_WINDOW_MS: 24 * 60 * 60 * 1000,
  BATCH: 20,
});

const CHANNEL_LABELS = { telegram: "Telegram", businessEmail: "correo al negocio", customerEmail: "confirmación al cliente" };
const BRAND_COLORS = ["primary", "primaryText", "accent", "background", "surface", "text", "muted", "inverse", "inverseText"];

function brandSnapshot(business, theme) {
  return {
    name: business.name,
    tagline: business.tagline ?? "",
    logoUrl: business.logoUrl ?? "",
    email: business.email ?? "",
    whatsapp: business.whatsapp ?? "",
    address: business.address ?? "",
    mapsUrl: business.mapsUrl ?? "",
    instagram: business.instagram ?? "",
    colors: Object.fromEntries(BRAND_COLORS.map((key) => [key, theme?.colors?.[key] ?? ""])),
  };
}

/** Lo que ve el cliente al terminar: nunca datos internos. */
const toReceipt = (appointment) => ({
  number: appointment.number,
  folio: formatFolio(appointment.number),
  publicId: appointment.publicId,
  status: appointment.status,
  date: appointment.date,
  time: appointment.time,
  endTime: appointment.endTime,
  startAt: appointment.startAt,
  endAt: appointment.endAt,
  durationMin: appointment.durationMin,
  staff: { id: appointment.staff.id, name: appointment.staff.name, assigned: Boolean(appointment.staff.assigned) },
  services: appointment.services.map(({ id, name, price, priceFrom, durationMin }) => ({ id, name, price, priceFrom, durationMin })),
  total: appointment.total,
  approximate: appointment.approximate,
  createdAt: appointment.createdAt,
});

/** Una cita como la ve su propio cliente en «Mi perfil». */
const toCustomerAppointment = (appointment, cancelHours, now = new Date()) => ({
  ...toReceipt(appointment),
  notes: appointment.notes ?? "",
  canCancel: ACTIVE_STATUSES.includes(appointment.status) && new Date(appointment.startAt).getTime() - now.getTime() >= cancelHours * HOUR_MS,
  reward: appointment.reward?.appliedAt ? { text: appointment.reward.text } : null,
});

/** Una cita para el panel. */
export const toAdminAppointment = (appointment) => ({
  ...toReceipt(appointment),
  statusLabel: APPOINTMENT_STATUSES[appointment.status] ?? appointment.status,
  nextStatuses: APPOINTMENT_TRANSITIONS[appointment.status] ?? [],
  customer: appointment.customer,
  notes: appointment.notes ?? "",
  internalNotes: appointment.internalNotes ?? "",
  source: appointment.source ?? "web",
  reward: appointment.reward ?? null,
  stampedAt: appointment.stampedAt ?? null,
  statusChangedAt: appointment.statusChangedAt ?? null,
  currency: appointment.currency,
  locale: appointment.locale,
});

/**
 * `notifiers`: canales configurados (ver notifiers.js). `customers`: servicio de clientes y lealtad.
 * `now`: reloj inyectable (pruebas).
 */
export function createAppointmentsService({ repository, siteRepository, customers, notifiers = [], messengers = null, log, now = () => new Date() }) {
  const inFlight = new Set();
  const byChannel = new Map(notifiers.map((notifier) => [notifier.channel, notifier]));

  async function loadSite() {
    return withDefaults((await siteRepository.findPublished()) ?? DEFAULT_SITE);
  }

  async function notify(appointmentId, channel) {
    const notifier = byChannel.get(channel);
    if (!notifier) return;
    const appointment = await repository.claimForNotification(appointmentId, channel, { lockMs: NOTIFY_POLICY.LOCK_MS });
    if (!appointment) return;
    if (!notifier.appliesTo(appointment)) return repository.markSkipped(appointment._id, channel);

    const folio = formatFolio(appointment.number);
    const label = CHANNEL_LABELS[channel] ?? channel;
    const { attempts } = appointment.notifications[channel];
    try {
      await notifier.send(appointment);
      await repository.markSent(appointment._id, channel);
      log.info({ folio }, `Cita avisada: ${label}`);
    } catch (error) {
      const giveUp = Boolean(error.permanent) || attempts >= NOTIFY_POLICY.MAX_ATTEMPTS;
      log.warn({ folio, attempt: attempts, reason: error.message }, `No se pudo enviar: ${label}`);
      const delay = Math.min(NOTIFY_POLICY.FIRST_RETRY_MS * 2 ** (attempts - 1), NOTIFY_POLICY.MAX_RETRY_MS);
      await repository.markFailed(appointment._id, channel, error.message, { giveUp, retryAt: new Date(Date.now() + delay) });
    }
  }

  /**
   * Manda los avisos (en paralelo) y espera a que terminen antes de responder, con un tope de tiempo.
   * En hostings que congelan el CPU al responder (Cloud Run, Render…) un envío «en segundo plano» llegaba tarde.
   */
  async function notifyBeforeReply(appointmentId) {
    const tasks = notifiers.map(({ channel }) => {
      const task = notify(appointmentId, channel)
        .catch((error) => log.error({ err: error }, "Error al avisar la cita"))
        .finally(() => inFlight.delete(task));
      inFlight.add(task);
      return task;
    });
    let timer;
    const limit = new Promise((resolve) => {
      timer = setTimeout(resolve, NOTIFY_POLICY.WAIT_BEFORE_REPLY_MS);
    });
    await Promise.race([Promise.allSettled(tasks), limit]);
    clearTimeout(timer);
  }

  const bestEffort = (promise, folio, message) => promise?.catch((error) => log.warn({ folio, reason: error.message }, message));

  /** Si el negocio no deja elegir barbero, en el sitio siempre es «sin preferencia» (el admin sí elige). */
  const effectiveStaff = (booking, staffId, isAdmin) => (isAdmin || booking.chooseStaff ? staffId : "any");

  /** Horarios libres de un día para unos servicios. `ignoreNotice`: el admin puede registrar citas de ya. */
  async function computeSlots(site, { date, services, staffId: requested, ignoreNotice = false }) {
    const { schedule, booking, business } = site;
    const staffId = effectiveStaff(booking, requested, ignoreNotice);
    const timeZone = business.timeZone;
    const durationMin = totalDuration(services);
    const candidates = candidateStaff(bookingPool(site), services, staffId, { allowAny: booking.allowAnyStaff || !booking.chooseStaff || ignoreNotice });
    const earliest = ignoreNotice ? null : earliestStart(booking.minNoticeMinutes, now());

    const perStaff = await Promise.all(
      candidates.map(async (member) => {
        const window = workingWindow(schedule, member, date);
        if (!window) return { member, starts: [] };
        const busy = await repository.busyBlocks(member.id, date);
        return { member, starts: freeStarts({ window, durationMin, slotMinutes: booking.slotMinutes, busy, date, timeZone, earliest }) };
      }),
    );

    const byStart = new Map();
    for (const { member, starts } of perStaff) {
      for (const start of starts) byStart.set(start, [...(byStart.get(start) ?? []), member.id]);
    }
    const slots = [...byStart.entries()].sort(([a], [b]) => a - b).map(([start, staffIds]) => ({ time: fromMinutes(start), staffIds }));
    return { durationMin, candidates, perStaff, slots };
  }

  /** Crea la cita (web o admin). */
  async function book(input, { source }) {
    const existing = await repository.findByRequestId(input.requestId);
    if (existing) return existing;

    const isAdmin = source === "admin";
    const customer = normalizeCustomer(input.customer);
    if (!PHONE_PATTERN.test(customer.phone)) throw httpError(400, "Revisa el teléfono: 10 dígitos de México, EE. UU. o Canadá");
    if (customer.name.length < (isAdmin ? 2 : 3)) throw httpError(400, "Escribe tu nombre completo");

    const site = await loadSite();
    const { business, booking, theme } = site;
    if (!isAdmin && !booking.enabled) throw httpError(409, "Por ahora no estamos tomando reservas en línea. Escríbenos por WhatsApp.");
    if (!isAdmin && booking.requireEmail && !customer.email) throw httpError(400, "Escribe tu correo: ahí te mandamos la confirmación");

    const timeZone = business.timeZone;
    assertBookableDate(input.date, { timeZone, maxDaysAhead: booking.maxDaysAhead, now: now(), allowPast: isAdmin });
    const services = resolveServices(site.services, input.serviceIds);
    const startMinutes = parseTime(input.time);

    const { durationMin, perStaff } = await computeSlots(site, { date: input.date, services, staffId: input.staffId, ignoreNotice: isAdmin });
    const staffChoice = effectiveStaff(booking, input.staffId, isAdmin);
    const able = perStaff.filter(({ starts }) => starts.includes(startMinutes)).map(({ member }) => member);
    if (!able.length) {
      const reason = closedReason(site.schedule, input.date);
      throw httpError(409, reason || "Ese horario ya no está disponible. Elige otro, por favor.");
    }

    // «Sin preferencia»: primero a quien tenga menos citas ese día (reparte el trabajo).
    if (staffChoice === "any" && able.length > 1) {
      const load = await repository.loadByStaff(input.date, able.map((member) => member.id));
      able.sort((a, b) => (load.get(a.id) ?? 0) - (load.get(b.id) ?? 0));
    }

    const _id = new ObjectId();
    let member = null;
    for (const candidate of able) {
      if (await repository.lockSlots({ staffId: candidate.id, date: input.date, blocks: blocksOf(startMinutes, durationMin), appointmentId: _id })) {
        member = candidate;
        break;
      }
    }
    if (!member) throw httpError(409, "Alguien acaba de reservar ese horario. Elige otro, por favor.");

    const createdAt = now();
    const startAt = zonedToUtc(input.date, startMinutes, timeZone);
    const snapshots = services.map(serviceSnapshot);
    const status = isAdmin || booking.autoConfirm ? "confirmed" : "pending";
    const draft = {
      _id,
      requestId: input.requestId,
      publicId: randomUUID(),
      number: await repository.nextNumber(),
      status,
      source,
      customer,
      staff: { id: member.id, name: member.name, role: member.role ?? "", assigned: staffChoice === "any" },
      services: snapshots,
      date: input.date,
      time: fromMinutes(startMinutes),
      endTime: fromMinutes(startMinutes + durationMin),
      startAt,
      endAt: addMinutes(startAt, durationMin),
      durationMin,
      total: totalPrice(snapshots),
      approximate: snapshots.some((service) => service.priceFrom),
      notes: cleanText(input.notes ?? ""),
      internalNotes: "",
      businessName: business.name,
      // Imagen del negocio al momento de reservar: los correos se ven igual aunque luego cambie el tema.
      brand: brandSnapshot(business, theme),
      policy: booking.policy ?? "",
      currency: business.currency,
      locale: business.locale,
      timeZone,
      reward: null,
      createdAt,
      statusHistory: [{ status, at: createdAt, by: source }],
      notifications: {},
    };
    const skipCustomerEmail = isAdmin && !input.notifyCustomer;
    for (const notifier of notifiers) {
      const applies = notifier.appliesTo(draft) && !(skipCustomerEmail && notifier.channel === "customerEmail");
      draft.notifications[notifier.channel] = applies ? newNotification() : { status: NOTIFICATION.SKIPPED };
    }

    let appointment;
    try {
      appointment = await repository.insert(draft);
    } catch (error) {
      await repository.releaseLocks(_id);
      // Doble clic o reintento simultáneo con el mismo requestId: se devuelve la primera.
      if (isDuplicateKeyError(error)) return repository.findByRequestId(input.requestId);
      throw error;
    }

    await customers.touch(customer);
    await notifyBeforeReply(appointment._id);
    return appointment;
  }

  /** Datos de lealtad del cliente para el correo de «gracias por tu visita». */
  function loyaltyCard(customer, loyalty) {
    if (!loyalty.enabled || !customer) return null;
    return { card: { title: loyalty.title, stamps: customer.stamps ?? 0, required: loyalty.stampsRequired, rewardsAvailable: customer.rewardsAvailable ?? 0, rewardText: loyalty.rewardText } };
  }

  return {
    async create(input) {
      if (input.website) throw httpError(400, "No se pudo procesar la reserva");
      return toReceipt(await book(input, { source: "web" }));
    },

    /** Horarios libres de un día: { date, durationMin, closed, reason, slots: [{ time, staffIds }] }. */
    async availability({ date, services: serviceList, staff }) {
      const site = await loadSite();
      const { booking, business } = site;
      if (!booking.enabled) return { date, durationMin: 0, closed: true, reason: "Por ahora no estamos tomando reservas en línea", slots: [] };
      assertBookableDate(date, { timeZone: business.timeZone, maxDaysAhead: booking.maxDaysAhead, now: now() });
      const services = resolveServices(site.services, serviceList.split(","));
      const reason = closedReason(site.schedule, date);
      if (reason) return { date, durationMin: totalDuration(services), closed: true, reason, slots: [] };
      const { durationMin, slots } = await computeSlots(site, { date, services, staffId: staff });
      return { date, durationMin, closed: false, reason: slots.length ? "" : "Ya no quedan horarios libres ese día", slots };
    },

    /** «Mis citas»: las hechas con ese teléfono y ese nombre (o correo). */
    async findMine(identity) {
      const customer = normalizeCustomer(identity);
      if (customer.phone.replace(/\D/g, "").length < MIN_PHONE_DIGITS) return [];
      const phones = [...new Set([customer.phone, `+52${localPhone(customer.phone)}`])];
      const [found, site] = await Promise.all([repository.findByPhones(phones, MY_APPOINTMENTS_LIMIT), loadSite()]);
      return found.filter((appointment) => isSameCustomer(appointment.customer, customer)).map((appointment) => toCustomerAppointment(appointment, site.booking.cancelHours, now()));
    },

    /** El cliente cancela desde «Mi perfil». `publicId` (UUID que solo tiene el cliente) + su teléfono. */
    async cancelByCustomer(publicId, { phone }) {
      const appointment = await repository.findByPublicId(publicId);
      if (!appointment || localPhone(appointment.customer.phone) !== localPhone(normalizePhone(phone))) throw httpError(404, "No encontramos esa cita");
      if (!ACTIVE_STATUSES.includes(appointment.status)) throw httpError(409, "Esta cita ya no se puede cancelar");
      const site = await loadSite();
      const hoursLeft = (new Date(appointment.startAt).getTime() - now().getTime()) / HOUR_MS;
      if (hoursLeft < site.booking.cancelHours) {
        throw httpError(409, `Las citas se cancelan con al menos ${site.booking.cancelHours} h de anticipación. Escríbenos por WhatsApp.`);
      }
      const updated = await repository.changeStatus(appointment.number, { from: ACTIVE_STATUSES, to: "cancelled", now: now(), by: "customer" });
      if (!updated) throw httpError(409, "La cita cambió mientras tanto. Recarga la página.");
      await repository.releaseLocks(updated._id);
      const folio = formatFolio(updated.number);
      log.info({ folio }, "Cita cancelada por el cliente");
      await bestEffort(messengers?.cancelledByCustomer(updated), folio, "No se pudo avisar de la cancelación");
      return toCustomerAppointment(updated, site.booking.cancelHours, now());
    },

    // ── Admin ───────────────────────────────────────────────────────────────────────────────

    /** Agenda de un rango de días. */
    async listForAdmin({ from, to, staff }) {
      if (from > to) throw httpError(400, "El rango de fechas está al revés");
      const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / (24 * HOUR_MS);
      if (days > MAX_RANGE_DAYS) throw httpError(400, `Consulta como máximo ${MAX_RANGE_DAYS} días a la vez`);
      const site = await loadSite();
      const today = zonedParts(now(), site.business.timeZone).date;
      const [found, counts, pending] = await Promise.all([repository.listRange({ from, to, staffId: staff }), repository.countByStatus({ from, to }), repository.countPending(today)]);
      return { appointments: found.map(toAdminAppointment), counts, pending, today };
    },

    /** Próximas citas (por confirmar y confirmadas) desde hoy, sin importar el día. */
    async listUpcoming({ staff, limit }) {
      const site = await loadSite();
      const today = zonedParts(now(), site.business.timeZone).date;
      const [{ found, total }, pending] = await Promise.all([repository.listUpcoming({ from: today, statuses: ACTIVE_STATUSES, staffId: staff, limit }), repository.countPending(today)]);
      return { appointments: found.map(toAdminAppointment), total, pending, today };
    },

    async createByAdmin(input) {
      return toAdminAppointment(await book(input, { source: "admin" }));
    },

    /** Horarios libres para el formulario de «Nueva cita» del panel (sin anticipación mínima). */
    async adminAvailability({ date, services: serviceList, staff }) {
      const site = await loadSite();
      const services = resolveServices(site.services, serviceList.split(","));
      const { durationMin, slots } = await computeSlots(site, { date, services, staffId: staff, ignoreNotice: true });
      return { date, durationMin, closed: Boolean(closedReason(site.schedule, date)), reason: closedReason(site.schedule, date), slots };
    },

    /** Mueve la cita a otro estado (solo transiciones permitidas). Al completarla suma visita y sello. */
    async changeStatus(number, to) {
      const current = await repository.findByNumber(number);
      if (!current) throw httpError(404, "No encontramos esa cita");
      const allowed = APPOINTMENT_TRANSITIONS[current.status] ?? [];
      if (!allowed.includes(to)) {
        throw httpError(409, `Una cita «${APPOINTMENT_STATUSES[current.status] ?? current.status}» no puede pasar a «${APPOINTMENT_STATUSES[to] ?? to}»`);
      }

      const updated = await repository.changeStatus(number, { from: [current.status], to, now: now() });
      if (!updated) throw httpError(409, "La cita cambió mientras tanto. Recarga la agenda.");
      const folio = formatFolio(number);
      log.info({ folio, from: current.status, to }, "Estado de la cita actualizado");

      // Cancelada: el horario vuelve a estar libre. (No asistió / completada: el tiempo ya pasó, se queda ocupado.)
      if (to === "cancelled") await repository.releaseLocks(updated._id);

      const site = await loadSite();
      let loyalty = null;
      if (to === "completed") {
        try {
          const visit = await customers.recordVisit(updated, site.loyalty);
          if (visit.stamped) loyalty = loyaltyCard(visit.customer, site.loyalty);
        } catch (error) {
          log.error({ err: error, folio }, "No se pudo registrar la visita en la tarjeta");
        }
      }
      await bestEffort(messengers?.statusChanged(updated, { loyalty }), folio, "No se pudo avisar al cliente del cambio");
      return toAdminAppointment(updated);
    },

    /** Aplica una recompensa de la tarjeta a esta cita (p. ej. corte gratis). */
    async applyReward(number) {
      const appointment = await repository.findByNumber(number);
      if (!appointment) throw httpError(404, "No encontramos esa cita");
      if (appointment.reward?.appliedAt) throw httpError(409, "Esta cita ya tiene una recompensa aplicada");
      if (!["pending", "confirmed", "completed"].includes(appointment.status)) throw httpError(409, "No se puede aplicar una recompensa a una cita cancelada");
      const site = await loadSite();
      await customers.redeem(appointment.customer.phone, { appointmentNumber: number });
      // La recompensa cubre el servicio más caro de la cita (lo normal: «tu siguiente corte gratis»).
      const amount = Math.max(...appointment.services.map((service) => service.price));
      const updated = await repository.update(number, { reward: { appliedAt: now(), text: site.loyalty.rewardText, amount } });
      return toAdminAppointment(updated);
    },

    async setInternalNotes(number, internalNotes) {
      const updated = await repository.update(number, { internalNotes: internalNotes.trim() });
      if (!updated) throw httpError(404, "No encontramos esa cita");
      return toAdminAppointment(updated);
    },

    /** Reintenta los avisos de citas recientes que no se pudieron enviar. */
    async retryPending() {
      const pending = await repository.findPending({
        channels: [...byChannel.keys()],
        since: new Date(Date.now() - NOTIFY_POLICY.RETRY_WINDOW_MS),
        maxAttempts: NOTIFY_POLICY.MAX_ATTEMPTS,
        limit: NOTIFY_POLICY.BATCH,
      });
      for (const { id, channel } of pending) await notify(id, channel);
    },

    /** Espera los avisos en curso (al apagar el servidor). */
    drain: () => Promise.allSettled([...inFlight]),
  };
}
