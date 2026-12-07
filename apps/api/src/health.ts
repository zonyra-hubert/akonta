import { getPrisma } from "@akonta/db";

export type DatabaseStatus = "up" | "down";

/** Resolves when the database answers, rejects otherwise. Injected so tests can fake it. */
export type DatabaseCheck = () => Promise<void>;

const DEFAULT_TIMEOUT_MS = 2_000;

/** Pings PostgreSQL through the shared Prisma client. */
export const pingDatabase: DatabaseCheck = async () => {
  await getPrisma().$queryRaw`SELECT 1`;
};

/**
 * Runs a database check bounded by a timeout so a hung connection cannot stall /health.
 * Never throws: any failure, including a missing DATABASE_URL, reports "down".
 */
export async function checkDatabase(
  check: DatabaseCheck = pingDatabase,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<DatabaseStatus> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("database check timed out")), timeoutMs);
  });
  try {
    await Promise.race([check(), timeout]);
    return "up";
  } catch {
    return "down";
  } finally {
    clearTimeout(timer);
  }
}
