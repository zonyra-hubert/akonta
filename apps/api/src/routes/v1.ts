import { Router } from "express";
import type { AgentActions } from "../actions/agent-actions.js";
import { requireBusiness, requireUser, type UserLookup } from "../auth/authenticate.js";
import type { AnswerQuestion } from "../chat/answer-question.js";
import type { CreateCustomer } from "../customers/create-customer.js";
import type { InitializePayment } from "../payments/initialize-payment.js";
import type { PaystackConnections } from "../paystack/connection-service.js";
import { chatRateLimit, type RouteRateLimit } from "../rate-limit/limits.js";
import { createActionsRouter } from "./actions.js";
import { createChatRouter } from "./chat.js";
import { createCustomersRouter } from "./customers.js";
import { createInvoicesRouter, type InvoiceRouteDependencies } from "./invoices.js";
import { createPaymentsRouter } from "./payments.js";
import { createPaystackConnectionRouter } from "./paystack-connection.js";
import { createReconciliationRouter, type ReconciliationRouteDependencies } from "./reconciliation.js";

/** Everything the authenticated /v1 API needs. Injected so tests can use fakes. */
export interface V1Dependencies extends InvoiceRouteDependencies {
  /** HMAC key for verifying service tokens from the web app. */
  readonly serviceTokenKey: Uint8Array;
  readonly users: UserLookup;
  readonly paystack: PaystackConnections;
  readonly initializePayment: InitializePayment;
  readonly createCustomer: CreateCustomer;
  /** The API's public origin, for the webhook URL shown with a connection. */
  readonly publicUrl: string;
  /** The finance agent. Omit or pass null when chat is not configured: /chat answers 503. */
  readonly answerQuestion?: AnswerQuestion | null;
  /** Caps questions per business. Omit for no limit (tests that do not exercise it). */
  readonly chatRateLimit?: RouteRateLimit;
  /** Approving and declining what the agent proposed. */
  readonly agentActions: AgentActions;
  /** Settlement reconciliation: the latest run, and asking the worker for a new one. */
  readonly reconciliation: Omit<ReconciliationRouteDependencies, "paystack">;
}

/** The versioned API. Every route requires a service token from the web app. */
export function createV1Router(deps: V1Dependencies): Router {
  const router = Router();
  router.use(requireUser({ key: deps.serviceTokenKey, users: deps.users }));

  /** Who the API thinks is calling; handy for checking the web-to-API wiring. */
  router.get("/me", (_req, res) => {
    res.json({ user: res.locals.auth });
  });

  router.use("/paystack/connection", requireBusiness, createPaystackConnectionRouter(deps.paystack, deps.publicUrl));
  router.use("/payments", requireBusiness, createPaymentsRouter(deps.initializePayment));
  router.use("/customers", requireBusiness, createCustomersRouter(deps.createCustomer));
  router.use("/invoices", requireBusiness, createInvoicesRouter(deps));
  const chatLimit = deps.chatRateLimit ? [chatRateLimit(deps.chatRateLimit)] : [];
  router.use("/chat", requireBusiness, ...chatLimit, createChatRouter(deps.answerQuestion ?? null));
  router.use("/actions", requireBusiness, createActionsRouter(deps.agentActions));
  router.use(
    "/reconciliation",
    requireBusiness,
    createReconciliationRouter({ ...deps.reconciliation, paystack: deps.paystack }),
  );

  return router;
}
