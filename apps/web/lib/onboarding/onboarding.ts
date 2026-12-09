import type { AppUser } from "@/lib/auth/users";
import { createBusinessSchema, type SupportedCurrency } from "./schema";

/** The business created by onboarding. */
export interface OnboardedBusiness {
  readonly id: string;
  readonly name: string;
  readonly currency: string;
}

export interface NewBusiness {
  readonly ownerId: string;
  readonly name: string;
  readonly currency: SupportedCurrency;
}

/** Thrown when a user who already owns a business tries to create another. */
export class AlreadyOnboardedError extends Error {
  readonly code = "ALREADY_ONBOARDED";
  constructor() {
    super("This account already has a business.");
    this.name = "AlreadyOnboardedError";
  }
}

/** Thrown when the owner no longer exists (e.g. the account was deleted mid-session). */
export class OwnerNotFoundError extends Error {
  readonly code = "OWNER_NOT_FOUND";
  constructor(ownerId: string) {
    super(`User ${ownerId} does not exist.`);
    this.name = "OwnerNotFoundError";
  }
}

/**
 * Persistence port for onboarding.
 *
 * `createBusinessForOwner` must be atomic: create the business, give it the default
 * chart of accounts and link it to its owner, or do none of it. It must throw
 * {@link AlreadyOnboardedError} if the owner already has a business, even when two
 * requests race, and {@link OwnerNotFoundError} if the owner does not exist.
 */
export interface OnboardingStore {
  createBusinessForOwner(input: NewBusiness): Promise<OnboardedBusiness>;
}

/**
 * Opens a business's books: validates the details and creates the business with its
 * default chart of accounts, owned by `owner`.
 *
 * @param input untrusted input; validated here so every caller gets the same rules.
 * @throws {AlreadyOnboardedError} if the owner already has a business.
 * @throws {ZodError} if the input is invalid.
 */
export async function onboardBusiness(
  store: OnboardingStore,
  owner: Pick<AppUser, "id" | "businessId">,
  input: unknown,
): Promise<OnboardedBusiness> {
  // Fail fast on the common case; the store re-checks inside its transaction.
  if (owner.businessId) throw new AlreadyOnboardedError();
  const { name, currency } = createBusinessSchema.parse(input);
  return store.createBusinessForOwner({ ownerId: owner.id, name, currency });
}
