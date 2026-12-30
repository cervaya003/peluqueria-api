import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { API_PREFIX, buildApp } from "../src/app.js";
import { loadEnv } from "../src/config/env.js";
import { hashPassword } from "../src/lib/password.js";

const PASSWORD = "contraseña-de-prueba";
const ALLOWED_ORIGIN = "http://localhost:5173";

let mongo;
let app;
let token;

const api = (path) => `${API_PREFIX}${path}`;
const authHeader = () => ({ authorization: `Bearer ${token}` });

async function getAdminSite() {
  const response = await app.inject({ method: "GET", url: api("/admin/site"), headers: authHeader() });
  return response.json();
}

const saveSite = (payload) => app.inject({ method: "PUT", url: api("/admin/site"), headers: authHeader(), payload });

before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const env = loadEnv({
    NODE_ENV: "test",
    MONGODB_URI: mongo.getUri(),
    MONGODB_DB_NAME: "peluqueria_test",
    JWT_SECRET: "x".repeat(48),
    ADMIN_PASSWORD_HASH: await hashPassword(PASSWORD),
    CORS_ORIGINS: ALLOWED_ORIGIN,
    LOGIN_MAX_ATTEMPTS: "20",
  });
  app = await buildApp(env);
});

after(async () => {
  await app?.close();
  await mongo?.stop();
});

describe("configuración", () => {
  test("rechaza arrancar sin variables obligatorias", () => {
    assert.throws(() => loadEnv({}), /Faltan variables de entorno/);
  });

  test("rechaza un JWT_SECRET corto", () => {
    assert.throws(
      () => loadEnv({ MONGODB_URI: "x", JWT_SECRET: "corto", ADMIN_PASSWORD_HASH: "x", CORS_ORIGINS: "x" }),
      /JWT_SECRET/,
    );
  });
});

describe("público", () => {
  test("GET /health responde ok", async () => {
    const response = await app.inject({ method: "GET", url: "/health" });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { status: "ok" });
  });

  test("GET /meta entrega el catálogo de opciones", async () => {
    const response = await app.inject({ method: "GET", url: api("/meta") });
    assert.equal(response.statusCode, 200);
    assert.ok(response.json().fonts.length > 0);
    assert.ok(response.json().sectionDefaults.services);
    assert.ok(response.json().timeZones["America/Mexico_City"]);
  });

  test("GET /site con la base vacía entrega el contenido inicial", async () => {
    const response = await app.inject({ method: "GET", url: api("/site") });
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().business.name, "Navaja Studio");
    assert.equal(response.json().schedule.days.length, 7);
  });

  test("CORS solo permite los orígenes configurados", async () => {
    const allowed = await app.inject({ method: "GET", url: api("/site"), headers: { origin: ALLOWED_ORIGIN } });
    const denied = await app.inject({ method: "GET", url: api("/site"), headers: { origin: "https://malicioso.com" } });
    assert.equal(allowed.headers["access-control-allow-origin"], ALLOWED_ORIGIN);
    assert.equal(denied.headers["access-control-allow-origin"], undefined);
  });

  test("incluye cabeceras de seguridad", async () => {
    const response = await app.inject({ method: "GET", url: api("/site") });
    assert.equal(response.headers["x-content-type-options"], "nosniff");
  });

  test("ruta inexistente responde 404 en JSON", async () => {
    const response = await app.inject({ method: "GET", url: api("/nada") });
    assert.equal(response.statusCode, 404);
    assert.equal(response.json().error, "Recurso no encontrado");
  });
});

describe("autenticación", () => {
  test("contraseña incorrecta responde 401", async () => {
    const response = await app.inject({ method: "POST", url: api("/auth/login"), payload: { password: "otra" } });
    assert.equal(response.statusCode, 401);
  });

  test("contraseña correcta entrega un token", async () => {
    const response = await app.inject({ method: "POST", url: api("/auth/login"), payload: { password: PASSWORD } });
    assert.equal(response.statusCode, 200);
    token = response.json().token;
    assert.ok(token);
  });

  test("las rutas de admin exigen token", async () => {
    const response = await app.inject({ method: "GET", url: api("/admin/site") });
    assert.equal(response.statusCode, 401);
  });

  test("un token alterado se rechaza", async () => {
    const response = await app.inject({ method: "GET", url: api("/admin/site"), headers: { authorization: `Bearer ${token}x` } });
    assert.equal(response.statusCode, 401);
  });
});

