import { getPrisma } from "@akonta/db";
import type { OnboardingStore } from "./onboarding";
import { PrismaOnboardingStore } from "./prisma-onboarding-store";

let store: OnboardingStore | undefined;

/** The process-wide onboarding store, created on first use so builds need no database. */
export function getOnboardingStore(): OnboardingStore {
  store ??= new PrismaOnboardingStore(getPrisma());
  return store;
}
