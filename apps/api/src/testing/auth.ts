import { deriveServiceTokenKey, signServiceToken } from "@akonta/service-auth";
import type { UserLookup } from "../auth/authenticate.js";

/** Service token key shared by API tests. */
export const TEST_TOKEN_KEY = deriveServiceTokenKey("api-tests-auth-secret-value");

/** A UserLookup backed by a plain map of userId -> businessId. */
export function fakeUsers(users: Record<string, string | null>): UserLookup {
  return {
    async findUser(userId) {
      return userId in users ? { id: userId, businessId: users[userId] ?? null } : null;
    },
  };
}

/** `Authorization` header value carrying a fresh service token for `userId`. */
export async function bearerFor(userId: string): Promise<string> {
  return `Bearer ${await signServiceToken({ userId }, TEST_TOKEN_KEY)}`;
}
