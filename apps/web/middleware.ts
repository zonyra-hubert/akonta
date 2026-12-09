import NextAuth from "next-auth";
import { authConfig } from "./auth.config";

// Built from the edge-safe config only, so middleware never loads Prisma.
export default NextAuth(authConfig).auth;

export const config = {
  matcher: ["/dashboard/:path*", "/onboarding/:path*", "/sign-in", "/sign-up"],
};
