import type { NextAuthConfig } from "next-auth";
import { decideRouteAccess, ROUTES } from "@/lib/auth/routes";

/**
 * The part of the Auth.js config that is safe to run in middleware: no providers and
 * nothing that touches the database. `auth.ts` adds the credentials provider on top.
 */
export const authConfig = {
  pages: { signIn: ROUTES.signIn },
  session: {
    // JWT sessions keep middleware free of database calls. The token only carries the
    // user id; anything that can change (like the business) is read fresh per request.
    strategy: "jwt",
    maxAge: 30 * 24 * 60 * 60,
  },
  providers: [],
  callbacks: {
    authorized({ auth, request }) {
      const decision = decideRouteAccess(request.nextUrl.pathname, Boolean(auth?.user?.id));
      if (decision.action === "allow") return true;
      return Response.redirect(new URL(decision.to, request.nextUrl));
    },
    jwt({ token, user }) {
      // `user` is only present on sign-in; afterwards the token already has the id.
      if (user?.id) token.sub = user.id;
      return token;
    },
    session({ session, token }) {
      if (token.sub) session.user.id = token.sub;
      return session;
    },
  },
} satisfies NextAuthConfig;