describe("guardar el sitio", () => {
  test("publica los cambios y oculta servicios y personas inactivas", async () => {
    const site = await getAdminSite();
    site.business.name = "Barbería El Güero";
    site.theme.fonts.heading = "Bebas Neue";
    site.theme.template = "noir";
    site.services[0].active = false;
    site.staff[1].active = false;

    const response = await saveSite(site);
    assert.equal(response.statusCode, 200);

    const published = (await app.inject({ method: "GET", url: api("/site") })).json();
    assert.equal(published.business.name, "Barbería El Güero");
    assert.equal(published.theme.fonts.heading, "Bebas Neue");
    assert.equal(published.theme.template, "noir");
    assert.equal(published.services.length, site.services.length - 1);
    assert.equal(published.staff.length, site.staff.length - 1);
    assert.equal(published.gallery.length, site.gallery.length);
  });

  test("guarda horario, reglas de reserva y lealtad", async () => {
    const site = await getAdminSite();
    site.schedule.days[2] = { day: 2, open: true, from: "09:00", to: "19:00", breakFrom: "14:00", breakTo: "15:00" };
    site.schedule.closedDates = [{ date: "2026-12-25", label: "Navidad" }];
    site.booking = { ...site.booking, slotMinutes: 30, minNoticeMinutes: 120, autoConfirm: false };
    site.loyalty = { ...site.loyalty, stampsRequired: 8, rewardText: "Corte gratis" };
    assert.equal((await saveSite(site)).statusCode, 200);
    const saved = await getAdminSite();
    assert.equal(saved.schedule.days[2].breakFrom, "14:00");
    assert.equal(saved.schedule.closedDates[0].label, "Navidad");
    assert.equal(saved.booking.slotMinutes, 30);
    assert.equal(saved.booking.autoConfirm, false);
    assert.equal(saved.loyalty.stampsRequired, 8);
  });

  test("un sitio sin reglas de reserva ni lealtad recibe los valores por defecto", async () => {
    const site = await getAdminSite();
    delete site.booking;
    delete site.loyalty;
    assert.equal((await saveSite(site)).statusCode, 200);
    const saved = await getAdminSite();
    assert.equal(saved.booking.enabled, true);
    assert.equal(saved.loyalty.stampsRequired, 10);
  });

  test("elimina campos que no están en el contrato", async () => {
    const site = await getAdminSite();
    site.business.$where = "inyección";
    assert.equal((await saveSite(site)).statusCode, 200);
    assert.equal((await getAdminSite()).business.$where, undefined);
  });

  const invalidCases = [
    ["un color inválido", (site) => (site.theme.colors.primary = "rojo")],
    ["una plantilla que no existe", (site) => (site.theme.template = "inventada")],
    ["una fuente fuera del catálogo", (site) => (site.theme.fonts.body = "Comic Sans")],
    ["un precio negativo", (site) => (site.services[0].price = -1)],
    ["una duración que no es múltiplo de 5", (site) => (site.services[0].durationMin = 33)],
    ["una URL javascript:", (site) => (site.services[0].imageUrl = "javascript:alert(1)")],
    ["un WhatsApp con letras", (site) => (site.business.whatsapp = "55-abc")],
    ["un correo del negocio sin dominio", (site) => (site.business.email = "hola@negocio")],
    ["un nombre de servicio con HTML", (site) => (site.services[0].name = "<script>x</script>")],
    ["un texto con caracteres de control", (site) => (site.business.tagline = "hola" + String.fromCharCode(0) + "x" + "mundo")],
    ["un servicio sin categoría válida", (site) => (site.services[0].categoryId = "no-existe")],
    ["un servicio asignado a alguien que no existe", (site) => (site.services[0].staffIds = ["fantasma"])],
    ["una foto de galería ligada a alguien que no existe", (site) => (site.gallery[0].staffId = "fantasma")],
    ["una zona horaria fuera del catálogo", (site) => (site.business.timeZone = "Mars/Olympus")],
    ["un horario que cierra antes de abrir", (site) => (site.schedule.days[3] = { day: 3, open: true, from: "18:00", to: "10:00", breakFrom: "", breakTo: "" })],
    ["un descanso fuera del horario", (site) => (site.schedule.days[3] = { day: 3, open: true, from: "10:00", to: "18:00", breakFrom: "19:00", breakTo: "20:00" })],
    ["un horario con un día repetido", (site) => (site.schedule.days[0] = { ...site.schedule.days[1] })],
    ["un horario sin los 7 días", (site) => site.schedule.days.pop()],
    ["una hora inválida", (site) => (site.schedule.days[3].from = "25:00")],
    ["un horario propio incompleto", (site) => Object.assign(site.staff[0], { from: "10:00", to: "" })],
    ["sellos fuera de rango", (site) => (site.loyalty.stampsRequired = 1)],
    [
      "más de 12 servicios destacados",
      (site) => {
        const extra = Array.from({ length: 13 }, (_, index) => ({ ...site.services[0], id: `extra-${index}` }));
        site.services = [...site.services, ...extra].map((service) => ({ ...service, featured: true }));
      },
    ],
    ["más de 5 fotos en un servicio", (site) => (site.services[0].gallery = Array.from({ length: 5 }, (_, i) => `https://x.com/${i}.webp`))],
    ["ids de servicio duplicados", (site) => (site.services[1].id = site.services[0].id)],
    ["el nombre del negocio vacío", (site) => (site.business.name = "")],
  ];

  for (const [label, mutate] of invalidCases) {
    test(`rechaza ${label} sin modificar lo publicado`, async () => {
      const before = await getAdminSite();
      const site = structuredClone(before);
      mutate(site);

      const response = await saveSite(site);
      assert.equal(response.statusCode, 400, response.body);
      assert.deepEqual(await getAdminSite(), before);
    });
  }
});

