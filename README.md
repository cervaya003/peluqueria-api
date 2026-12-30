# Barbería · API

Backend de una **app de reservas para barberías y salones**, totalmente personalizable desde un panel.
El negocio publica sus servicios, su equipo y su galería, y sus clientes **reservan citas en horarios
realmente libres**, consultan su **tarjeta de lealtad digital** y reciben su confirmación. El negocio recibe
cada cita al instante por **Telegram** y **correo**.

Está construido sobre la misma base que PedidoListo (proyecto Cake): mismo stack, misma estructura y mismas
variables de entorno para MongoDB, Cloudinary, Telegram y correo. El sitio público y el panel viven en
**peluqueria-app**.

---

## Características

**Contenido del sitio (todo editable en el panel)**
- Negocio (nombre, logo, ícono de la pestaña y de la app, contacto, redes, dirección y mapa, comodidades).
- Tema: 10 colores, 18 tipografías, esquinas, fondo y 3 plantillas (Atelier, Clásica y Noir).
- Secciones de la página de inicio: portada, contacto rápido, lealtad, servicios, equipo, galería, opiniones,
  cómo reservar, invitación y visítanos (se ordenan, ocultan y editan).
- Servicios con categoría, precio («desde»), duración, fotos, «qué incluye», estilos de referencia y quién los realiza.
- Equipo con foto, puesto, días y horario propio, y si acepta citas en línea.
- Galería de trabajos con etiquetas, autor, servicio ligado y comparador antes/después.
- Horario semanal con descanso y días cerrados; reglas de reserva y de lealtad.
- Publicación **atómica**: todo se guarda en una transacción; si algo falla, no se publica nada.

**Citas**
- Disponibilidad calculada en el servidor con el horario del negocio, el de cada persona, el descanso,
  la duración de los servicios, las citas existentes y la anticipación mínima, **en la zona horaria del negocio**.
- **Sin choques de horario**: cada cita aparta sus bloques de 5 minutos en `slot_locks` con un índice único.
  Si dos personas reservan el mismo hueco a la vez, solo una lo obtiene (probado con reservas simultáneas).
- Elegir barbero es opcional (`booking.chooseStaff`, apagado por defecto): si está apagado, cada cita se asigna
  a quien tenga el horario libre y menos trabajo ese día. Con él encendido, «Sin preferencia» hace lo mismo.
- Si nadie del equipo tiene «Recibe citas», las citas son **del negocio** (`staff.id = "negocio"`): una a la vez,
  con el horario del negocio.
- Folio consecutivo, idempotencia (`requestId`), trampa anti-bots y límites por IP.
- Estados: por confirmar → confirmada → completada / no asistió / cancelada. Cancelar libera el horario.
- El cliente consulta y cancela sus citas con su teléfono **y** su nombre (o su correo, que es opcional).

**Lealtad**
- Tarjeta de sellos (p. ej. 10 visitas = corte gratis). **Un sello solo se suma cuando el negocio marca la cita como
  completada** (o lo agrega a mano). El cliente nunca puede darse sellos.
- Al juntar los sellos se genera una recompensa; el negocio la aplica a una cita (descuenta el servicio más caro).
- Historial de sellos y canjes por cliente.

**Avisos (patrón outbox)**
- Telegram y correo al negocio; confirmación con «Agregar al calendario» y «Cómo llegar» al cliente.
- Correos de confirmación, cancelación y «gracias por tu visita» con la tarjeta de sellos.
- Primero se guarda la cita y después se avisa; cada canal se reintenta por separado con espera progresiva.

**App instalable (PWA)**
- `GET /pwa/manifest.webmanifest` arma el manifiesto con el nombre, los colores y el ícono del negocio.

---

## Tecnologías

| Área | Tecnología |
|---|---|
| Lenguaje y entorno | Node.js 22+ (ES Modules) |
| Framework HTTP | Fastify 5 |
| Base de datos | MongoDB (driver oficial 6), transacciones con réplica |
| Validación | JSON Schema (Ajv, integrado en Fastify) |
| Autenticación | JWT HS256 (`@fastify/jwt`) y contraseña con hash scrypt |
| Seguridad HTTP | `@fastify/helmet`, `@fastify/cors`, `@fastify/rate-limit` |
| Correo | Nodemailer (Gmail SMTP) o API de Resend |
| Mensajería | API de bots de Telegram |
| Imágenes | Cloudinary (opcional) o MongoDB |
| Pruebas | `node:test` con `mongodb-memory-server` |
| Contenedor | Docker |

