// Levanta el API con un MongoDB temporal en memoria: sirve para probar todo sin MongoDB Atlas.
// Uso: pnpm dev:memory   (los datos se borran al detenerlo)
// La contraseña del panel es la de ADMIN_PASSWORD_HASH del .env o, si no hay .env, «admin12345».
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { hashPassword } from "../src/lib/password.js";

const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
process.env.MONGODB_URI = replSet.getUri();
process.env.MONGODB_DB_NAME ??= "peluqueria_local";
process.env.JWT_SECRET ??= "desarrollo-local-".padEnd(48, "x");
process.env.CORS_ORIGINS ??= "http://localhost:5173,http://localhost:4173";
if (!process.env.ADMIN_PASSWORD_HASH) {
  process.env.ADMIN_PASSWORD_HASH = await hashPassword("admin12345");
  console.log("Contraseña del panel: admin12345");
}

const stop = async () => {
  await replSet.stop();
  process.exit(0);
};
process.once("SIGINT", stop);
process.once("SIGTERM", stop);

await import("../src/server.js");
