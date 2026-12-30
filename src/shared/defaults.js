// Contenido inicial: se entrega mientras la base de datos no tenga un sitio guardado.
// Todo es editable desde el panel; esto solo sirve para que el sitio no arranque vacío.

const UNSPLASH = "https://images.unsplash.com/photo-";
const photo = (id) => `${UNSPLASH}${id}`;

export const SECTION_DEFAULT_PROPS = {
  hero: {
    navLabel: "",
    eyebrow: "Salón & barbería",
    title: "Tu mejor versión empieza aquí.",
    highlight: "",
    text: "Cortes de autor, colorimetría experta y rituales de navaja en el corazón de la ciudad.",
    ctaLabel: "Reservar cita",
    secondaryLabel: "Servicios",
    imageUrl: "",
    secondaryImageUrl: "",
    showStatus: true,
    badgeTitle: "",
    badgeText: "",
  },
  quickContact: { navLabel: "", showWhatsapp: true, showCall: true, showDirections: true },
  loyalty: { navLabel: "", eyebrow: "", title: "", text: "", ctaLabel: "Ver mi tarjeta" },
  services: {
    navLabel: "Servicios",
    eyebrow: "Carta esencial",
    title: "Servicios populares",
    text: "",
    ctaLabel: "Ver menú completo",
    onlyFeatured: true,
    cardStyle: "list",
    columns: 3,
    showFilters: false,
  },
  team: { navLabel: "Equipo", eyebrow: "Nuestros creadores", title: "Conoce al equipo", text: "" },
  gallery: { navLabel: "Galería", eyebrow: "Galería real", title: "Nuestro trabajo", text: "", ctaLabel: "Ver galería", limit: 4 },
  testimonials: { navLabel: "", eyebrow: "Opiniones reales", title: "Lo que dicen de nosotros", text: "", items: [] },
  steps: {
    navLabel: "",
    eyebrow: "Cómo reservar",
    title: "Tu cita en tres pasos",
    ctaLabel: "Reservar ahora",
    items: [
      { title: "Elige", text: "Escoge tus servicios: puedes juntar varios en la misma cita." },
      { title: "Agenda", text: "Selecciona un horario libre en tiempo real. Sin llamadas ni esperas." },
      { title: "Llega", text: "Te esperamos con tu bebida de cortesía. Cada visita suma a tu tarjeta." },
    ],
  },
  cta: {
    navLabel: "",
    eyebrow: "",
    title: "¿Tienes una foto de referencia?",
    text: "Nuestros barberos y estilistas adaptan cualquier estilo a la morfología de tu rostro.",
    ctaLabel: "Consultar asesoría sin costo",
  },
  visit: { navLabel: "Visítanos", eyebrow: "Encuéntranos", title: "Visítanos", text: "", imageUrl: "", showMap: true },
};

export const SERVICE_DEFAULTS = {
  name: "Nuevo servicio",
  price: 0,
  priceFrom: false,
  durationMin: 30,
  description: "",
  imageUrl: "",
  gallery: [],
  badge: "",
  includes: [],
  styles: [],
  staffIds: [],
  featured: false,
  active: true,
};

export const STAFF_DEFAULTS = {
  name: "Nuevo integrante",
  role: "",
  badge: "",
  photoUrl: "",
  bio: "",
  instagram: "",
  // Días que trabaja (0 = domingo). Vacío: todos los días que abre el negocio.
  days: [],
  // Horario propio dentro del horario del negocio. Vacío: el del negocio.
  from: "",
  to: "",
  bookable: true,
  showInTeam: true,
  active: true,
};

export const GALLERY_DEFAULTS = {
  imageUrl: "",
  beforeUrl: "",
  title: "",
  caption: "",
  tag: "",
  staffId: "",
  serviceId: "",
  featured: false,
};

const openDay = (day, from = "10:00", to = "20:00") => ({ day, open: true, from, to, breakFrom: "", breakTo: "" });

export const DEFAULT_SCHEDULE = {
  days: [
    { day: 0, open: true, from: "10:00", to: "15:00", breakFrom: "", breakTo: "" },
    { day: 1, open: false, from: "10:00", to: "20:00", breakFrom: "", breakTo: "" },
    openDay(2),
    openDay(3),
    openDay(4),
    openDay(5),
    openDay(6, "09:00", "18:00"),
  ],
  closedDates: [],
};

export const DEFAULT_BOOKING = {
  enabled: true,
  slotMinutes: 15,
  minNoticeMinutes: 60,
  maxDaysAhead: 30,
  cancelHours: 2,
  requireEmail: false,
  // true: la cita queda confirmada al reservar. false: el negocio la confirma desde el panel.
  autoConfirm: true,
  // true: el cliente elige con quién se atiende. false: se asigna solo (lo normal con 1 o 2 barberos).
  chooseStaff: false,
  allowAnyStaff: true,
  policy: "Puedes cancelar sin costo hasta 2 horas antes. Llega 5 minutos antes de tu cita.",
};

