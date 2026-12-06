import cors from "cors";
import express, { type Express } from "express";

export function createApp(): Express {
  const app = express();

  app.use(cors({ origin: process.env.WEB_ORIGIN ?? "http://localhost:3000" }));
  app.use(express.json());

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "akonta-api" });
  });

  return app;
}
