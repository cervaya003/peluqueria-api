import { httpError } from "../../lib/httpError.js";
import { toMinutes } from "../../lib/time.js";
import { LIMITS, WEEKDAYS } from "../../shared/catalog.js";
import { DEFAULT_BOOKING, DEFAULT_LOYALTY, DEFAULT_SCHEDULE, DEFAULT_SITE, STAFF_DEFAULTS } from "../../shared/defaults.js";

/** Antes el ojo del panel apagaba a la persona por completo (`active`); ahora solo la oculta de la página
 * (`showInTeam`) y «Recibe citas» va aparte. Quien estaba apagada queda oculta y sin recibir citas. */
function withStaffDefaults(member) {
  const full = { ...STAFF_DEFAULTS, ...member };
  return full.active === false ? { ...full, active: true, showInTeam: false, bookable: false } : full;
}

/** Rellena lo que falte (sitios guardados con una versión anterior) para que el frontend siempre reciba todo. */
export function withDefaults(site) {
  const staff = (site.staff ?? []).map(withStaffDefaults);
  return {
    ...site,
    schedule: site.schedule?.days?.length === 7 ? site.schedule : structuredClone(DEFAULT_SCHEDULE),
    // El cliente elige barbero si (y solo si) alguien del equipo recibe citas; si no, las citas son del negocio.
    booking: { ...DEFAULT_BOOKING, ...site.booking, chooseStaff: staff.some((member) => member.active !== false && member.bookable !== false) },
    loyalty: { ...DEFAULT_LOYALTY, ...site.loyalty },
    staff,
    gallery: site.gallery ?? [],
  };
}

const onlyVisible = (site) => ({
  ...site,
  services: site.services.filter((service) => service.active),
  staff: site.staff.filter((member) => member.active),
});

function findDuplicate(items) {
  const seen = new Set();
  return items.find(({ id }) => (seen.has(id) ? true : (seen.add(id), false)));
}

function assertSchedule({ days, closedDates = [] }) {
  const seen = new Set(days.map((day) => day.day));
  if (seen.size !== 7) throw httpError(400, "El horario debe tener los 7 días de la semana, una sola vez cada uno");
  for (const day of days.filter((item) => item.open)) {
    const label = WEEKDAYS[day.day];
    const from = toMinutes(day.from);
    const to = toMinutes(day.to);
    if (from >= to) throw httpError(400, `El ${label.toLowerCase()} la hora de cierre debe ser después de la de apertura`);
    if (Boolean(day.breakFrom) !== Boolean(day.breakTo)) throw httpError(400, `El descanso del ${label.toLowerCase()} necesita hora de inicio y de fin`);
    if (day.breakFrom) {
      const breakFrom = toMinutes(day.breakFrom);
      const breakTo = toMinutes(day.breakTo);
      if (!(breakFrom > from && breakTo < to && breakFrom < breakTo)) throw httpError(400, `El descanso del ${label.toLowerCase()} debe quedar dentro del horario`);
    }
  }
  const dates = closedDates.map((item) => item.date);
  const repeated = dates.find((date, index) => dates.indexOf(date) !== index);
  if (repeated) throw httpError(400, `El día cerrado ${repeated} está repetido`);
}

// Reglas que JSON Schema no puede expresar: unicidad y referencias entre colecciones.
function assertConsistent(site) {
  for (const [label, list] of [
    ["sección", site.layout.sections],
    ["categoría", site.categories],
    ["servicio", site.services],
    ["persona del equipo", site.staff],
    ["foto de la galería", site.gallery],
  ]) {
    const duplicate = findDuplicate(list);
    if (duplicate) throw httpError(400, `Hay más de una ${label} con el id "${duplicate.id}"`);
  }

  const categoryIds = new Set(site.categories.map((category) => category.id));
  const orphan = site.services.find((service) => !categoryIds.has(service.categoryId));
  if (orphan) throw httpError(400, `El servicio "${orphan.name}" no tiene una categoría válida`);

  const staffIds = new Set(site.staff.map((member) => member.id));
  const serviceIds = new Set(site.services.map((service) => service.id));
  for (const service of site.services) {
    const unknown = service.staffIds.find((id) => !staffIds.has(id));
    if (unknown) throw httpError(400, `«${service.name}» está asignado a alguien que ya no está en el equipo. Revisa «Quién lo realiza».`);
    if (service.durationMin % 5 !== 0) throw httpError(400, `La duración de «${service.name}» debe ser múltiplo de 5 minutos`);
  }
  for (const item of site.gallery) {
    if (item.staffId && !staffIds.has(item.staffId)) throw httpError(400, `Una foto de la galería está ligada a alguien que ya no está en el equipo`);
    if (item.serviceId && !serviceIds.has(item.serviceId)) throw httpError(400, `Una foto de la galería está ligada a un servicio que ya no existe`);
  }
  const unknownLoyalty = (site.loyalty?.serviceIds ?? []).find((id) => !serviceIds.has(id));
  if (unknownLoyalty) throw httpError(400, "La tarjeta de lealtad cuenta un servicio que ya no existe. Revísala en Negocio → Lealtad.");

  for (const member of site.staff) {
    if (Boolean(member.from) !== Boolean(member.to)) throw httpError(400, `El horario propio de «${member.name}» necesita entrada y salida (o déjalo vacío)`);
    if (member.from && toMinutes(member.from) >= toMinutes(member.to)) throw httpError(400, `La salida de «${member.name}» debe ser después de su entrada`);
  }

  assertSchedule(site.schedule);

  const featuredCount = site.services.filter((service) => service.featured).length;
  if (featuredCount > LIMITS.FEATURED_SERVICES) {
    throw httpError(400, `Solo puedes tener ${LIMITS.FEATURED_SERVICES} servicios destacados (tienes ${featuredCount})`);
  }

}

export function createSiteService(repository) {
  return {
    async getPublicSite() {
      return onlyVisible(withDefaults((await repository.find({ includeHidden: false })) ?? DEFAULT_SITE));
    },

    async getAdminSite() {
      return withDefaults((await repository.find({ includeHidden: true })) ?? DEFAULT_SITE);
    },

    async saveSite(site) {
      assertConsistent(site);
      await repository.replaceAll(site);
      return this.getAdminSite();
    },
  };
}
