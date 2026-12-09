import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { authConfig } from "./auth.config";
import { signInSchema } from "@/lib/auth/schemas";
import { getUserStore } from "@/lib/auth/user-store";
import { authenticate } from "@/lib/auth/users";

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        // Auth.js passes the raw request body; validate before touching the database.
        const parsed = signInSchema.safeParse(credentials);
        if (!parsed.success) return null;

        const user = await authenticate(getUserStore(), parsed.data);
        return user && { id: user.id, email: user.email, name: user.name };
      },
    }),
  ],
});
