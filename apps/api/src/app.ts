import cors from "cors";
import express, { type Express } from "express";
import { checkDatabase, pingDatabase, type DatabaseCheck } from "./health.js";
import { errorHandler, notFoundHandler } from "./http/errors.js";
import { createV1Router, type V1Dependencies } from "./routes/v1.js";
import { createWebhooksRouter, type WebhookDependencies } from "./routes/webhooks.js";

export interface AppOptions {
  /** Overrides the database ping used by /health (handy in tests). */
  databaseCheck?: DatabaseCheck;
  /** Origin allowed by CORS. Defaults to WEB_ORIGIN or the local web app. */
  webOrigin?: string;
  /** Mounts the authenticated /v1 API. Omit to serve /health only. */
  v1?: V1Dependencies;
  /** Mounts the signed, unauthenticated /webhooks endpoints. */
  webhooks?: WebhookDependencies;
}

export function createApp({
  databaseCheck = pingDatabase,
  webOrigin = process.env.WEB_ORIGIN ?? "http://localhost:3000",
  v1,
  webhooks,
}: AppOptions = {}): Express {
  const app = express();

  app.disable("x-powered-by");
  // Before the JSON parser and CORS: webhooks need their raw bodies and come from servers.
  if (webhooks) app.use("/webhooks", createWebhooksRouter(webhooks));

  app.use(cors({ origin: webOrigin }));
  app.use(express.json({ limit: "100kb" }));

  app.get("/health", async (_req, res) => {
    const database = await checkDatabase(databaseCheck);
    const healthy = database === "up";
    res.status(healthy ? 200 : 503).json({
      status: healthy ? "ok" : "degraded",
      service: "akonta-api",
      database,
    });
  });

  if (v1) app.use("/v1", createV1Router(v1));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
