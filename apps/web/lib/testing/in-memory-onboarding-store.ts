import {
  AlreadyOnboardedError,
  OwnerNotFoundError,
  type NewBusiness,
  type OnboardedBusiness,
  type OnboardingStore,
} from "@/lib/onboarding/onboarding";
import type { InMemoryUserStore } from "./in-memory-user-store";

/** An {@link OnboardingStore} over an {@link InMemoryUserStore}, for unit tests. */
export class InMemoryOnboardingStore implements OnboardingStore {
  readonly businesses = new Map<string, OnboardedBusiness>();
  private nextId = 1;

  constructor(private readonly users: InMemoryUserStore) {}

  async createBusinessForOwner({ ownerId, name, currency }: NewBusiness): Promise<OnboardedBusiness> {
    const owner = this.users.users.get(ownerId);
    if (!owner) throw new OwnerNotFoundError(ownerId);
    if (owner.businessId) throw new AlreadyOnboardedError();

    const business = { id: `biz_${this.nextId++}`, name, currency };
    this.businesses.set(business.id, business);
    this.users.setBusiness(ownerId, business.id);
    return business;
  }
}
