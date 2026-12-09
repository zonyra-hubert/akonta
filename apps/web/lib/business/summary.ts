import { getPrisma } from "@akonta/db";

export interface BusinessSummary {
  readonly id: string;
  readonly name: string;
  readonly currency: string;
  readonly accountCount: number;
}

/** The headline facts about a business, for the signed-in home page. */
export async function getBusinessSummary(businessId: string): Promise<BusinessSummary | null> {
  const business = await getPrisma().business.findUnique({
    where: { id: businessId },
    select: {
      id: true,
      name: true,
      currency: true,
      _count: { select: { accounts: { where: { archivedAt: null } } } },
    },
  });
  if (!business) return null;
  const { _count, ...rest } = business;
  return { ...rest, accountCount: _count.accounts };
}
