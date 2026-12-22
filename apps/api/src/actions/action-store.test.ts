import { AgentActionStatus } from "@akonta/db";
import { describe, expect, it } from "vitest";
import { InMemoryActionStore } from "./action-store.js";

const AT = new Date("2026-12-22T10:00:00.000Z");
const LATER = new Date("2026-12-22T10:30:00.000Z");
const proposal = { kind: "send_reminder", params: { invoiceId: "inv_1" }, summary: "Remind Kofi" } as const;

async function stored() {
  const store = new InMemoryActionStore();
  const { id } = await store.create("biz_1", proposal, new Date("2026-12-22T10:15:00.000Z"));
  return { store, id };
}

describe("InMemoryActionStore", () => {
  it("lets exactly one approval win", async () => {
    const { store, id } = await stored();
    const results = await Promise.all([1, 2, 3].map(() => store.decide("biz_1", id, "APPROVED", AT)));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await store.find("biz_1", id))?.status).toBe(AgentActionStatus.APPROVED);
  });

  it("will not approve an expired action, but will decline one", async () => {
    const { store, id } = await stored();
    expect(await store.decide("biz_1", id, "APPROVED", LATER)).toBeNull();
    expect(await store.decide("biz_1", id, "DECLINED", LATER)).toMatchObject({ status: AgentActionStatus.DECLINED, decidedAt: LATER });
  });

  it("never decides another business's action", async () => {
    const { store, id } = await stored();
    expect(await store.decide("biz_2", id, "APPROVED", AT)).toBeNull();
    expect(await store.find("biz_2", id)).toBeNull();
  });

  it("completes only an approved action", async () => {
    const { store, id } = await stored();
    await store.complete("biz_1", id, { status: "EXECUTED", result: { invoiceId: "x" } }, AT);
    expect((await store.find("biz_1", id))?.status).toBe(AgentActionStatus.PENDING);

    await store.decide("biz_1", id, "APPROVED", AT);
    await store.complete("biz_1", id, { status: "FAILED", failureReason: "Paid already" }, LATER);
    expect(await store.find("biz_1", id)).toMatchObject({ status: AgentActionStatus.FAILED, failureReason: "Paid already", completedAt: LATER });

    await store.complete("biz_1", id, { status: "EXECUTED", result: {} }, LATER);
    expect((await store.find("biz_1", id))?.status).toBe(AgentActionStatus.FAILED);
  });
});
