import { deriveServiceTokenKey } from "@akonta/service-auth";
import { z } from "zod";

/**
 * Environment variables the API needs, validated once at startup so a missing secret fails
 * the boot with a clear message rather than the first request that needs it.
 */
const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  WEB_ORIGIN: z.url().default("http://localhost:3000"),
  AUTH_SECRET: z.string().min(16, "AUTH_SECRET must be set (openssl rand -base64 32)"),
  // Read by @akonta/db's getPrisma(); checked here so a missing URL fails the boot.
  DATABASE_URL: z.string().min(1, "DATABASE_URL must point at PostgreSQL"),
});

export interface ApiConfig {
  readonly port: number;
  /** The web app's origin: allowed by CORS. */
  readonly webOrigin: string;
  /** HMAC key for verifying service tokens from the web app. */
  readonly serviceTokenKey: Uint8Array;
}

/** @throws Error listing every invalid variable. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid API environment:\n${z.prettifyError(parsed.error)}`);
  }
  const { PORT, WEB_ORIGIN, AUTH_SECRET } = parsed.data;
  return {
    port: PORT,
    webOrigin: WEB_ORIGIN.replace(/\/+$/, ""),
    serviceTokenKey: deriveServiceTokenKey(AUTH_SECRET),
  };
}
