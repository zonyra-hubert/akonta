import {
  PaystackError,
  type InitializeTransactionInput,
  type InitializedTransaction,
  type PaystackClient,
  type PaystackPage,
  type PaystackSettlement,
  type PaystackSettlementTransaction,
} from "@akonta/paystack";

/** A keyed Paystack stand-in: records calls and answers like test mode would. */
export class FakePaystack {
  /** Secret keys Paystack would accept; anything else gets a 401. */
  readonly validKeys = new Set<string>();
  readonly initialized: { secretKey: string; input: InitializeTransactionInput }[] = [];
  /** When set, every call fails with this error instead. */
  failWith: PaystackError | undefined;
  /** What listSettlements returns, filtered by settlement date like Paystack does. */
  readonly settlements: PaystackSettlement[] = [];
  /** What listSettlementTransactions returns, by settlement id. */
  readonly settlementTransactions = new Map<string, PaystackSettlementTransaction[]>();
  /** Every list call, for asserting on paging. */
  readonly listCalls: string[] = [];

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
    listSettlements: async ({ from, to, page = 1, perPage = 100 }) => {
      this.check(secretKey);
      this.listCalls.push(`settlements:${page}`);
      const inRange = this.settlements.filter(
        (s) => s.settledAt !== null && s.settledAt >= from && s.settledAt <= to,
      );
      return paginate(inRange, page, perPage);
    },
    listSettlementTransactions: async (settlementId, { page = 1, perPage = 100 } = {}) => {
      this.check(secretKey);
      this.listCalls.push(`transactions:${settlementId}:${page}`);
      return paginate(this.settlementTransactions.get(settlementId) ?? [], page, perPage);
    },
  });

  private check(secretKey: string): void {
    if (this.failWith) throw this.failWith;
    if (!this.validKeys.has(secretKey)) {
      throw new PaystackError("AUTHENTICATION_FAILED", "Invalid key", 401);
    }
  }
}

function paginate<T>(items: readonly T[], page: number, perPage: number): PaystackPage<T> {
  return {
    items: items.slice((page - 1) * perPage, page * perPage),
    page,
    pageCount: Math.ceil(items.length / perPage),
  };
}

export const TEST_SECRET_KEY = "sk_test_0123456789abcdef0123456789abcdef01234567";
export const TEST_PUBLIC_KEY = "pk_test_0123456789abcdef0123456789abcdef89abcdef";
/** Assembled at runtime so secret scanners do not mistake this fixture for a real live key. */
export const LIVE_SECRET_KEY = ["sk", "live", "0123456789abcdef0123456789abcdef01234567"].join("_");
