/**
 * Runs the Prisma-backed auth and onboarding stores against real PostgreSQL, covering
 * what fakes cannot: the transaction, the unique indexes and the email CHECK constraint.
 *
 * Skipped unless TEST_DATABASE_URL is set. That database's `public` schema is DROPPED and
 * rebuilt from the migrations on every run, so never point it at real data.
 */
import { DEFAULT_CHART_OF_ACCOUNTS, createPrismaClient, type PrismaClient } from "@akonta/db";
import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaUserStore } from "@/lib/auth/prisma-user-store";
import { EmailTakenError, authenticate, registerUser } from "@/lib/auth/users";
import { claimTestDatabase } from "@/lib/testing/database";
import { AlreadyOnboardedError, OwnerNotFoundError, onboardBusiness } from "./onboarding";
import { PrismaOnboardingStore } from "./prisma-onboarding-store";

const databaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)("auth and onboarding stores (PostgreSQL)", () => {
  let lock: pg.Client | undefined;
  let db: PrismaClient;
  let users: PrismaUserStore;
  let onboarding: PrismaOnboardingStore;

  beforeAll(async () => {
    lock = await claimTestDatabase(databaseUrl!);
    db = createPrismaClient(databaseUrl);
    users = new PrismaUserStore(db);
    onboarding = new PrismaOnboardingStore(db);
  }, 60_000);

  afterAll(async () => {
    await db?.$disconnect();
    await lock?.end();
  });

  beforeEach(async () => {
    await db.user.deleteMany();
    await db.account.deleteMany();
    await db.business.deleteMany();
  });

  const ama = { name: "Ama Mensah", email: "ama@example.com", password: "akwaaba-2026" };

  it("registers and authenticates a user", async () => {
    const user = await registerUser(users, ama);
    await expect(authenticate(users, { email: ama.email, password: ama.password })).resolves.toEqual(user);
    await expect(authenticate(users, { email: ama.email, password: "wrong-password" })).resolves.toBeNull();
  });

  it("maps a duplicate email at the unique index to EmailTakenError", async () => {
    await registerUser(users, ama);
    await expect(users.create({ email: ama.email, name: "Copy", passwordHash: "x" })).rejects.toBeInstanceOf(
      EmailTakenError,
    );
  });

  it("refuses to store an email that is not lower-case", async () => {
    await expect(users.create({ email: "Ama@Example.com", name: "Ama", passwordHash: "x" })).rejects.toThrow(
      /users_email_lowercase/,
    );
  });

  it("creates the business, its full chart of accounts and the owner link", async () => {
    const owner = await registerUser(users, ama);
    const business = await onboardBusiness(onboarding, owner, { name: "Ama's Kitchen" });

    const accounts = await db.account.findMany({ where: { businessId: business.id } });
    expect(accounts.map((a) => a.code).sort()).toEqual(DEFAULT_CHART_OF_ACCOUNTS.map((a) => a.code).sort());
    expect((await users.findById(owner.id))?.businessId).toBe(business.id);
  });

  it("allows exactly one business when two onboarding requests race", async () => {
    const owner = await registerUser(users, ama);
    const results = await Promise.allSettled([
      onboardBusiness(onboarding, owner, { name: "First Shop" }),
      onboardBusiness(onboarding, owner, { name: "Second Shop" }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(AlreadyOnboardedError);

    // The loser's business and accounts were rolled back.
    expect(await db.business.count()).toBe(1);
    expect(await db.account.count()).toBe(DEFAULT_CHART_OF_ACCOUNTS.length);
  });

  it("rolls everything back when the owner does not exist", async () => {
    await expect(
      onboarding.createBusinessForOwner({ ownerId: "missing", name: "Ghost Shop", currency: "GHS" }),
    ).rejects.toBeInstanceOf(OwnerNotFoundError);
    expect(await db.business.count()).toBe(0);
  });
});
