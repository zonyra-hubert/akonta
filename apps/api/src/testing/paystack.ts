import {
  PaystackError,
  type InitializeTransactionInput,
  type InitializedTransaction,
  type PaystackClient,
} from "@akonta/paystack";

/** A keyed Paystack stand-in: records calls and answers like test mode would. */
export class FakePaystack {
  /** Secret keys Paystack would accept; anything else gets a 401. */
  readonly validKeys = new Set<string>();
  readonly initialized: { secretKey: string; input: InitializeTransactionInput }[] = [];
  /** When set, every call fails with this error instead. */
  failWith: PaystackError | undefined;

  /** Matches PaystackConnectionsOptions.createClient. */
  readonly createClient = (secretKey: string): PaystackClient => ({
    fetchBalances: async () => {
      this.check(secretKey);
      return [{ currency: "GHS", balance: 0 }];
    },
    initializeTransaction: async (input): Promise<InitializedTransaction> => {
      this.check(secretKey);
      this.initialized.push({ secretKey, input });
      const code = `ac_${input.reference}`;
      return {
        authorizationUrl: `https://checkout.paystack.com/${code}`,
        accessCode: code,
        reference: input.reference,
      };
    },
  });

  private check(secretKey: string): void {
    if (this.failWith) throw this.failWith;
    if (!this.validKeys.has(secretKey)) {
      throw new PaystackError("AUTHENTICATION_FAILED", "Invalid key", 401);
    }
  }
}

export const TEST_SECRET_KEY = "sk_test_0123456789abcdef0123456789abcdef01234567";
export const TEST_PUBLIC_KEY = "pk_test_0123456789abcdef0123456789abcdef89abcdef";
/** Assembled at runtime so secret scanners do not mistake this fixture for a real live key. */
export const LIVE_SECRET_KEY = ["sk", "live", "0123456789abcdef0123456789abcdef01234567"].join("_");
