import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import pg from "pg";

const MIGRATIONS_DIR = fileURLToPath(new URL("../../packages/db/prisma/migrations", import.meta.url));

/**
 * Refuses any database whose name does not say it is disposable, since the run drops its
 * schema. A mistyped E2E_DATABASE_URL pointing at real books fails here, before anything is lost.
 *
 * @throws Error when the database name contains neither "e2e" nor "test".
 */
export function assertThrowawayDatabase(url: string): void {
  const name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
  if (!/e2e|test/i.test(name)) {
    throw new Error(
      `Refusing to reset database "${name}": the e2e run wipes it. Use a database whose name contains "e2e" or "test" (E2E_DATABASE_URL).`,
    );
  }
}

/** A Prisma database URL without its `schema` parameter, which pg does not understand. */
export function pgConnectionString(url: string): string {
  const parsed = new URL(url);
  parsed.searchParams.delete("schema");
  return parsed.toString();
}

/** The migration folders, oldest first, as Prisma applies them. */
export async function migrationNames(): Promise<string[]> {
  return (await readdir(MIGRATIONS_DIR, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

/**
 * Drops the `public` schema and rebuilds it from every migration, so each run starts from empty
 * books with the schema production has.
 */
export async function resetDatabase(url: string): Promise<void> {
  assertThrowawayDatabase(url);
  const client = new pg.Client({ connectionString: pgConnectionString(url) });
  await client.connect();
  try {
    await client.query("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    for (const name of await migrationNames()) {
      await client.query(await readFile(`${MIGRATIONS_DIR}/${name}/migration.sql`, "utf8"));
    }
  } finally {
    await client.end();
  }
}