---

## Arquitectura

```
src/
├── server.js · app.js · config/env.js
├── plugins/            mongo · security · auth (JWT) · errors
├── lib/                password (scrypt) · httpError · time (zona horaria del negocio)
├── shared/             catalog (opciones válidas) · defaults (contenido inicial) · textRules
└── modules/
    ├── meta/           GET /meta: opciones para los formularios del panel
    ├── auth/           inicio de sesión del administrador
    ├── site/           negocio, tema, secciones, horario, reservas, lealtad, servicios, equipo y galería
    ├── images/         subida de imágenes (Cloudinary o MongoDB)
    ├── appointments/   disponibilidad, reservas, agenda, estados, recompensas y avisos
    │     appointments.rules.js       horario, huecos libres, servicios, quién atiende
    │     appointments.repository.js  citas, folios, slot_locks y estado de cada aviso
    │     notifiers.js · email.message.js · appointments.message.js · telegram/gmail/resend
    ├── customers/      fichas de clientes y tarjeta de lealtad
    └── pwa/            manifiesto dinámico de la app instalable
```

---

## Puesta en marcha

**Requisitos:** Node.js 22 o superior, pnpm y MongoDB con réplica (MongoDB Atlas, incluido el plan gratuito).

```bash
pnpm install
cp .env.example .env                  # completa las variables (ver abajo)
pnpm hash-password "tu-contraseña"    # copia el resultado en ADMIN_PASSWORD_HASH
pnpm dev                              # http://localhost:3000
```

| Comando | Uso |
|---|---|
| `pnpm dev` | Desarrollo con recarga automática |
| `pnpm dev:memory` | **Sin MongoDB Atlas**: levanta un MongoDB temporal en memoria (contraseña del panel `admin12345` si no hay `.env`) |
| `pnpm start` | Producción |
| `pnpm test` | Pruebas (MongoDB en memoria; no toca tu base de datos) |
| `pnpm hash-password "…"` | Hash de la contraseña del administrador |

Mientras no exista un sitio guardado, `GET /site` entrega el contenido inicial de `src/shared/defaults.js`
(barbería de ejemplo con servicios, equipo y galería). El primer **Publicar** desde el panel crea las colecciones.

---

## Variables de entorno

Son las mismas de PedidoListo. La plantilla completa, con instrucciones, está en `.env.example`.

| Variable | Obligatoria | Descripción |
|---|---|---|
| `MONGODB_URI` | Sí | Cadena de conexión de MongoDB |
| `MONGODB_DB_NAME` | No | Nombre de la base de datos (`peluqueria`) |
| `JWT_SECRET` | Sí | Cadena aleatoria de 32 caracteres o más |
| `JWT_EXPIRES_IN` | No | Duración de la sesión del administrador (`8h`) |
| `ADMIN_PASSWORD_HASH` | Sí | Resultado de `pnpm hash-password` |
| `CORS_ORIGINS` | Sí | Dominios del frontend permitidos, separados por coma |
| `LOGIN_MAX_ATTEMPTS` · `LOGIN_WINDOW` | No | Intentos de inicio de sesión por IP (`5` cada `15 minutes`) |
| `CLOUDINARY_CLOUD_NAME` · `_API_KEY` · `_API_SECRET` | No | Las tres juntas; sin ellas las imágenes se guardan en MongoDB |
| `CLOUDINARY_FOLDER` | No | Carpeta en Cloudinary (`peluqueria`) |
| `TELEGRAM_BOT_TOKEN` · `TELEGRAM_CHAT_ID` | No | Juntas. Bot y chat (o grupo) que reciben las citas |
| `GMAIL_APP_PASSWORD` | No | Contraseña de aplicación de Google (16 letras) |
| `RESEND_API_KEY` | No | Alternativa a Gmail (`re_…`) |
| `EMAIL_FROM` | Con correo | Remitente, p. ej. `Reservas <cuenta@gmail.com>` |
| `EMAIL_BOOKINGS_TO` | No | Correos del negocio que reciben las citas (también acepta `EMAIL_ORDERS_TO`) |
| `APPOINTMENT_MAX_PER_WINDOW` · `APPOINTMENT_WINDOW` | No | Reservas permitidas por IP (`10` cada `10 minutes`) |

---

## Endpoints

Prefijo `/api/v1`. Errores con la forma `{ "error": "mensaje", "details": ["«Campo» motivo"] }`.

