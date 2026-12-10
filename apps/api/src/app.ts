import cors from "cors";
import express, { type Express } from "express";
import { checkDatabase, pingDatabase, type DatabaseCheck } from "./health.js";
import { errorHandler, notFoundHandler } from "./http/errors.js";
import { createV1Router, type V1Dependencies } from "./routes/v1.js";

export interface AppOptions {
  /** Overrides the database ping used by /health (handy in tests). */
  databaseCheck?: DatabaseCheck;
  /** Origin allowed by CORS. Defaults to WEB_ORIGIN or the local web app. */
  webOrigin?: string;
  /** Mounts the authenticated /v1 API. Omit to serve /health only. */
  v1?: V1Dependencies;
}

export function createApp({
  databaseCheck = pingDatabase,
  webOrigin = process.env.WEB_ORIGIN ?? "http://localhost:3000",
  v1,
}: AppOptions = {}): Express {
  const app = express();

  app.disable("x-powered-by");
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
