import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { HttpError, listen, readJson, sendJson, type RunningServer } from "./http.js";

/**
 * A stand-in for Paystack's API, just big enough for Akonta's journey: checking a secret key,
 * starting a transaction and taking the payer through checkout. It speaks Paystack's wire
 * format (`{ status, message, data }` envelopes, amounts in pesewas, Bearer secret keys) so the
 * API's real Paystack client talks to it unchanged, via PAYSTACK_BASE_URL.
 *
 * It is deliberately written without @akonta/paystack: an independent implementation of the
 * protocol catches a client that drifts from it, where sharing the code would hide the drift.
 */

/** Paystack's paths are versionless; everything else on this server is under this prefix. */
export const CONTROL_PREFIX = "/__e2e";

export interface FakeTransaction {
  readonly reference: string;
  readonly accessCode: string;
  /** Which integration (secret key) started it. */
  readonly secretKey: string;
  readonly email: string;
  readonly amountPesewas: number;
  readonly currency: string;
  readonly callbackUrl: string | null;
  readonly metadata: Record<string, unknown> | null;
  readonly createdAt: Date;
  /** Set once the payer completes checkout. */
  paidAt: Date | null;
  /** Paystack's numeric transaction id, assigned at payment. */
  id: number | null;
}

/** One Paystack account ("integration"): the secret key it is reached with and its settings. */
interface Integration {
  readonly secretKey: string;
  /** Where Paystack posts events, as set in its dashboard. Null until the merchant sets it. */
  webhookUrl: string | null;
}

export interface FakePaystackOptions {
  /** The secret keys Paystack knows. Any other key gets the 401 Paystack sends for a bad key. */
  readonly secretKeys: readonly string[];
}

export interface FakePaystack {
  /** Handles one request; `origin` is where this server is reached, for checkout links. */
  handle(req: IncomingMessage, res: ServerResponse, url: URL, origin: string): Promise<void>;
  transactions(): readonly FakeTransaction[];
  webhookUrlFor(secretKey: string): string | null;
}

const REFERENCE_PATTERN = /^[A-Za-z0-9.=-]{1,100}$/;

export function createFakePaystack({ secretKeys }: FakePaystackOptions): FakePaystack {
  const integrations = new Map<string, Integration>(
    secretKeys.map((secretKey) => [secretKey, { secretKey, webhookUrl: null }]),
  );
  const byReference = new Map<string, FakeTransaction>();

  /** The integration a request authenticates as. @throws HttpError 401 like Paystack. */
  function authenticate(req: IncomingMessage): Integration {
    const match = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "");
    const integration = match ? integrations.get(match[1]!) : undefined;
    if (!integration) throw new HttpError(401, "Invalid key");
    return integration;
  }

  async function initialize(req: IncomingMessage, res: ServerResponse, origin: string): Promise<void> {
    const integration = authenticate(req);
    const body = await readJson(req);
    const problem = initializeProblem(body);
    if (problem) return paystackError(res, 400, problem);
    const input = body as InitializeBody;
    if (byReference.has(input.reference)) return paystackError(res, 400, "Duplicate Transaction Reference");

    const transaction: FakeTransaction = {
      reference: input.reference,
      accessCode: randomBytes(8).toString("hex"),
      secretKey: integration.secretKey,
      email: input.email,
      amountPesewas: input.amount,
      currency: input.currency ?? "GHS",
      callbackUrl: input.callback_url ?? null,
      metadata: input.metadata ?? null,
      createdAt: new Date(),
      paidAt: null,
      id: null,
    };
    byReference.set(transaction.reference, transaction);
    sendJson(res, 200, {
      status: true,
      message: "Authorization URL created",
      data: {
        authorization_url: `${origin}/checkout/${transaction.accessCode}`,
        access_code: transaction.accessCode,
        reference: transaction.reference,
      },
    });
  }

  /** Stands in for the merchant pasting a webhook URL into Paystack's dashboard. */
  async function setWebhookUrl(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = (await readJson(req)) as { secretKey?: unknown; url?: unknown } | null;
    const integration = typeof body?.secretKey === "string" ? integrations.get(body.secretKey) : undefined;
    if (!integration) throw new HttpError(404, "No integration has that secret key");
    if (typeof body?.url !== "string" || !URL.canParse(body.url)) throw new HttpError(400, "url must be a URL");
    integration.webhookUrl = body.url;
    sendJson(res, 200, { ok: true });
  }

  return {
    async handle(req, res, url, origin) {
      try {
        await route(req, res, url, origin);
      } catch (error) {
        // Paystack wraps its errors in the same envelope as its answers, 401s included.
        if (!(error instanceof HttpError) || res.headersSent) throw error;
        paystackError(res, error.status, error.message);
      }
    },
    transactions: () => [...byReference.values()],
    webhookUrlFor: (secretKey) => integrations.get(secretKey)?.webhookUrl ?? null,
  };

  async function route(req: IncomingMessage, res: ServerResponse, url: URL, origin: string): Promise<void> {
    const route = `${req.method} ${url.pathname}`;
    switch (route) {
      case "GET /balance":
        authenticate(req);
        return sendJson(res, 200, {
          status: true,
          message: "Balances retrieved",
          data: [{ currency: "GHS", balance: 0 }],
        });
      case "POST /transaction/initialize":
        return initialize(req, res, origin);
      case `PUT ${CONTROL_PREFIX}/webhook-url`:
        return setWebhookUrl(req, res);
      default:
        throw new HttpError(404, `The fake Paystack does not serve ${route}`);
    }
  }
}

interface InitializeBody {
  readonly email: string;
  readonly amount: number;
  readonly reference: string;
  readonly currency?: string;
  readonly callback_url?: string;
  readonly metadata?: Record<string, unknown>;
}

/** What Paystack would refuse about an initialise request, or null when it is fine. */
function initializeProblem(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return "Invalid request body";
  const input = body as Record<string, unknown>;
  if (typeof input.email !== "string" || !input.email.includes("@")) return "Invalid Email Address Passed";
  if (typeof input.amount !== "number" || !Number.isInteger(input.amount) || input.amount <= 0) {
    return "Invalid Amount Sent";
  }
  // Akonta always sets its own reference, so the fake insists on one rather than inventing it.
  if (typeof input.reference !== "string" || !REFERENCE_PATTERN.test(input.reference)) return "Invalid reference";
  if (input.currency !== undefined && input.currency !== "GHS") return "Currency not supported by merchant";
  if (input.callback_url !== undefined && (typeof input.callback_url !== "string" || !URL.canParse(input.callback_url))) {
    return "Invalid callback_url";
  }
  if (input.metadata !== undefined && (typeof input.metadata !== "object" || input.metadata === null)) {
    return "Invalid metadata";
  }
  return null;
}

function paystackError(res: ServerResponse, status: number, message: string): void {
  sendJson(res, status, { status: false, message });
}

export interface RunningFakePaystack extends RunningServer {
  readonly paystack: FakePaystack;
}

/** Starts the fake on 127.0.0.1. @param port 0 picks a free one. */
export async function startFakePaystack(options: FakePaystackOptions, port = 0): Promise<RunningFakePaystack> {
  const paystack = createFakePaystack(options);
  let origin = "";
  const server = await listen((req, res, url) => paystack.handle(req, res, url, origin), port);
  origin = server.url;
  return { ...server, paystack };
}
