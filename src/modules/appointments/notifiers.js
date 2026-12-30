// Canales de aviso de una cita. Cada uno se envía y reintenta por separado:
// si falla el correo, Telegram no se repite (y al revés).
import { businessEmail, cancelledByCustomerEmail, customerEmail, statusEmail } from "./email.message.js";
import { formatAppointmentMessage, formatCancelMessage } from "./appointments.message.js";
import { createGmailClient } from "./gmail.client.js";
import { createResendClient } from "./resend.client.js";
import { createTelegramNotifier } from "./telegram.notifier.js";

const mailClient = (email) => (email.provider === "gmail" ? createGmailClient(email) : createResendClient(email));

/**
 * Un canal: `{ channel, appliesTo(appointment), send(appointment) }`.
 * `appliesTo` decide si la cita usa el canal (p. ej. la confirmación solo si el cliente dejó correo).
 */
export function createNotifiers({ telegram, email }) {
  const notifiers = [];

  if (telegram) {
    const client = createTelegramNotifier(telegram);
    notifiers.push({ channel: "telegram", appliesTo: () => true, send: (appointment) => client.send(formatAppointmentMessage(appointment)) });
  }

  if (email) {
    const client = mailClient(email);
    if (email.notifyTo.length) {
      notifiers.push({ channel: "businessEmail", appliesTo: () => true, send: (appointment) => client.send({ to: email.notifyTo, ...businessEmail(appointment) }) });
    }
    notifiers.push({
      channel: "customerEmail",
      appliesTo: (appointment) => Boolean(appointment.customer.email),
      send: (appointment) => client.send({ to: [appointment.customer.email], ...customerEmail(appointment) }),
    });
  }

  return notifiers;
}

/**
 * Avisos de lo que pasa DESPUÉS de crear la cita (confirmada, cancelada, completada).
 * Son de mejor esfuerzo: si fallan se registra el error, pero la acción del cliente o del admin no se revierte.
 */
export function createMessengers({ telegram, email }) {
  const chat = telegram ? createTelegramNotifier(telegram) : null;
  const mail = email ? mailClient(email) : null;
  const notifyTo = email?.notifyTo ?? [];

  return {
    /** Al cliente (si dejó correo): su cita se confirmó, se canceló o se completó (con su tarjeta). */
    async statusChanged(appointment, extra) {
      const message = statusEmail(appointment, extra);
      if (!mail || !message || !appointment.customer?.email) return;
      await mail.send({ to: [appointment.customer.email], ...message });
    },

    /** Al negocio: el cliente canceló desde «Mi perfil». */
    async cancelledByCustomer(appointment) {
      const tasks = [];
      if (chat) tasks.push(chat.send(formatCancelMessage(appointment)));
      if (mail && notifyTo.length) tasks.push(mail.send({ to: notifyTo, ...cancelledByCustomerEmail(appointment) }));
      return Promise.all(tasks);
    },
  };
}
