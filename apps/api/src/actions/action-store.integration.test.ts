/**
 * The agent action store against real PostgreSQL: the conditional update that makes approval
 * at-most-once, expiry, tenant isolation and the table's CHECK constraints.
 *
 * Skipped unless TEST_DATABASE_URL is set (see src/testing/database.ts).
 */
import { AgentActionStatus, createPrismaClient, type PrismaClient } from "@akonta/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { claimTestDatabase } from "../testing/database.js";
import { PrismaActionStore } from "./action-store.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const AT = new Date("2026-12-22T10:00:00.000Z");
const EXPIRES = new Date("2026-12-22T10:15:00.000Z");
const invoice = {
  kind: "create_invoice",
  params: { customerId: "cus_1", amountPesewas: 25_000, description: null, dueDate: "2026-12-29" },
  summary: "Invoice Kofi Boateng GHS 250.00, due 29 Dec 2026",
} as const;

describe.skipIf(!databaseUrl)("PrismaActionStore (PostgreSQL)", () => {
  let lock: pg.Client | undefined;
  let db: PrismaClient;
  let store: PrismaActionStore;

  beforeAll(async () => {
    lock = await claimTestDatabase(databaseUrl!);
    db = createPrismaClient(databaseUrl);
    store = new PrismaActionStore(db);
    await db.business.createMany({ data: [{ id: "biz_a", name: "Ama's Kitchen" }, { id: "biz_b", name: "Kofi's Fabrics" }] });
  });

  afterAll(async () => {
    await db?.$disconnect();
    await lock?.end();
  });

  it("stores and reads back a proposal as it was made", async () => {
    const { id } = await store.create("biz_a", invoice, EXPIRES);
    expect(await store.find("biz_a", id)).toMatchObject({
      kind: "create_invoice",
      params: invoice.params,
      summary: invoice.summary,
      status: AgentActionStatus.PENDING,
      expiresAt: EXPIRES,
      decidedAt: null,
    });
  });

  it("lets exactly one of many concurrent approvals win", async () => {
    const { id } = await store.create("biz_a", invoice, EXPIRES);
    const results = await Promise.all(Array.from({ length: 8 }, () => store.decide("biz_a", id, "APPROVED", AT)));
    expect(results.filter((result) => result !== null)).toHaveLength(1);
    expect(await store.find("biz_a", id)).toMatchObject({ status: AgentActionStatus.APPROVED, decidedAt: AT });
  });

  it("refuses to approve once expired, and lets an approve and a decline race to one outcome", async () => {
    const expired = await store.create("biz_a", invoice, EXPIRES);
    expect(await store.decide("biz_a", expired.id, "APPROVED", EXPIRES)).toBeNull();

    const raced = await store.create("biz_a", invoice, EXPIRES);
    const [approved, declined] = await Promise.all([
      store.decide("biz_a", raced.id, "APPROVED", AT),
      store.decide("biz_a", raced.id, "DECLINED", AT),
    ]);
    expect([approved, declined].filter((result) => result !== null)).toHaveLength(1);
  });

  it("keeps businesses apart", async () => {
    const { id } = await store.create("biz_a", invoice, EXPIRES);
    expect(await store.find("biz_b", id)).toBeNull();
    expect(await store.decide("biz_b", id, "APPROVED", AT)).toBeNull();
    await store.complete("biz_b", id, { status: "FAILED", failureReason: "no" }, AT);
    expect((await store.find("biz_a", id))?.status).toBe(AgentActionStatus.PENDING);
  });

  it("records the result of an approved action once", async () => {
    const { id } = await store.create("biz_a", invoice, EXPIRES);
    await store.decide("biz_a", id, "APPROVED", AT);
    await store.complete("biz_a", id, { status: "EXECUTED", result: { invoiceId: "inv_1", number: "INV-0001" } }, AT);
    await store.complete("biz_a", id, { status: "FAILED", failureReason: "late" }, AT);
    expect(await store.find("biz_a", id)).toMatchObject({
      status: AgentActionStatus.EXECUTED,
      result: { invoiceId: "inv_1", number: "INV-0001" },
      completedAt: AT,
      failureReason: null,
    });
  });

  it("is backed by CHECK constraints the code cannot dodge", async () => {
    const { id } = await store.create("biz_a", invoice, EXPIRES);
    await expect(db.agentAction.update({ where: { id }, data: { status: AgentActionStatus.DECLINED } })).rejects.toThrow(
      /agent_actions_decided_at_matches_status/,
    );
    await expect(
      db.agentAction.update({ where: { id }, data: { status: AgentActionStatus.FAILED, decidedAt: AT, completedAt: AT } }),
    ).rejects.toThrow(/agent_actions_failure_reason_matches_status/);
    await expect(store.create("biz_a", { ...invoice, summary: "   " }, EXPIRES)).rejects.toThrow(/agent_actions_summary_present/);
  });
});
