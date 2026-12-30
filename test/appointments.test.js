import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { API_PREFIX, buildApp } from "../src/app.js";
import { loadEnv } from "../src/config/env.js";
import { hashPassword } from "../src/lib/password.js";
import { formatAppointmentMessage } from "../src/modules/appointments/appointments.message.js";
import { businessEmail, customerEmail, statusEmail } from "../src/modules/appointments/email.message.js";
import { freeStarts, workingWindow } from "../src/modules/appointments/appointments.rules.js";
import { zonedParts, zonedToUtc } from "../src/lib/time.js";
import { currentCode, isFreshCode } from "../src/modules/customers/stampPass.js";

const PASSWORD = "contraseña-de-prueba";
// Martes 1 de diciembre de 2026, 9:00 a. m. en la Ciudad de México (UTC-6).
const NOW = new Date("2026-12-01T15:00:00Z");
const WEDNESDAY = "2026-12-02";
const MONDAY = "2026-12-07";

let mongo;
let app;
let token;
const sent = [];
const statusMessages = [];

const api = (path) => `${API_PREFIX}${path}`;
const auth = () => ({ authorization: `Bearer ${token}` });
let requestCounter = 0;
const requestId = () => `test-request-${String(++requestCounter).padStart(8, "0")}`;

const fakeNotifiers = [
  { channel: "telegram", appliesTo: () => true, send: async (appointment) => sent.push({ channel: "telegram", appointment }) },
  { channel: "customerEmail", appliesTo: (appointment) => Boolean(appointment.customer.email), send: async (appointment) => sent.push({ channel: "customerEmail", appointment }) },
];
const fakeMessengers = {
  statusChanged: async (appointment, extra) => statusMessages.push({ appointment, extra }),
  cancelledByCustomer: async (appointment) => statusMessages.push({ appointment, cancelled: true }),
};

const book = (fields = {}) =>
  app.inject({
    method: "POST",
    url: api("/appointments"),
    payload: {
      requestId: requestId(),
      customer: { name: "Carlos Ramírez", phone: "+524421234567", email: "carlos@correo.com" },
      serviceIds: ["fade"],
      staffId: "carlos",
      date: WEDNESDAY,
      time: "10:00",
      ...fields,
    },
  });

const availability = (query) => app.inject({ method: "GET", url: api(`/availability?${new URLSearchParams(query)}`) });

before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const env = loadEnv({
    NODE_ENV: "test",
    MONGODB_URI: mongo.getUri(),
    MONGODB_DB_NAME: "peluqueria_citas_test",
    JWT_SECRET: "x".repeat(48),
    ADMIN_PASSWORD_HASH: await hashPassword(PASSWORD),
    CORS_ORIGINS: "http://localhost:5173",
    APPOINTMENT_MAX_PER_WINDOW: "100",
  });
  app = await buildApp(env, { notifiers: fakeNotifiers, messengers: fakeMessengers, now: () => NOW });
  token = (await app.inject({ method: "POST", url: api("/auth/login"), payload: { password: PASSWORD } })).json().token;
  // Publica el sitio por defecto para que exista en la base de datos.
  const site = (await app.inject({ method: "GET", url: api("/admin/site"), headers: auth() })).json();
  site.loyalty = { ...site.loyalty, stampsRequired: 2 };
  // Estas pruebas eligen persona; el modo «asignar solo» se prueba aparte.
  site.booking = { ...site.booking, chooseStaff: true };
  const saved = await app.inject({ method: "PUT", url: api("/admin/site"), headers: auth(), payload: site });
  assert.equal(saved.statusCode, 200, saved.body);
});

after(async () => {
  await app?.close();
  await mongo?.stop();
});

