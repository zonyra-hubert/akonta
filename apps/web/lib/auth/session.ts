import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { homePathFor, ROUTES } from "./routes";
import { getUserStore } from "./user-store";
import type { AppUser } from "./users";

/**
 * The signed-in user, loaded fresh from the database, or null when signed out.
 *
 * Also null if the session points at a user that no longer exists, so a deleted
 * account cannot keep using an old cookie.
 */
export async function getCurrentUser(): Promise<AppUser | null> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return null;
  return getUserStore().findById(userId);
}

/** Like {@link getCurrentUser}, but sends signed-out visitors to the sign-in page. */
export async function requireUser(): Promise<AppUser> {
  const user = await getCurrentUser();
  if (!user) redirect(ROUTES.signIn);
  return user;
}

/** A signed-in user who has finished onboarding. */
export type BusinessUser = AppUser & { readonly businessId: string };

/**
 * Like {@link requireUser}, but also sends users without a business to onboarding. Use it in
 * every page and action that reads or changes a business's data.
 */
export async function requireBusinessUser(): Promise<BusinessUser> {
  const user = await requireUser();
  const { businessId } = user;
  if (!businessId) redirect(homePathFor(user));
  return { ...user, businessId };
}
