import { PaystackMode } from "@akonta/db";
import {
  PaystackError,
  createPaystackClient,
  keyLast4,
  parsePaystackKey,
  verifyWebhookSignature,
  type PaystackClient,
} from "@akonta/paystack";
import { z } from "zod";
import { openSecret, sealSecret } from "../crypto/secret-box.js";
import type { ConnectionStore, StoredConnection } from "./connection-store.js";

export type PaystackConnectionErrorCode =
  /** The key is not shaped like a Paystack key of the expected kind. */
  | "INVALID_KEY"
  /** A live key was offered; only test mode is supported for now. */
  | "LIVE_MODE_NOT_ALLOWED"
  /** Paystack itself refused the secret key. */
  | "KEY_REJECTED"
  /** The business has not connected Paystack. */
  | "NOT_CONNECTED";

/** A failure the merchant can fix, with a message safe to show them. */
export class PaystackConnectionError extends Error {
  constructor(
    readonly code: PaystackConnectionErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "PaystackConnectionError";
  }
}

export const connectPaystackSchema = z.object({
  secretKey: z.string().trim().min(1, "Enter your Paystack test secret key."),
  /** Optional: only needed later for Paystack's inline checkout. */
  publicKey: z
    .string()
    .trim()
    .transform((value) => value || undefined)
    .optional(),
});

export type ConnectPaystackInput = z.input<typeof connectPaystackSchema>;

/** What the API reveals about a connection. Never the secret key. */
export interface ConnectionView {
  readonly mode: "test" | "live";
  readonly secretKeyLast4: string;
  readonly publicKey: string | null;
  readonly connectedAt: Date;
}

export interface PaystackConnectionsOptions {
  readonly store: ConnectionStore;
  /** 32-byte key from PAYSTACK_KEY_ENCRYPTION_KEY. */
  readonly encryptionKey: Buffer;
  /** Builds a client for a secret key. Injected so tests never call Paystack. */
  readonly createClient?: (secretKey: string) => PaystackClient;
}

export interface PaystackConnections {
  /**
   * Checks the keys with Paystack, then stores them (sealed) for the business, replacing
   * any earlier connection.
   *
   * @throws PaystackConnectionError for bad, live or rejected keys.
   * @throws PaystackError with code UNAVAILABLE when Paystack cannot be reached.
   */
  connect(businessId: string, input: ConnectPaystackInput): Promise<ConnectionView>;
  status(businessId: string): Promise<ConnectionView | null>;
  /** Forgets the keys. Resolves false when nothing was connected. */
  disconnect(businessId: string): Promise<boolean>;
  /**
   * A Paystack client authenticated as the business.
   *
   * @throws PaystackConnectionError NOT_CONNECTED when the business has no keys.
   */
  clientFor(businessId: string): Promise<PaystackClient>;
  /**
   * Whether a webhook body carries a valid `x-paystack-signature` for the business's key.
   * The key is unsealed only for the check and never leaves this service.
   *
   * @throws PaystackConnectionError NOT_CONNECTED when the business has no keys.
   */
  verifyWebhook(businessId: string, rawBody: Uint8Array, signature: string | undefined): Promise<boolean>;
}

export function createPaystackConnections({
  store,
  encryptionKey,
  createClient = (secretKey) => createPaystackClient({ secretKey }),
}: PaystackConnectionsOptions): PaystackConnections {
  return {
    async connect(businessId, input) {
      const parsed = connectPaystackSchema.safeParse(input);
      if (!parsed.success) {
        throw new PaystackConnectionError("INVALID_KEY", parsed.error.issues[0]?.message ?? "Invalid keys.");
      }
      const { secretKey, publicKey } = checkKeys(parsed.data);
      await verifyWithPaystack(createClient(secretKey));

      const stored = await store.upsert({
        businessId,
        mode: PaystackMode.TEST,
        // The business id is the seal's context, so this row cannot be moved to another tenant.
        secretKeyCiphertext: sealSecret(secretKey, encryptionKey, businessId),
        secretKeyLast4: keyLast4(secretKey),
        publicKey: publicKey ?? null,
      });
      return toView(stored);
    },

    async status(businessId) {
      const stored = await store.find(businessId);
      return stored && toView(stored);
    },

    disconnect(businessId) {
      return store.delete(businessId);
    },

    async clientFor(businessId) {
      return createClient(await secretKeyFor(businessId));
    },

    async verifyWebhook(businessId, rawBody, signature) {
      return verifyWebhookSignature(rawBody, signature, await secretKeyFor(businessId));
    },
  };

  async function secretKeyFor(businessId: string): Promise<string> {
    const stored = await store.find(businessId);
    if (!stored) {
      throw new PaystackConnectionError("NOT_CONNECTED", "Connect Paystack before taking payments.");
    }
    return openSecret(stored.secretKeyCiphertext, encryptionKey, businessId);
  }
}

/** Format checks that need no network: kinds, test mode, and a matching pair. */
function checkKeys(input: { secretKey: string; publicKey?: string | undefined }) {
  const secret = parsePaystackKey(input.secretKey);
  if (secret?.kind !== "secret") {
    throw new PaystackConnectionError(
      "INVALID_KEY",
      "That is not a Paystack secret key. It starts with sk_test_.",
    );
  }
  if (secret.mode !== "test") {
    throw new PaystackConnectionError(
      "LIVE_MODE_NOT_ALLOWED",
      "Akonta only accepts test keys for now. Use the key that starts with sk_test_.",
    );
  }

  if (input.publicKey === undefined) return { secretKey: secret.key };
  const pub = parsePaystackKey(input.publicKey);
  if (pub?.kind !== "public") {
    throw new PaystackConnectionError(
      "INVALID_KEY",
      "That is not a Paystack public key. It starts with pk_test_.",
    );
  }
  if (pub.mode !== "test") {
    throw new PaystackConnectionError(
      "LIVE_MODE_NOT_ALLOWED",
      "Use your test public key (pk_test_) with a test secret key.",
    );
  }
  return { secretKey: secret.key, publicKey: pub.key };
}

/** A cheap authenticated call proves the key is real before we store it. */
async function verifyWithPaystack(client: PaystackClient): Promise<void> {
  try {
    await client.fetchBalances();
  } catch (error) {
    if (error instanceof PaystackError && error.code === "AUTHENTICATION_FAILED") {
      throw new PaystackConnectionError(
        "KEY_REJECTED",
        "Paystack did not accept that secret key. Copy it again from Settings → API Keys.",
      );
    }
    throw error;
  }
}

function toView(stored: StoredConnection): ConnectionView {
  return {
    mode: stored.mode === PaystackMode.LIVE ? "live" : "test",
    secretKeyLast4: stored.secretKeyLast4,
    publicKey: stored.publicKey,
    connectedAt: stored.connectedAt,
  };
}