| Método | Ruta | Acceso | Descripción |
|---|---|---|---|
| `GET` | `/health` *(sin prefijo)* | Público | Estado del servicio y de la base de datos |
| `GET` | `/meta` | Público | Opciones válidas (fuentes, plantillas, zonas horarias, límites…) |
| `GET` | `/site` | Público | Sitio publicado (solo servicios y personas visibles) |
| `GET` | `/availability?date&services&staff` | Público | Horarios libres de un día |
| `POST` | `/appointments` | Público · límite por IP | Reserva una cita |
| `POST` | `/appointments/mine` | Público · límite | Citas del cliente con `{ phone, name, email? }` |
| `POST` | `/appointments/:publicId/cancel` | Público · límite | El cliente cancela (`{ phone }`) |
| `POST` | `/loyalty/card` | Público · límite | Tarjeta de lealtad del teléfono (`{ phone, name?, email? }`; el historial solo si coincide el nombre o el correo) |
| `POST` | `/loyalty/stamp` | Público · límite | Suma el sello del QR escaneado (`{ token }`, un solo uso) |
| `GET` | `/pwa/manifest.webmanifest?app=site\|admin` | Público | Manifiesto de la app instalable |
| `GET` | `/images/:id` | Público | Imagen guardada en MongoDB |
| `POST` | `/auth/login` | Público · límite | `{ password }` → `{ token }` |
| `GET` · `PUT` | `/admin/site` | Token | Sitio completo / publicar |
| `POST` | `/admin/images` | Token | Subir imagen |
| `GET` | `/admin/appointments?from&to&staff` | Token | Agenda |
| `GET` | `/admin/appointments/upcoming?staff&limit` | Token | Próximas citas desde hoy, de la más cercana a la más lejana |
| `GET` | `/admin/availability` | Token | Horarios libres (sin anticipación mínima) |
| `POST` | `/admin/appointments` | Token | Cita manual (cliente sin cita o por teléfono) |
| `PATCH` | `/admin/appointments/:number/status` | Token | Cambiar estado (al completar suma visita y sello) |
| `PATCH` | `/admin/appointments/:number/notes` | Token | Notas internas |
| `POST` | `/admin/appointments/:number/reward` | Token | Aplicar una recompensa de la tarjeta |
| `GET` | `/admin/customers?q&filter` | Token | Buscar clientes |
| `GET` · `PATCH` | `/admin/customers/:telefono` | Token | Ficha (con historial) / notas |
| `POST` | `/admin/customers/:telefono/stamps` | Token | Sello manual |
| `POST` | `/admin/customers/:telefono/stamps/remove` | Token | Quitar un sello |
| `POST` | `/admin/customers/:telefono/stamp-pass` | Token | Abrir un QR de sello (`{ appointmentNumber? }`) |
| `GET` | `/admin/stamp-passes/:id` | Token | Código vigente del QR (cambia cada 10 s) y si ya se usó |
| `POST` | `/admin/customers/:telefono/redeem` | Token | Canjear recompensa |

---

## Modelo de datos

| Colección | Contenido |
|---|---|
| `settings` | `_id: "site"` con `business`, `theme`, `layout`, `schedule`, `booking` y `loyalty` |
| `categories` · `services` · `staff` · `gallery` | Listas ordenadas del sitio |
| `appointments` | Citas: cliente, persona, servicios con precio, fecha/hora (y `startAt` en UTC), estado, avisos |
| `slot_locks` | Un documento por bloque de 5 min ocupado (`persona|fecha|minuto`, único) |
| `customers` | `_id` = teléfono; visitas, sellos, recompensas, gastado y notas |
| `loyalty_ledger` | Historial de sellos y canjes |
| `stamp_passes` | QR de sello; se borran solos una hora después de vencer |
| `counters` · `images` | Folio consecutivo e imágenes sin Cloudinary |

---

## Pruebas

```bash
pnpm test
```

80 pruebas de integración con MongoDB en memoria: configuración, autenticación, publicación del sitio y sus
validaciones, PWA, zonas horarias, disponibilidad, reservas (choques, reservas simultáneas, «sin preferencia»,
idempotencia), cancelación, agenda, lealtad (sellos, recompensas, canjes), clientes e imágenes.

---

## Despliegue

Servicio Node.js con `Dockerfile` (igual que PedidoListo):

```bash
docker build -t peluqueria-api .
docker run -p 8080:8080 --env-file .env peluqueria-api
```

En producción define `NODE_ENV=production` y el dominio del frontend en `CORS_ORIGINS` (también lo usa el
manifiesto de la PWA para saber la dirección de la app).
