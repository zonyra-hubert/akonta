import { describe, expect, it } from "vitest";
import { assertThrowawayDatabase, migrationNames, pgConnectionString } from "./database.js";

describe("assertThrowawayDatabase", () => {
  it("allows databases named as disposable", () => {
    expect(() => assertThrowawayDatabase("postgresql://akonta:akonta@localhost:5432/akonta_e2e")).not.toThrow();
    expect(() => assertThrowawayDatabase("postgresql://u:p@db:5432/akonta_test?schema=public")).not.toThrow();
  });

  it("refuses anything that could be real books", () => {
    expect(() => assertThrowawayDatabase("postgresql://akonta:akonta@localhost:5432/akonta")).toThrow(
      /Refusing to reset database "akonta"/,
    );
    // The host or user saying "test" is not enough: only the database name counts.
    expect(() => assertThrowawayDatabase("postgresql://test:test@test-host:5432/production")).toThrow(/production/);
  });
});

describe("pgConnectionString", () => {
  it("drops Prisma's schema parameter and keeps the rest", () => {
    expect(pgConnectionString("postgresql://u:p@localhost:5432/akonta_e2e?schema=public")).toBe(
      "postgresql://u:p@localhost:5432/akonta_e2e",
    );
    expect(pgConnectionString("postgresql://u:p@localhost/akonta_e2e?schema=public&sslmode=require")).toBe(
      "postgresql://u:p@localhost/akonta_e2e?sslmode=require",
    );
  });
});

describe("migrationNames", () => {
  it("lists every migration, oldest first", async () => {
    const names = await migrationNames();
    expect(names[0]).toBe("20261207190000_init");
    expect(names).toEqual([...names].sort());
    expect(names).not.toContain("migration_lock.toml");
  });
});
