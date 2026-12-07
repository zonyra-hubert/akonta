import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/client.js";

/**
 * Creates a new Prisma client backed by the `pg` driver adapter.
 *
 * Prefer {@link getPrisma} in application code; call this directly only when you need
 * an isolated client (for example a test pointed at a throwaway database).
 *
 * @throws if no connection string is given and DATABASE_URL is not set.
 */
export function createPrismaClient(databaseUrl = process.env.DATABASE_URL): PrismaClient {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not set. Copy .env.example to .env and point it at PostgreSQL.");
  }
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
}

// Cached on globalThis so Next.js dev hot reloads and tsx watch restarts reuse one
// connection pool instead of opening a new one per reload.
const globalForPrisma = globalThis as typeof globalThis & { akontaPrisma?: PrismaClient };

/**
 * Returns the process-wide Prisma client, creating it on first use.
 *
 * Creation is lazy so that importing `@akonta/db` (for types or enums) never requires
 * a database URL, which keeps `next build` and type-only imports working without one.
 */
export function getPrisma(): PrismaClient {
  globalForPrisma.akontaPrisma ??= createPrismaClient();
  return globalForPrisma.akontaPrisma;
}

/** Closes the shared client's pool, if one was created. Call on graceful shutdown. */
export async function disconnectPrisma(): Promise<void> {
  const client = globalForPrisma.akontaPrisma;
  if (!client) return;
  globalForPrisma.akontaPrisma = undefined;
  await client.$disconnect();
}
