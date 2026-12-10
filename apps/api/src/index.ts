import { disconnectPrisma, getPrisma } from "@akonta/db";
import { createApp } from "./app.js";
import { PrismaUserLookup } from "./auth/prisma-user-lookup.js";
import { loadConfig } from "./config.js";

const config = loadConfig();
const db = getPrisma();

const app = createApp({
  webOrigin: config.webOrigin,
  v1: {
    serviceTokenKey: config.serviceTokenKey,
    users: new PrismaUserLookup(db),
  },
});

const server = app.listen(config.port, () => {
  console.log(`akonta-api listening on http://localhost:${config.port}`);
});

function shutdown(signal: NodeJS.Signals): void {
  console.log(`${signal} received, shutting down`);
  server.close(() => {
    void disconnectPrisma().finally(() => process.exit(0));
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
