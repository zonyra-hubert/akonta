import type { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session {
    user: {
      /** The Akonta user id (the JWT `sub`). */
      id: string;
    } & DefaultSession["user"];
  }
}