describe("PWA", () => {
  test("el manifiesto usa el nombre y los colores del negocio, con start_url del sitio", async () => {
    const response = await app.inject({ method: "GET", url: api("/pwa/manifest.webmanifest"), headers: { origin: ALLOWED_ORIGIN } });
    assert.equal(response.statusCode, 200);
    assert.match(response.headers["content-type"], /application\/manifest\+json/);
    const manifest = response.json();
    assert.equal(manifest.start_url, `${ALLOWED_ORIGIN}/`);
    assert.equal(manifest.display, "standalone");
    assert.ok(manifest.icons.some((icon) => icon.sizes === "512x512"));
  });

  test("un origen no permitido no se usa como start_url", async () => {
    const manifest = (await app.inject({ method: "GET", url: api("/pwa/manifest.webmanifest"), headers: { origin: "https://malicioso.com" } })).json();
    assert.equal(manifest.start_url, `${ALLOWED_ORIGIN}/`);
  });
});

describe("imágenes", () => {
  // PNG real de 1×1 píxel.
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const upload = (payload, contentType, headers = authHeader()) =>
    app.inject({ method: "POST", url: api("/admin/images"), headers: { ...headers, "content-type": contentType }, payload });

  test("subir exige token", async () => {
    const response = await upload(PNG, "image/png", {});
    assert.equal(response.statusCode, 401);
  });

  test("sube una imagen y se puede ver públicamente con caché largo", async () => {
    const response = await upload(PNG, "image/png");
    assert.equal(response.statusCode, 201);
    const { url: path } = response.json();
    assert.match(path, /^\/images\/[a-f0-9]{24}$/);

    const image = await app.inject({ method: "GET", url: api(path) });
    assert.equal(image.statusCode, 200);
    assert.equal(image.headers["content-type"], "image/png");
    assert.match(image.headers["cache-control"], /immutable/);
    assert.deepEqual(image.rawPayload, PNG);
  });

  test("rechaza un archivo que no es imagen aunque diga serlo", async () => {
    const response = await upload(Buffer.from("<script>alert(1)</script>"), "image/png");
    assert.equal(response.statusCode, 415);
  });

  test("rechaza tipos no permitidos", async () => {
    const response = await upload(Buffer.from("GIF89a"), "image/gif");
    assert.equal(response.statusCode, 415);
  });

  test("una imagen inexistente responde 404", async () => {
    const response = await app.inject({ method: "GET", url: api(`/images/${"a".repeat(24)}`) });
    assert.equal(response.statusCode, 404);
  });
});
