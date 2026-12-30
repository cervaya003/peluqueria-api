// Manifiesto de la app instalable (PWA). Se arma con los datos que el dueño edita en el panel:
// nombre, colores e ícono. Así, cambiar el logo o los colores cambia también la app instalada.
//
// El navegador lo pide desde el sitio (otro dominio) con CORS. `start_url` y `scope` deben ser del dominio del
// sitio: se toman del encabezado Origin, solo si es uno de los permitidos en CORS_ORIGINS.
import { DEFAULT_SITE } from "../../shared/defaults.js";
import { createSiteRepository } from "../site/site.repository.js";
import { withDefaults } from "../site/site.service.js";

const CLOUDINARY_UPLOAD = /^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.+)$/;
const ICON_SIZES = [192, 512];
const querySchema = {
  type: "object",
  additionalProperties: false,
  properties: { app: { type: "string", enum: ["site", "admin"], default: "site" } },
};

/** Ícono cuadrado PNG del tamaño pedido. Solo con Cloudinary se puede recortar al vuelo; si no, null. */
function sizedIcon(url, size, background) {
  const match = CLOUDINARY_UPLOAD.exec(url ?? "");
  if (!match) return null;
  return `${match[1]}c_pad,b_rgb:${background.replace("#", "")},w_${size},h_${size},f_png/${match[2]}`;
}

function originOf(request, allowed) {
  const candidates = [request.headers.origin, request.headers.referer].filter(Boolean);
  for (const value of candidates) {
    try {
      const origin = new URL(value).origin;
      if (allowed.includes(origin)) return origin;
    } catch {
      // Encabezado mal formado: se ignora.
    }
  }
  return allowed[0] ?? "";
}

export default async function pwaRoutes(app, { corsOrigins = [] }) {
  const repository = createSiteRepository(app.mongo);

  app.get("/pwa/manifest.webmanifest", { schema: { querystring: querySchema } }, async (request, reply) => {
    const site = withDefaults((await repository.find({ includeHidden: false })) ?? DEFAULT_SITE);
    const { business, theme } = site;
    const origin = originOf(request, corsOrigins);
    const isAdmin = request.query.app === "admin";
    const name = isAdmin ? `${business.name} · Panel` : business.name;
    const background = theme.colors.background;
    const source = business.iconUrl || business.logoUrl;

    const custom = ICON_SIZES.map((size) => ({ src: sizedIcon(source, size, theme.colors.inverse), sizes: `${size}x${size}`, type: "image/png", purpose: "any" })).filter(
      (icon) => icon.src,
    );
    const fallback = [
      { src: `${origin}/icons/icon-192.png`, sizes: "192x192", type: "image/png", purpose: "any" },
      { src: `${origin}/icons/icon-512.png`, sizes: "512x512", type: "image/png", purpose: "any" },
      { src: `${origin}/icons/maskable-512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
    ];

    const start = isAdmin ? `${origin}/admin.html` : `${origin}/`;
    reply.header("Cache-Control", "no-cache").type("application/manifest+json; charset=utf-8");
    return {
      id: isAdmin ? "/admin.html" : "/",
      name,
      short_name: (isAdmin ? "Panel" : business.name).slice(0, 24),
      description: business.description || business.tagline || "",
      lang: business.locale ?? "es-MX",
      start_url: start,
      scope: isAdmin ? `${origin}/admin.html` : `${origin}/`,
      display: "standalone",
      orientation: "portrait",
      background_color: background,
      theme_color: isAdmin ? "#18181b" : theme.colors.inverse,
      icons: custom.length ? [...custom, fallback[2]] : fallback,
      shortcuts: isAdmin
        ? []
        : [
            { name: "Reservar cita", short_name: "Reservar", url: `${origin}/#/reservar` },
            { name: "Mi tarjeta", short_name: "Mi tarjeta", url: `${origin}/#/perfil` },
          ],
    };
  });
}
