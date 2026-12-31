import { Router } from "express";
import { businessAuth } from "../auth/authenticate.js";
import { HttpError } from "../http/errors.js";
import { requestLogger } from "../observability/request-context.js";
import type { PaystackConnections } from "../paystack/connection-service.js";
import type { ReconciliationQueue } from "../reconciliation/queue.js";
import type { ReconciliationStore, StoredRun } from "../reconciliation/reconciliation-store.js";

export interface ReconciliationRouteDependencies {
  readonly store: Pick<ReconciliationStore, "latestRun">;
  readonly queue: Pick<ReconciliationQueue, "enqueueBusiness">;
  readonly paystack: Pick<PaystackConnections, "status">;
}

/**
 * `/v1/reconciliation`: how the business's Paystack settlements compare with its books.
 *
 * - `GET /` returns `200 { run }`: the latest run with every issue it flagged, or `run: null`
 *   before the first one.
 * - `POST /runs` asks the worker for a run now and returns `202 { queued: true }`. Asking again
 *   while one is waiting or running adds nothing.
 *
 * Errors: 409 `PAYSTACK_NOT_CONNECTED` (nothing to reconcile), 503 `RECONCILIATION_UNAVAILABLE`
 * when the job queue cannot be reached.
 */
export function createReconciliationRouter({ store, queue, paystack }: ReconciliationRouteDependencies): Router {
  const router = Router();

  router.get("/", async (_req, res) => {
    const { businessId } = businessAuth(res);
    const run = await store.latestRun(businessId);
    res.json({ run: run && toRunView(run) });
  });

  router.post("/runs", async (_req, res) => {
    const { businessId } = businessAuth(res);
    if (!(await paystack.status(businessId))) {
      throw new HttpError(409, "PAYSTACK_NOT_CONNECTED", "Connect Paystack before reconciling settlements.");
    }
    try {
      await queue.enqueueBusiness(businessId);
    } catch (error) {
      requestLogger(res).error({ err: error, businessId }, "Could not queue reconciliation");
      throw new HttpError(503, "RECONCILIATION_UNAVAILABLE", "Reconciliation cannot start right now. Try again in a minute.");
    }
    res.status(202).json({ queued: true });
  });

  return router;
}

/** A run as JSON: lower-case status and kinds, ISO timestamps, amounts in pesewas. */
export function toRunView(run: StoredRun) {
  return {
    id: run.id,
    status: run.status.toLowerCase(),
    periodStart: run.periodStart.toISOString(),
    periodEnd: run.periodEnd.toISOString(),
    settlementsChecked: run.settlementsChecked,
    transactionsChecked: run.transactionsChecked,
    issueCount: run.issueCount,
    startedAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt?.toISOString() ?? null,
    failureReason: run.failureReason,
    issues: run.issues.map((issue) => ({
      id: issue.id,
      kind: issue.kind.toLowerCase(),
      reference: issue.reference,
      settlementId: issue.settlementId,
      ledgerPesewas: issue.ledgerPesewas,
      paystackPesewas: issue.paystackPesewas,
      detail: issue.detail,
    })),
  };
}
