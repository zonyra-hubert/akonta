import { getPrisma } from "@akonta/db";
import { PrismaUserStore } from "./prisma-user-store";
import type { UserStore } from "./users";

let store: UserStore | undefined;

/** The process-wide user store, created on first use so builds need no database. */
export function getUserStore(): UserStore {
  store ??= new PrismaUserStore(getPrisma());
  return store;
}
