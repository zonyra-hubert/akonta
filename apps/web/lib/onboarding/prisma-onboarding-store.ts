import { defaultAccountsFor, type Prisma, type PrismaClient } from "@akonta/db";
import {
  AlreadyOnboardedError,
  OwnerNotFoundError,
  type NewBusiness,
  type OnboardedBusiness,
  type OnboardingStore,
} from "./onboarding";

const businessSelect = { id: true, name: true, currency: true } as const satisfies Prisma.BusinessSelect;

/** {@link OnboardingStore} backed by Postgres, in one transaction. */
export class PrismaOnboardingStore implements OnboardingStore {
  constructor(private readonly db: PrismaClient) {}

  createBusinessForOwner({ ownerId, name, currency }: NewBusiness): Promise<OnboardedBusiness> {
    return this.db.$transaction(async (tx) => {
      const owner = await tx.user.findUnique({ where: { id: ownerId }, select: { businessId: true } });
      if (!owner) throw new OwnerNotFoundError(ownerId);
      if (owner.businessId) throw new AlreadyOnboardedError();

      const business = await tx.business.create({ data: { name, currency }, select: businessSelect });
      await tx.account.createMany({ data: defaultAccountsFor(business.id) });

      // Conditional update: if a concurrent request linked a business first, this matches
      // no row (Postgres re-checks the WHERE after waiting for the row lock), and throwing
      // rolls back the business and accounts created above.
      const linked = await tx.user.updateMany({
        where: { id: ownerId, businessId: null },
        data: { businessId: business.id },
      });
      if (linked.count !== 1) throw new AlreadyOnboardedError();

      return business;
    });
  }
}
