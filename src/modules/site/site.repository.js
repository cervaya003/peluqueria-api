// Único módulo que conoce las colecciones del sitio.
const SETTINGS_ID = "site";
const COLLECTIONS = Object.freeze({ SETTINGS: "settings", CATEGORIES: "categories", SERVICES: "services", STAFF: "staff", GALLERY: "gallery" });
// Lo que vive en el documento de configuración (lo demás son colecciones ordenadas).
const SETTINGS_KEYS = ["business", "theme", "layout", "schedule", "booking", "loyalty"];

// El sitio publicado se consulta en casi todas las acciones (horarios, citas, sellos) y cambia muy poco: se
// guarda unos segundos en memoria. Al publicar se borra; el tope cubre a otras instancias del servidor.
const CACHE_MS = 15_000;
const publishedCache = new WeakMap(); // db → { promise, expiresAt }

const toClient = ({ _id, order, ...fields }) => ({ id: _id, ...fields });
const toDocument = ({ id, ...fields }, order) => ({ _id: id, ...fields, order });

export function createSiteRepository({ client, db }) {
  const settings = db.collection(COLLECTIONS.SETTINGS);
  const categories = db.collection(COLLECTIONS.CATEGORIES);
  const services = db.collection(COLLECTIONS.SERVICES);
  const staff = db.collection(COLLECTIONS.STAFF);
  const gallery = db.collection(COLLECTIONS.GALLERY);

  async function replaceCollection(collection, items, session) {
    const docs = items.map(toDocument);
    await collection.deleteMany({ _id: { $nin: docs.map((doc) => doc._id) } }, { session });
    if (!docs.length) return;

    await collection.bulkWrite(
      docs.map((doc) => ({ replaceOne: { filter: { _id: doc._id }, replacement: doc, upsert: true } })),
      { session, ordered: false },
    );
  }

  return {
    async ensureIndexes() {
      await Promise.all([
        categories.createIndex({ order: 1 }),
        services.createIndex({ active: 1, order: 1 }),
        staff.createIndex({ active: 1, order: 1 }),
        gallery.createIndex({ order: 1 }),
      ]);
    },

    async find({ includeHidden }) {
      const visible = includeHidden ? {} : { active: true };
      const [settingsDoc, categoryDocs, serviceDocs, staffDocs, galleryDocs] = await Promise.all([
        settings.findOne({ _id: SETTINGS_ID }),
        categories.find().sort({ order: 1 }).toArray(),
        services.find(visible).sort({ order: 1 }).toArray(),
        staff.find(visible).sort({ order: 1 }).toArray(),
        gallery.find().sort({ order: 1 }).toArray(),
      ]);
      if (!settingsDoc) return null;

      return {
        ...Object.fromEntries(SETTINGS_KEYS.map((key) => [key, settingsDoc[key]])),
        categories: categoryDocs.map(toClient),
        services: serviceDocs.map(toClient),
        staff: staffDocs.map(toClient),
        gallery: galleryDocs.map(toClient),
      };
    },

    /** Sitio publicado (sin ocultos), con memoria de unos segundos. Solo para leer: no modificar lo que devuelve. */
    findPublished() {
      const saved = publishedCache.get(db);
      if (saved && saved.expiresAt > Date.now()) return saved.promise;
      const entry = { promise: this.find({ includeHidden: false }), expiresAt: Date.now() + CACHE_MS };
      publishedCache.set(db, entry);
      entry.promise.catch(() => publishedCache.get(db) === entry && publishedCache.delete(db));
      return entry.promise;
    },

    /** Guarda todo en una transacción: o se publica completo, o no se publica nada. */
    async replaceAll(site) {
      const session = client.startSession();
      try {
        await session.withTransaction(async () => {
          await settings.replaceOne(
            { _id: SETTINGS_ID },
            { ...Object.fromEntries(SETTINGS_KEYS.map((key) => [key, site[key]])), updatedAt: new Date() },
            { upsert: true, session },
          );
          await replaceCollection(categories, site.categories, session);
          await replaceCollection(services, site.services, session);
          await replaceCollection(staff, site.staff, session);
          await replaceCollection(gallery, site.gallery, session);
        });
      } finally {
        publishedCache.delete(db);
        await session.endSession();
      }
    },
  };
}