export const DEFAULT_LOYALTY = {
  enabled: true,
  title: "Club de lealtad",
  stampsRequired: 10,
  rewardText: "Tu siguiente corte es gratis",
  // Servicios que suman sello. Vacío: todos.
  serviceIds: [],
};

const createSection = (type, { id, props = {} }) => ({
  id,
  type,
  enabled: true,
  props: { ...structuredClone(SECTION_DEFAULT_PROPS[type]), ...props },
});

const service = (fields) => ({ ...structuredClone(SERVICE_DEFAULTS), ...fields });
const member = (fields) => ({ ...structuredClone(STAFF_DEFAULTS), ...fields });
const work = (fields) => ({ ...structuredClone(GALLERY_DEFAULTS), ...fields });

export const DEFAULT_SITE = {
  business: {
    name: "Navaja Studio",
    logoUrl: "",
    iconUrl: "",
    tagline: "Studio Barbershop",
    description: "Precisión milimétrica, diseño capilar contemporáneo y cuidado sensorial exclusivo para dama, caballero y niños.",
    whatsapp: "5210000000000",
    phone: "",
    email: "hola@tudominio.com",
    instagram: "",
    facebook: "",
    tiktok: "",
    address: "Colima 142, Roma Norte, Cuauhtémoc, CDMX",
    mapsUrl: "",
    amenities: ["Café de cortesía", "Wi-Fi", "Estacionamiento", "Pago con tarjeta"],
    currency: "MXN",
    locale: "es-MX",
    timeZone: "America/Mexico_City",
  },
  theme: {
    template: "atelier",
    colors: {
      background: "#f6f1ea",
      surface: "#ffffff",
      text: "#1c1b19",
      muted: "#6e6a63",
      primary: "#b8864b",
      primaryText: "#ffffff",
      accent: "#80551f",
      accentSoft: "#eadbc6",
      inverse: "#1c1b19",
      inverseText: "#f6f1ea",
    },
    fonts: { heading: "Epilogue", body: "Space Grotesk" },
    radius: "md",
    backgroundImageUrl: "",
  },
  schedule: structuredClone(DEFAULT_SCHEDULE),
  booking: structuredClone(DEFAULT_BOOKING),
  loyalty: structuredClone(DEFAULT_LOYALTY),
  layout: {
    sections: [
      createSection("hero", { id: "inicio", props: { imageUrl: photo("1599351431202-1e0f0137899a") } }),
      createSection("quickContact", { id: "contacto-rapido" }),
      createSection("loyalty", { id: "lealtad" }),
      createSection("services", { id: "servicios" }),
      createSection("team", { id: "equipo" }),
      createSection("gallery", { id: "galeria" }),
      createSection("testimonials", {
        id: "opiniones",
        props: {
          items: [
            { title: "Carlos R.", text: "El mejor degradado de la zona. Se tomaron el tiempo para analizar mi perfil y el acabado quedó impecable." },
            { title: "Mariana L.", text: "Mi balayage quedó exactamente como la foto. Atención de diez y el café delicioso." },
            { title: "Jorge P.", text: "Reservar desde el celular es facilísimo y siempre me atienden puntual." },
          ],
        },
      }),
      createSection("steps", { id: "como-reservar" }),
      createSection("cta", { id: "asesoria" }),
      createSection("visit", { id: "visitanos", props: { imageUrl: photo("1585747860715-2ba37e788b70") } }),
    ],
  },
  categories: [
    { id: "caballero", name: "Caballero" },
    { id: "dama", name: "Dama" },
    { id: "barba", name: "Barba & ritual" },
    { id: "color", name: "Color" },
    { id: "tratamientos", name: "Tratamientos" },
  ],
  services: [
    service({
      id: "fade",
      name: "Fade / Degradado",
      categoryId: "caballero",
      price: 280,
      durationMin: 45,
      description: "Técnica de corte milimétrico con máquina y desvanecido a piel rasurada, diseñado para armonizar con tu rostro.",
      imageUrl: photo("1622286342621-4bd786c2447c"),
      badge: "Más pedido",
      featured: true,
      includes: [
        { title: "Lavado capilar previo", text: "Con shampoo purificante mentolado" },
        { title: "Corte degradado personalizado", text: "Graduación Low, Mid o High" },
        { title: "Perfilado con navaja clásica", text: "Gel calmante y toalla tibia" },
        { title: "Peinado", text: "Fijación flexible con cera mate" },
      ],
      styles: [
        { name: "Low Fade", text: "Por encima de la oreja", imageUrl: photo("1622286342621-4bd786c2447c"), badge: "Sutil" },
        { name: "Mid Fade", text: "Equilibrio perfecto", imageUrl: photo("1567894340315-735d7c361db0"), badge: "Popular" },
        { name: "High Fade", text: "Contraste marcado", imageUrl: photo("1599351431202-1e0f0137899a"), badge: "Audaz" },
      ],
    }),
    service({
      id: "corte-caballero",
      name: "Corte de caballero",
      categoryId: "caballero",
      price: 250,
      durationMin: 40,
      description: "Asesoría de visagismo, corte a tijera o máquina, lavado y peinado.",
      imageUrl: photo("1567894340315-735d7c361db0"),
      featured: true,
    }),
    service({
      id: "corte-dama",
      name: "Corte de dama",
      categoryId: "dama",
      price: 380,
      durationMin: 50,
      description: "Diagnóstico capilar personalizado, corte de autor y brushing.",
      imageUrl: photo("1562322140-8baeececf3df"),
      featured: true,
    }),
    service({
      id: "barba",
      name: "Arreglo de barba",
      categoryId: "barba",
      price: 180,
      durationMin: 30,
      description: "Ritual tradicional con doble toalla caliente, perfilado a navaja y aceites.",
      imageUrl: photo("1596728325488-58c87691e9af"),
      featured: true,
    }),
    service({
      id: "corte-barba",
      name: "Corte + barba",
      categoryId: "barba",
      price: 400,
      durationMin: 70,
      description: "El combo completo: corte a tu medida y ritual de barba con toalla caliente.",
      imageUrl: photo("1605497788044-5a32c7078486"),
      badge: "Combo",
    }),
    service({
      id: "balayage",
      name: "Balayage & color",
      categoryId: "color",
      price: 1450,
      priceFrom: true,
      durationMin: 150,
      description: "Diseño a mano alzada, matiz de brillo y tratamiento protector del color.",
      imageUrl: photo("1522337360788-8b13dee7a37e"),
      featured: true,
    }),
    service({
      id: "keratina",
      name: "Tratamiento de keratina",
      categoryId: "tratamientos",
      price: 850,
      priceFrom: true,
      durationMin: 105,
      description: "Reconstrucción intensiva antifrizz para un cabello liso, suave y con brillo.",
      imageUrl: photo("1634449571010-02389ed0f9b0"),
    }),
    service({
      id: "brushing",
      name: "Lavado y brushing",
      categoryId: "dama",
      price: 220,
      durationMin: 40,
      description: "Lavado con masaje relajante y peinado con secadora y cepillo.",
      imageUrl: photo("1580618672591-eb180b1a973f"),
    }),
  ],
  staff: [
    member({ id: "carlos", name: "Carlos M.", role: "Barbero master", badge: "Master", photoUrl: photo("1507003211169-0a1dd7228f2d"), bio: "15 años perfeccionando degradados y rituales de navaja." }),
    member({ id: "ana", name: "Ana Laura", role: "Colorista senior", badge: "Colorista", photoUrl: photo("1494790108377-be9c29b29330"), bio: "Especialista en balayage, rubios y corrección de color." }),
    member({ id: "sofia", name: "Sofía R.", role: "Estilista editorial", badge: "Estilista", photoUrl: photo("1438761681033-6461ffad8d80"), bio: "Cortes de autor y peinados para eventos." }),
    member({ id: "diego", name: "Diego T.", role: "Barba & navaja", badge: "Barber", photoUrl: photo("1472099645785-5658abf4ff4e"), bio: "Arreglos de barba clásicos y cortes con tijera." }),
  ],
  gallery: [
    work({ id: "g-fade", imageUrl: photo("1622286342621-4bd786c2447c"), title: "Skin Fade", tag: "Caballero", staffId: "carlos", serviceId: "fade", featured: true }),
    work({ id: "g-color", imageUrl: photo("1522337360788-8b13dee7a37e"), title: "Balayage miel", tag: "Color", staffId: "ana", serviceId: "balayage", featured: true }),
    work({ id: "g-crop", imageUrl: photo("1567894340315-735d7c361db0"), title: "Crop texturizado", tag: "Caballero", staffId: "diego", serviceId: "corte-caballero", featured: true }),
    work({ id: "g-beard", imageUrl: photo("1596728325488-58c87691e9af"), title: "Beard craft", tag: "Barba", staffId: "diego", serviceId: "barba", featured: true }),
    work({ id: "g-dama", imageUrl: photo("1562322140-8baeececf3df"), title: "Bob con movimiento", tag: "Dama", staffId: "sofia", serviceId: "corte-dama" }),
    work({ id: "g-curls", imageUrl: photo("1519699047748-de8e457a634e"), title: "Rizos definidos", tag: "Dama", staffId: "sofia" }),
    work({ id: "g-razor", imageUrl: photo("1599351431202-1e0f0137899a"), title: "Perfilado a navaja", tag: "Barba", staffId: "carlos", serviceId: "fade" }),
    work({ id: "g-ritual", imageUrl: photo("1634449571010-02389ed0f9b0"), title: "Ritual de keratina", tag: "Tratamientos", staffId: "ana", serviceId: "keratina" }),
  ],
};
