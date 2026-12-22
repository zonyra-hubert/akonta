import { AgentActionStatus } from "@akonta/db";
import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { DEFAULT_ACTION_TTL_MS, createActionProposals } from "./action-proposals.js";
import { InMemoryActionStore } from "./action-store.js";

const NOW = new Date("2026-12-22T10:00:00.000Z");
const reminder = { kind: "send_reminder", params: { invoiceId: "inv_1" }, summary: "Remind Kofi about INV-0002" } as const;

describe("createActionProposals", () => {
  it("stores a pending action for the business that expires after the default window", async () => {
    const store = new InMemoryActionStore();
    const proposed = await createActionProposals({ store }).propose("biz_1", reminder, NOW);

    expect(proposed).toEqual({ id: "act_1", expiresAt: new Date(NOW.getTime() + DEFAULT_ACTION_TTL_MS) });
    expect(store.rows).toEqual([
      expect.objectContaining({
        id: "act_1",
        businessId: "biz_1",
        kind: "send_reminder",
        params: { invoiceId: "inv_1" },
        summary: "Remind Kofi about INV-0002",
        status: AgentActionStatus.PENDING,
        decidedAt: null,
      }),
    ]);
  });

  it("counts the expiry from the run's moment, not the clock", async () => {
    const store = new InMemoryActionStore();
    const { expiresAt } = await createActionProposals({ store, ttlMs: 60_000 }).propose("biz_1", reminder, NOW);
    expect(expiresAt).toEqual(new Date("2026-12-22T10:01:00.000Z"));
  });

  it("refuses a malformed proposal and stores nothing", async () => {
    const store = new InMemoryActionStore();
    const proposals = createActionProposals({ store });
    const bad = { ...reminder, params: { invoiceId: "inv_1", amountPesewas: 5 } };
    await expect(proposals.propose("biz_1", bad as never, NOW)).rejects.toThrow(ZodError);
    expect(store.rows).toEqual([]);
  });
});