describe("horas y zonas horarias", () => {
  test("convierte la hora del negocio a UTC y de regreso", () => {
    const start = zonedToUtc(WEDNESDAY, 10 * 60, "America/Mexico_City");
    assert.equal(start.toISOString(), "2026-12-02T16:00:00.000Z");
    assert.deepEqual(zonedParts(start, "America/Mexico_City").time, "10:00");
  });

  test("respeta el descanso y los bloques ocupados", () => {
    const schedule = { days: Array.from({ length: 7 }, (_, day) => ({ day, open: true, from: "10:00", to: "13:00", breakFrom: "11:00", breakTo: "12:00" })), closedDates: [] };
    const window = workingWindow(schedule, { days: [], from: "", to: "" }, WEDNESDAY);
    const starts = freeStarts({ window, durationMin: 30, slotMinutes: 30, busy: new Set([600, 605]), date: WEDNESDAY, timeZone: "America/Mexico_City", earliest: null });
    // 10:00 ocupado, 10:30 libre, 11:00-12:00 descanso, 12:00 y 12:30 libres.
    assert.deepEqual(starts, [630, 720, 750]);
  });

  test("una persona que no trabaja ese día no tiene horario", () => {
    const schedule = { days: Array.from({ length: 7 }, (_, day) => ({ day, open: true, from: "10:00", to: "18:00", breakFrom: "", breakTo: "" })), closedDates: [] };
    assert.equal(workingWindow(schedule, { days: [1, 2] }, WEDNESDAY), null);
  });
});

describe("disponibilidad", () => {
  test("ofrece horarios del día con quién puede atender", async () => {
    const response = await availability({ date: WEDNESDAY, services: "fade", staff: "any" });
    assert.equal(response.statusCode, 200);
    const body = response.json();
    assert.equal(body.durationMin, 45);
    const ten = body.slots.find((slot) => slot.time === "10:00");
    assert.ok(ten);
    assert.equal(ten.staffIds.length, 4);
    // El último horario de un servicio de 45 min en un día que cierra a las 20:00 es 19:15.
    assert.equal(body.slots.at(-1).time, "19:15");
  });

  test("un lunes (cerrado) no tiene horarios", async () => {
    const body = (await availability({ date: MONDAY, services: "fade" })).json();
    assert.equal(body.closed, true);
    assert.equal(body.slots.length, 0);
  });

  test("hoy solo ofrece horarios después de la anticipación mínima", async () => {
    const body = (await availability({ date: "2026-12-01", services: "fade", staff: "carlos" })).json();
    // Son las 9:00 y se pide 1 h de anticipación: el primero es a las 10:00.
    assert.equal(body.slots[0].time, "10:00");
  });

  test("rechaza fechas pasadas o demasiado lejanas", async () => {
    assert.equal((await availability({ date: "2026-11-30", services: "fade" })).statusCode, 400);
    assert.equal((await availability({ date: "2027-06-01", services: "fade" })).statusCode, 400);
  });

  test("un servicio inexistente responde 409", async () => {
    assert.equal((await availability({ date: WEDNESDAY, services: "no-existe" })).statusCode, 409);
  });
});

