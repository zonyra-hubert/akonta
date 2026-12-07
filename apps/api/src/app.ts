import cors from "cors";
import express, { type Express } from "express";
import { checkDatabase, pingDatabase, type DatabaseCheck } from "./health.js";

export interface AppOptions {
  /** Overrides the database ping used by /health (handy in tests). */
  databaseCheck?: DatabaseCheck;
}

export function createApp({ databaseCheck = pingDatabase }: AppOptions = {}): Express {
  const app = express();

  app.use(cors({ origin: process.env.WEB_ORIGIN ?? "http://localhost:3000" }));
  app.use(express.json());

  app.get("/health", async (_req, res) => {
    const database = await checkDatabase(databaseCheck);
    const healthy = database === "up";
    res.status(healthy ? 200 : 503).json({
      status: healthy ? "ok" : "degraded",
      service: "akonta-api",
      database,
    });
  });

  return app;
}
