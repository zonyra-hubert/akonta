import { DEFAULT_CHART_OF_ACCOUNTS } from "@akonta/db";
import { InMemoryLedgerRepository, createLedgerService, type InMemoryAccount } from "@akonta/ledger";

/** The default chart of accounts for each business, as in-memory ledger accounts. */
export function defaultAccounts(...businessIds: string[]): InMemoryAccount[] {
  return businessIds.flatMap((businessId) =>
    DEFAULT_CHART_OF_ACCOUNTS.map((template) => ({
      id: `${businessId}:${template.code}`,
      businessId,
      code: template.code,
      name: template.name,
      type: template.type,
      archivedAt: null,
    })),
  );
}

/** A real ledger service over an in-memory repository whose businesses have opened their books. */
export function inMemoryLedger(...businessIds: string[]) {
  const repository = new InMemoryLedgerRepository(defaultAccounts(...businessIds));
  return { repository, ledger: createLedgerService(repository) };
}