describe("reservar", () => {
  let first;

  test("crea la cita confirmada, con folio, y avisa al negocio y al cliente", async () => {
    const response = await book();
    assert.equal(response.statusCode, 201, response.body);
    first = response.json();
    assert.equal(first.folio, "#0001");
    assert.equal(first.status, "confirmed");
    assert.equal(first.staff.id, "carlos");
    assert.equal(first.time, "10:00");
    assert.equal(first.endTime, "10:45");
    assert.equal(first.total, 280);
    assert.deepEqual(sent.map((item) => item.channel).sort(), ["customerEmail", "telegram"]);
  });

  test("el mismo requestId no duplica la cita", async () => {
    const payload = { requestId: "repetido-0000000001", customer: { name: "Ana López", phone: "+524421112222", email: "" }, serviceIds: ["barba"], staffId: "diego", date: WEDNESDAY, time: "12:00" };
    const a = await app.inject({ method: "POST", url: api("/appointments"), payload });
    const b = await app.inject({ method: "POST", url: api("/appointments"), payload });
    assert.equal(a.json().folio, b.json().folio);
  });

  test("no deja reservar el mismo horario con la misma persona", async () => {
    const response = await book({ customer: { name: "Otra Persona", phone: "+524429998888", email: "" } });
    assert.equal(response.statusCode, 409);
  });

  test("ni un horario que se encime", async () => {
    const response = await book({ time: "10:30", customer: { name: "Otra Persona", phone: "+524429998888", email: "" } });
    assert.equal(response.statusCode, 409);
  });

  test("dos reservas simultáneas del mismo horario: solo una gana", async () => {
    const results = await Promise.all([
      book({ staffId: "sofia", time: "15:00", customer: { name: "Uno Uno", phone: "+524421000001", email: "" } }),
      book({ staffId: "sofia", time: "15:00", customer: { name: "Dos Dos", phone: "+524421000002", email: "" } }),
    ]);
    assert.deepEqual(results.map((response) => response.statusCode).sort(), [201, 409]);
  });

  test("«sin preferencia» asigna a alguien libre", async () => {
    const response = await book({ staffId: "any", customer: { name: "Luis Pérez", phone: "+524421234000", email: "" } });
    assert.equal(response.statusCode, 201);
    assert.notEqual(response.json().staff.id, "carlos");
    assert.equal(response.json().staff.assigned, true);
  });

  test("ya no ofrece el horario ocupado", async () => {
    const body = (await availability({ date: WEDNESDAY, services: "fade", staff: "carlos" })).json();
    const times = body.slots.map((slot) => slot.time);
    assert.ok(!times.includes("10:00"));
    assert.ok(!times.includes("10:30"));
    assert.ok(times.includes("10:45"));
  });

  test("rechaza horarios fuera del horario, días cerrados y la trampa para bots", async () => {
    assert.equal((await book({ time: "21:00" })).statusCode, 409);
    assert.equal((await book({ date: MONDAY })).statusCode, 409);
    assert.equal((await book({ time: "10:07" })).statusCode, 409);
    assert.equal((await book({ website: "spam" })).statusCode, 400);
  });

  test("valida los datos del cliente", async () => {
    assert.equal((await book({ customer: { name: "<b>x</b>", phone: "+524421234567" } })).statusCode, 400);
    assert.equal((await book({ customer: { name: "Carlos", phone: "4421234567" } })).statusCode, 400);
  });

  test("los mensajes de aviso escapan el texto y muestran la hora", () => {
    const appointment = { ...sent[0].appointment, notes: "<script>" };
    const message = formatAppointmentMessage(appointment);
    assert.match(message, /Nueva cita #0001/);
    assert.match(message, /&lt;script&gt;/);
    assert.match(businessEmail(appointment).html, /Carlos Ramírez/);
    assert.match(customerEmail(appointment).html, /calendar\.google\.com/);
    assert.equal(statusEmail({ ...appointment, status: "pending" }), null);
  });

  test("«Mis citas» sin correo: teléfono + nombre, sin importar acentos ni segundo apellido", async () => {
    const mine = async (payload) => (await app.inject({ method: "POST", url: api("/appointments/mine"), payload })).json().appointments?.length;
    assert.equal(await mine({ name: "carlos ramirez", phone: "4421234567" }), 1);
    assert.equal(await mine({ name: "Carlos Ramírez López", phone: "4421234567", email: "" }), 1);
    assert.equal(await mine({ name: "Carlos", phone: "4421234567" }), 0);
    assert.equal(await mine({ name: "Pedro Ramírez", phone: "4421234567" }), 0);
    assert.equal(await mine({ phone: "4421234567" }), 0);
  });

  test("reservar para otra persona con el mismo teléfono no cambia al dueño de la tarjeta", async () => {
    const phone = "+524428880000";
    const owner = { name: "Laura Méndez", phone, email: "" };
    assert.equal((await book({ staffId: "sofia", serviceIds: ["corte-dama"], time: "10:00", customer: owner })).statusCode, 201);
    assert.equal((await book({ staffId: "sofia", serviceIds: ["corte-dama"], time: "12:00", customer: { name: "Diego Torres", phone, email: "diego@correo.com" } })).statusCode, 201);
    const card = async (payload) => (await app.inject({ method: "POST", url: api("/loyalty/card"), payload })).json().card;
    assert.equal((await card(owner)).name, "Laura Méndez");
    // La tarjeta es del teléfono, pero con otro nombre no se revela de quién es.
    const other = await card({ name: "Diego Torres", phone, email: "diego@correo.com" });
    assert.equal(other.name, "");
    assert.equal(other.history.length, 0);
    const mine = (await app.inject({ method: "POST", url: api("/appointments/mine"), payload: owner })).json().appointments;
    assert.equal(mine.length, 1);
  });

  test("«Mis citas» con correo exige que coincida con el teléfono", async () => {
    const mine = await app.inject({ method: "POST", url: api("/appointments/mine"), payload: { email: "carlos@correo.com", phone: "4421234567" } });
    assert.equal(mine.statusCode, 200);
    assert.equal(mine.json().appointments.length, 1);
    assert.equal(mine.json().appointments[0].canCancel, true);
    const wrong = await app.inject({ method: "POST", url: api("/appointments/mine"), payload: { email: "otro@correo.com", phone: "4421234567" } });
    assert.equal(wrong.json().appointments.length, 0);
  });

  test("el cliente puede cancelar y el horario se libera", async () => {
    const extra = (await book({ staffId: "ana", time: "17:00", customer: { name: "Mariana Luna", phone: "+524427770000", email: "mariana@correo.com" } })).json();
    const wrongPhone = await app.inject({ method: "POST", url: api(`/appointments/${extra.publicId}/cancel`), payload: { phone: "4420000000" } });
    assert.equal(wrongPhone.statusCode, 404);
    const response = await app.inject({ method: "POST", url: api(`/appointments/${extra.publicId}/cancel`), payload: { phone: "4427770000" } });
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().status, "cancelled");
    assert.ok(statusMessages.some((item) => item.cancelled));
    const again = await book({ staffId: "ana", time: "17:00", customer: { name: "Otra Clienta", phone: "+524427770001", email: "" } });
    assert.equal(again.statusCode, 201);
  });
});

