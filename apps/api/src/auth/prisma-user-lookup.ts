import type { PrismaClient } from "@akonta/db";
import type { AuthUser, UserLookup } from "./authenticate.js";

/** Loads just the id and business of a user; nothing secret like the password hash. */
export class PrismaUserLookup implements UserLookup {
  constructor(private readonly db: PrismaClient) {}

  findUser(userId: string): Promise<AuthUser | null> {
    return this.db.user.findUnique({
      where: { id: userId },
      select: { id: true, businessId: true },
    });
  }
}
