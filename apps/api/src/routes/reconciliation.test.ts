import { ReconciliationIssueKind } from "@akonta/db";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createTestApi } from "../testing/app.js";
import { bearerFor } from "../testing/auth.js";
import { TEST_SECRET_KEY } from "../testing/paystack.js";

const PERIOD = { start: new Date("2026-12-01T06:00:00.000Z"), end: new Date("2026-12-15T06:00:00.000Z") };

async function get(app: Parameters<typeof request>[0], user = "owner") {
  return request(app).get("/v1/reconciliation").set("Authorization", await bearerFor(user));
}

async function requestRun(app: Parameters<typeof request>[0], user = "owner") {
  return request(app).post("/v1/reconciliation/runs").set("Authorization", await bearerFor(user));
}

describe("GET /v1/reconciliation", () => {
  it("returns run: null before the first reconciliation", async () => {
    const { app } = createTestApi();
    const response = await get(app);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ run: null });
  });

  it("returns the latest run with its issues", async () => {
    const { app, reconciliationStore: store } = createTestApi();
    const earlier = await store.startRun("biz_1", PERIOD, new Date("2026-12-14T06:00:00.000Z"));
    await store.failRun(earlier, "Paystack did not respond.", new Date("2026-12-14T06:00:05.000Z"));
    const latest = await store.startRun("biz_1", PERIOD, new Date("2026-12-15T06:00:00.000Z"));
    await store.completeRun(
      latest,
      {
        settlementsChecked: 2,
        transactionsChecked: 7,
        findings: [
          {
            kind: ReconciliationIssueKind.MISSING_IN_LEDGER,
            reference: "akt-aaa111",
            settlementId: "st_1",
            ledgerPesewas: null,
            paystackPesewas: 30_000,
            detail: "Paystack settled payment akt-aaa111 for GHS 300.00, but it is not in the books.",
          },
        ],
      },
      new Date("2026-12-15T06:00:09.000Z"),
    );

    const response = await get(app);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      run: {
        id: latest,
        status: "completed",
        periodStart: "2026-12-01T06:00:00.000Z",
        periodEnd: "2026-12-15T06:00:00.000Z",
        settlementsChecked: 2,
        transactionsChecked: 7,
        issueCount: 1,
        startedAt: "2026-12-15T06:00:00.000Z",
        finishedAt: "2026-12-15T06:00:09.000Z",
        failureReason: null,
        issues: [
          {
            id: expect.any(String),
            kind: "missing_in_ledger",
            reference: "akt-aaa111",
            settlementId: "st_1",
            ledgerPesewas: null,
            paystackPesewas: 30_000,
            detail: "Paystack settled payment akt-aaa111 for GHS 300.00, but it is not in the books.",
          },
        ],
      },
    });
  });

  it("shows a failed run with its reason", async () => {
    const { app, reconciliationStore: store } = createTestApi();
    const id = await store.startRun("biz_1", PERIOD, PERIOD.end);
    await store.failRun(id, "Paystack no longer accepts the saved secret key.", PERIOD.end);
    const response = await get(app);
    expect(response.body.run).toMatchObject({ status: "failed", failureReason: "Paystack no longer accepts the saved secret key." });
  });

  it("never shows another business's runs", async () => {
    const { app, reconciliationStore: store } = createTestApi();
    await store.startRun("biz_1", PERIOD, PERIOD.end);
    const response = await get(app, "rival");
    expect(response.body).toEqual({ run: null });
  });

  it("requires a signed-in owner with a business", async () => {
    const { app } = createTestApi();
    expect((await request(app).get("/v1/reconciliation")).status).toBe(401);
    expect((await get(app, "newcomer")).status).toBe(403);
  });
});

describe("POST /v1/reconciliation/runs", () => {
  it("queues a run for the caller's business", async () => {
    const { app, connections, reconciliationQueue } = createTestApi();
    await connections.connect("biz_1", { secretKey: TEST_SECRET_KEY });

    const response = await requestRun(app);

    expect(response.status).toBe(202);
    expect(response.body).toEqual({ queued: true });
    expect(reconciliationQueue.businessIds).toEqual(["biz_1"]);
  });

  it("refuses with 409 when Paystack is not connected", async () => {
    const { app, reconciliationQueue } = createTestApi();
    const response = await requestRun(app);
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("PAYSTACK_NOT_CONNECTED");
    expect(reconciliationQueue.businessIds).toEqual([]);
  });

  it("answers 503 when the queue is down", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { app, connections, reconciliationQueue } = createTestApi();
    await connections.connect("biz_1", { secretKey: TEST_SECRET_KEY });
    reconciliationQueue.failWith = new Error("ECONNREFUSED 127.0.0.1:6379");

    const response = await requestRun(app);

    expect(response.status).toBe(503);
    expect(response.body.error).toEqual({
      code: "RECONCILIATION_UNAVAILABLE",
      message: "Reconciliation cannot start right now. Try again in a minute.",
    });
    vi.restoreAllMocks();
  });

  it("only ever queues the caller's own business", async () => {
    const { app, connections, reconciliationQueue } = createTestApi();
    await connections.connect("biz_2", { secretKey: TEST_SECRET_KEY });
    expect((await requestRun(app, "rival")).status).toBe(202);
    expect(reconciliationQueue.businessIds).toEqual(["biz_2"]);
  });
});