describe("agenda del admin y lealtad", () => {
  const changeStatus = (number, status) => app.inject({ method: "PATCH", url: api(`/admin/appointments/${number}/status`), headers: auth(), payload: { status } });
  const card = () => app.inject({ method: "POST", url: api("/loyalty/card"), payload: { email: "carlos@correo.com", phone: "+524421234567" } });

  test("la agenda exige sesión y lista las citas del día", async () => {
    assert.equal((await app.inject({ method: "GET", url: api(`/admin/appointments?from=${WEDNESDAY}&to=${WEDNESDAY}`) })).statusCode, 401);
    const response = await app.inject({ method: "GET", url: api(`/admin/appointments?from=${WEDNESDAY}&to=${WEDNESDAY}`), headers: auth() });
    assert.equal(response.statusCode, 200);
    const { appointments, today } = response.json();
    assert.equal(today, "2026-12-01");
    assert.ok(appointments.length >= 4);
    assert.ok(appointments.every((item, index) => index === 0 || item.startAt >= appointments[index - 1].startAt));
  });

  test("próximas citas: solo activas, de la más cercana a la más lejana y por partes", async () => {
    const upcoming = (query = "") => app.inject({ method: "GET", url: api(`/admin/appointments/upcoming${query}`), headers: auth() });
    assert.equal((await app.inject({ method: "GET", url: api("/admin/appointments/upcoming") })).statusCode, 401);
    const later = await book({ staffId: "ana", date: "2026-12-10", time: "11:00", customer: { name: "Cita Lejana", phone: "+524426660000", email: "" } });
    assert.equal(later.statusCode, 201, later.body);

    const { appointments, total } = (await upcoming()).json();
    assert.equal(appointments.length, total);
    assert.equal(appointments.at(-1).number, later.json().number);
    assert.ok(appointments.every((item) => ["pending", "confirmed"].includes(item.status)));
    assert.ok(appointments.every((item, index) => index === 0 || item.startAt >= appointments[index - 1].startAt));

    const firstTwo = (await upcoming("?limit=2")).json();
    assert.deepEqual(firstTwo.appointments.map((item) => item.number), appointments.slice(0, 2).map((item) => item.number));
    assert.equal(firstTwo.total, total);
    assert.ok((await upcoming("?staff=ana")).json().appointments.every((item) => item.staff.id === "ana"));
  });

  test("al completar la cita suma visita y sello; con 2 sellos gana la recompensa", async () => {
    assert.equal((await changeStatus(1, "completed")).statusCode, 200);
    let body = (await card()).json().card;
    assert.equal(body.stamps, 1);
    assert.equal(body.visits, 1);

    // Segunda visita (creada desde el panel, ya confirmada).
    const created = await app.inject({
      method: "POST",
      url: api("/admin/appointments"),
      headers: auth(),
      payload: { requestId: requestId(), customer: { name: "Carlos Ramírez", phone: "+524421234567", email: "carlos@correo.com" }, serviceIds: ["corte-caballero"], staffId: "carlos", date: WEDNESDAY, time: "13:00" },
    });
    assert.equal(created.statusCode, 201, created.body);
    assert.equal(created.json().status, "confirmed");
    assert.equal((await changeStatus(created.json().number, "completed")).statusCode, 200);

    body = (await card()).json().card;
    assert.equal(body.stamps, 0);
    assert.equal(body.rewardsAvailable, 1);
    assert.ok(body.history.some((entry) => entry.type === "reward"));
    assert.ok(statusMessages.some((item) => item.extra?.loyalty?.card));
  });

  test("una cita completada no puede volver a otro estado", async () => {
    assert.equal((await changeStatus(1, "cancelled")).statusCode, 409);
  });

  test("aplica la recompensa a una cita y se descuenta de la tarjeta", async () => {
    const created = await app.inject({
      method: "POST",
      url: api("/admin/appointments"),
      headers: auth(),
      payload: { requestId: requestId(), customer: { name: "Carlos Ramírez", phone: "+524421234567", email: "carlos@correo.com" }, serviceIds: ["fade"], staffId: "carlos", date: WEDNESDAY, time: "16:00" },
    });
    const reward = await app.inject({ method: "POST", url: api(`/admin/appointments/${created.json().number}/reward`), headers: auth() });
    assert.equal(reward.statusCode, 200, reward.body);
    assert.equal(reward.json().reward.amount, 280);
    assert.equal((await card()).json().card.rewardsAvailable, 0);
    const again = await app.inject({ method: "POST", url: api(`/admin/appointments/${created.json().number}/reward`), headers: auth() });
    assert.equal(again.statusCode, 409);
  });

  test("sellos manuales, búsqueda y ficha del cliente", async () => {
    const stamps = await app.inject({ method: "POST", url: api("/admin/customers/+524421234567/stamps"), headers: auth(), payload: { count: 1, note: "Promoción" } });
    assert.equal(stamps.statusCode, 200, stamps.body);
    assert.equal(stamps.json().customer.stamps, 1);

    const list = (await app.inject({ method: "GET", url: api("/admin/customers?q=carlos"), headers: auth() })).json();
    assert.equal(list.customers[0].phone, "+524421234567");

    const detail = (await app.inject({ method: "GET", url: api("/admin/customers/+524421234567"), headers: auth() })).json();
    assert.ok(detail.appointments.length >= 3);
    assert.ok(detail.ledger.some((entry) => entry.type === "manual"));

    const notes = await app.inject({ method: "PATCH", url: api("/admin/customers/+524421234567"), headers: auth(), payload: { notes: "Fade medio, raya del lado izquierdo" } });
    assert.equal(notes.json().notes, "Fade medio, raya del lado izquierdo");
  });

  const customerPath = "/admin/customers/+524421234567";
  const adminPost = (path, payload = {}) => app.inject({ method: "POST", url: api(path), headers: auth(), payload });
  const claim = (stampToken) => app.inject({ method: "POST", url: api("/loyalty/stamp"), payload: { token: stampToken } });

  test("quitar sellos: descuenta, deshace la recompensa recién ganada y no baja de cero", async () => {
    // Quedó con 1 sello; la tarjeta es de 2: el siguiente gana recompensa y deja la tarjeta en 0.
    assert.equal((await adminPost(`${customerPath}/stamps`, { count: 1 })).json().earned, 1);
    let customer = (await adminPost(`${customerPath}/stamps/remove`)).json().customer;
    assert.deepEqual([customer.stamps, customer.rewardsAvailable], [1, 0]);
    customer = (await adminPost(`${customerPath}/stamps/remove`)).json().customer;
    assert.equal(customer.stamps, 0);
    assert.equal((await adminPost(`${customerPath}/stamps/remove`)).statusCode, 409);
  });

  test("sello con QR: un solo uso, y la cita no vuelve a sumar al completarla", async () => {
    const created = (await adminPost("/admin/appointments", { requestId: requestId(), customer: { name: "Carlos Ramírez", phone: "+524421234567" }, serviceIds: ["fade"], staffId: "carlos", date: "2026-12-03", time: "10:00" })).json();
    assert.equal((await app.inject({ method: "POST", url: api(`${customerPath}/stamp-pass`), payload: {} })).statusCode, 401);
    const pass = (await adminPost(`${customerPath}/stamp-pass`, { appointmentNumber: created.number })).json();
    assert.equal(pass.status, "waiting");
    assert.equal((await claim(`${pass.token.slice(0, -1)}${pass.token.endsWith("A") ? "B" : "A"}`)).statusCode, 410);

    const results = await Promise.all([claim(pass.token), claim(pass.token)]);
    assert.deepEqual(results.map((response) => response.statusCode).sort(), [200, 409]);
    const ok = results.find((response) => response.statusCode === 200).json();
    assert.deepEqual(ok, { stamps: 1, rewardsAvailable: 0, earned: 0 });

    const status = (await app.inject({ method: "GET", url: api(`/admin/stamp-passes/${pass.id}`), headers: auth() })).json();
    assert.equal(status.status, "used");
    assert.equal(status.customer.stamps, 1);

    assert.equal((await adminPost(`${customerPath}/stamp-pass`, { appointmentNumber: created.number })).statusCode, 409);
    assert.equal((await changeStatus(created.number, "completed")).statusCode, 200);
    assert.equal((await card()).json().card.stamps, 1);
  });

  test("el código del QR vence a los pocos segundos", () => {
    const start = 1_800_000_000_000;
    const code = currentCode("secreto", start);
    assert.ok(isFreshCode("secreto", code, start + 19_000));
    assert.ok(!isFreshCode("secreto", code, start + 30_000));
    assert.ok(!isFreshCode("otro", code, start));
  });

  test("la tarjeta es del teléfono aunque cambie el nombre o el correo", async () => {
    const response = await app.inject({ method: "POST", url: api("/loyalty/card"), payload: { email: "otro@correo.com", phone: "+524421234567" } });
    assert.equal(response.json().card.stamps, 1);
    assert.equal(response.json().card.name, "");
    const unknown = await app.inject({ method: "POST", url: api("/loyalty/card"), payload: { phone: "+524420009999" } });
    assert.equal(unknown.json().card, null);
  });

  test("cancelar desde el panel libera el horario", async () => {
    const created = await book({ staffId: "diego", time: "18:00", customer: { name: "Pedro Gómez", phone: "+524425550000", email: "" } });
    assert.equal((await changeStatus(created.json().number, "cancelled")).statusCode, 200);
    const body = (await availability({ date: WEDNESDAY, services: "fade", staff: "diego" })).json();
    assert.ok(body.slots.some((slot) => slot.time === "18:00"));
  });
});

describe("nadie del equipo recibe citas", () => {
  test("las citas son del negocio: una a la vez y con su horario", async () => {
    const site = (await app.inject({ method: "GET", url: api("/admin/site"), headers: auth() })).json();
    const original = structuredClone(site);
    site.booking = { ...site.booking, chooseStaff: false };
    site.staff = site.staff.map((member) => ({ ...member, bookable: false }));
    const saved = await app.inject({ method: "PUT", url: api("/admin/site"), headers: auth(), payload: site });
    assert.equal(saved.statusCode, 200, saved.body);
    const slot = { date: "2026-12-04", time: "12:00", staffId: "any" };
    const first = await book(slot);
    assert.equal(first.statusCode, 201, first.body);
    assert.equal(first.json().staff.id, "negocio");
    const second = await book({ ...slot, customer: { name: "Otra Persona", phone: "+524429998866" } });
    assert.equal(second.statusCode, 409);
    const free = (await availability({ date: "2026-12-04", services: "fade", staff: "any" })).json();
    assert.ok(!free.slots.some((item) => item.time === "12:00"));
    await app.inject({ method: "PUT", url: api("/admin/site"), headers: auth(), payload: original });
  });
});
