import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import pg from "pg";

/**
 * Helpers for the opt-in PostgreSQL tests. They only run when TEST_DATABASE_URL is set,
 * and that database's `public` schema is DROPPED and rebuilt from the migrations, so never
 * point it at real data.
 */

const MIGRATIONS_DIR = fileURLToPath(new URL("../../../../packages/db/prisma/migrations", import.meta.url));

/**
 * Integration suites in different packages share TEST_DATABASE_URL and Turbo runs them in
 * parallel, so each holds this session-level advisory lock from reset to teardown (same id in
 * every package) and they never rebuild the schema under each other.
 */
const TEST_DATABASE_LOCK = 727_274;

async function resetDatabase(client: pg.Client): Promise<void> {
  await client.query("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
  const migrations = (await readdir(MIGRATIONS_DIR, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  for (const name of migrations) {
    await client.query(await readFile(`${MIGRATIONS_DIR}/${name}/migration.sql`, "utf8"));
  }
}

/** Takes the shared lock and rebuilds the schema. Close the returned client to release it. */
export async function claimTestDatabase(url: string): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [TEST_DATABASE_LOCK]);
    await resetDatabase(client);
    return client;
  } catch (error) {
    await client.end();
    throw error;
  }
}
