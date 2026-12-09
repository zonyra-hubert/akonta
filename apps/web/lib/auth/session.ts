import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { ROUTES } from "./routes";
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
