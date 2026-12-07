import { disconnectPrisma } from "@akonta/db";
import { createApp } from "./app.js";

const port = Number(process.env.PORT ?? 4000);

const server = createApp().listen(port, () => {
  console.log(`akonta-api listening on http://localhost:${port}`);
});

function shutdown(signal: NodeJS.Signals): void {
  console.log(`${signal} received, shutting down`);
  server.close(() => {
    void disconnectPrisma().finally(() => process.exit(0));
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
