import NextAuth, { CredentialsSignin, type DefaultSession } from "next-auth";
import type { Provider } from "next-auth/providers";
import Credentials from "next-auth/providers/credentials";
import GitHub from "next-auth/providers/github";
import Google from "next-auth/providers/google";
import { cookies } from "next/headers";
import { z } from "zod";
import {
  allowOAuthSignIn,
  checkPassword,
  currentSessionState,
  recordSignIn,
  TooManySignInAttempts,
  type SessionState,
  type SignInMethod,
} from "./accounts";
import { oauthEmailVerified } from "./oauth";
import { LINK_COOKIE } from "./link-cookie";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      /** Whether their email is confirmed. */ verified: boolean;
    } & DefaultSession["user"];
  }
}

export const devLoginEnabled =
  process.env.NODE_ENV !== "production" && process.env.AUTH_DEV_LOGIN === "true";

/** Shown on the sign-in page for a wrong email or password. */
class WrongPassword extends CredentialsSignin {
  code = "wrong_password";
}

/** Too many wrong passwords for this email lately (see SIGN_IN_LIMIT). */
export const TOO_MANY_ATTEMPTS = "too_many_attempts";
class TooManyAttempts extends CredentialsSignin {
  code = TOO_MANY_ATTEMPTS;
}

const providers: Provider[] = [];
if (process.env.AUTH_GITHUB_ID && process.env.AUTH_GITHUB_SECRET) providers.push(GitHub);
if (process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET) providers.push(Google);
providers.push(
  Credentials({
    id: "password",
    name: "Email and password",
    credentials: { email: { type: "email" }, password: { type: "password" } },
    async authorize(credentials) {
      let user;
      try {
        user = await checkPassword(credentials?.email, credentials?.password);
      } catch (err) {
        if (err instanceof TooManySignInAttempts) throw new TooManyAttempts();
        throw err;
      }
      if (!user) throw new WrongPassword();
      return { id: user._id.toString(), email: user.email, name: user.name };
    },
  }),
);
if (devLoginEnabled) {
  providers.push(
    Credentials({
      id: "dev",
      name: "Dev login",
      credentials: { email: { label: "Email", type: "email" } },
      authorize(credentials) {
        const parsed = z.object({ email: z.email() }).safeParse(credentials);
        if (!parsed.success) return null;
        const email = parsed.data.email.toLowerCase();
        return { id: email, email, name: email.split("@")[0] };
      },
    }),
  );
}

/** Providers shown as buttons on the sign-in page (the Credentials ones have their own forms). */
export const oauthProviders = providers
  .map((p) => (typeof p === "function" ? p() : p))
  .filter((p) => p.type === "oauth" || p.type === "oidc")
  .map((p) => ({ id: p.id, name: p.name }));

/** How often a confirmed session re-checks that it hasn't been signed out elsewhere. */
const RECHECK_MS = 5 * 60 * 1000;

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers,
  session: { strategy: "jwt" },
  pages: { signIn: "/signin", error: "/signin" },
  callbacks: {
    async signIn({ account, profile, user }) {
      if (account?.provider !== "google" && account?.provider !== "github") return true;
      const verified = await oauthEmailVerified(account.provider, {
        email: user.email,
        profile: profile as Record<string, unknown> | undefined,
        accessToken: account.access_token,
      });
      if (!verified || !user.email) return "/signin?error=UnverifiedEmail";
      // An account can switch Google or GitHub off; a Link from its Account page switches it back.
      const jar = await cookies();
      const linkCookie = jar.get(LINK_COOKIE)?.value;
      if (linkCookie) jar.delete(LINK_COOKIE);
      const allowed = await allowOAuthSignIn(
        account.provider,
        account.providerAccountId,
        user.email,
        linkCookie,
      );
      if (allowed === "unlinked") return `/signin?error=Unlinked&provider=${account.provider}`;
      if (allowed === "already-linked") {
        return `/account?error=AlreadyLinked&provider=${account.provider}`;
      }
      return true;
    },
    async jwt({ token, user, account }) {
      // `user` is only present on sign-in: create or update our own user record then.
      if (user?.email && account) {
        const state = await recordSignIn(
          user.email,
          account.provider as SignInMethod,
          { name: user.name, image: user.image },
          account.type === "oauth" || account.type === "oidc"
            ? account.providerAccountId
            : undefined,
        );
        return { ...token, ...state, checkedAt: Date.now() };
      }
      // Later requests: notice a password change or takeover elsewhere (ends this session),
      // and a confirmed email (clears the banner). Unconfirmed sessions check every time.
      if (typeof token.uid !== "string") return token;
      const checkedAt = typeof token.checkedAt === "number" ? token.checkedAt : 0;
      if (token.verified === true && Date.now() - checkedAt < RECHECK_MS) return token;
      const state: SessionState | null = await currentSessionState(token.uid);
      if (!state || state.sv !== (token.sv ?? 0)) return null;
      return { ...token, verified: state.verified, checkedAt: Date.now() };
    },
    session({ session, token }) {
      if (typeof token.uid === "string") session.user.id = token.uid;
      session.user.verified = token.verified !== false;
      return session;
    },
  },
});
