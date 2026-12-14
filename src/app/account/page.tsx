import Alert from "@mui/material/Alert";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import { ApiTokens } from "@/client/components/ApiTokens";
import { AppShell } from "@/client/components/AppShell";
import { NameForm, SavePasswordForm } from "@/client/components/AuthForms";
import { AvatarSetting } from "@/client/components/AvatarPicker";
import { PageContainer } from "@/client/components/OrgPages";
import { activeSignInMethods, avatarOptions } from "@/server/auth/accounts";
import { listApiTokens, tokenTargets } from "@/server/auth/api-tokens";
import { SignInMethods } from "@/client/components/SignInMethods";
import { oauthProviders } from "@/server/auth/config";
import { requireUser } from "@/server/auth/session";
import { connectDb } from "@/server/db/connect";
import { UserModel, isEmailVerified, type UserDoc } from "@/server/db/models";
import { configuredSiteUrl, contactEmail } from "@/server/env";

export const metadata: Metadata = { title: "Account · Maple Flow" };

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 }, mb: 3 }}>
      <Typography variant="h6" component="h2" sx={{ mb: 2 }}>
        {title}
      </Typography>
      {children}
    </Paper>
  );
}

/** This site's address, for the API Tokens setup command: the configured one, else this request's. */
async function siteUrl(): Promise<string> {
  const configured = configuredSiteUrl();
  if (configured) return configured;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

/** /account: your name, how you sign in, your password and your API tokens. */
export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; linked?: string; error?: string; provider?: string }>;
}) {
  const sessionUser = await requireUser("/account");
  await connectDb();
  const user = await UserModel.findById(sessionUser.id).lean<UserDoc>();
  if (!user) return null;
  const { saved, linked, error, provider } = await searchParams;
  const unlinked = new Set<string>(user.unlinkedProviders ?? []);
  const providerName = (id?: string) => oauthProviders.find((p) => p.id === id)?.name ?? "That";
  const methods = new Set(user.signInMethods ?? []);
  const hasPassword = !!user.passwordHash;
  const verified = isEmailVerified(user);
  const [tokens, targets, site] = await Promise.all([
    listApiTokens(sessionUser.id),
    tokenTargets(sessionUser.id),
    siteUrl(),
  ]);

  return (
    <AppShell user={sessionUser}>
      <PageContainer>
        <Typography variant="h5" component="h1" sx={{ fontWeight: 700, mb: 3 }}>
          Account
        </Typography>

        <Section title="Profile">
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {user.email}
            {verified ? "" : " (not confirmed yet)"}
          </Typography>
          <NameForm name={user.name ?? ""} />
        </Section>

        <Section title="Avatar">
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            How your teammates see you, whichever way you sign in.
          </Typography>
          <AvatarSetting
            person={{ name: user.name, email: user.email }}
            current={user.image}
            options={avatarOptions(user)}
          />
        </Section>

        <Section title="Sign-In Methods">
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Google and GitHub sign in here when they use {user.email}, or when you link them below
            (a linked one can use a different email).
          </Typography>
          {linked && (
            <Alert severity="success" sx={{ mb: 2 }}>
              {providerName(linked)} is linked. You can now sign in with it.
            </Alert>
          )}
          {error === "AlreadyLinked" && (
            <Alert severity="error" sx={{ mb: 2 }}>
              That {providerName(provider)} account already signs in to another Maple Flow account,
              so it wasn&apos;t linked. Unlink it there first, or link a different one.
            </Alert>
          )}
          <SignInMethods
            providers={oauthProviders.map((p) => ({
              ...p,
              status: unlinked.has(p.id) ? "unlinked" : methods.has(p.id) ? "linked" : "unused",
              // Shown when it's a different address from the account's own.
              linkedEmail:
                user.linkedAccounts?.find((a) => a.provider === p.id && a.email !== user.email)
                  ?.email ?? null,
            }))}
            hasPassword={hasPassword}
            activeCount={activeSignInMethods(user).length}
          />
        </Section>

        <Section title={hasPassword ? "Change Password" : "Set a Password"}>
          {saved === "password" && (
            <Alert severity="success" sx={{ mb: 2 }}>
              Password saved. You&apos;ve been signed out on your other devices.
            </Alert>
          )}
          {!hasPassword && !verified ? (
            <Typography variant="body2">
              Confirm your email first, using the link we sent you.
            </Typography>
          ) : (
            <>
              {!hasPassword && (
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                  Add a password to also sign in with your email instead of Google or GitHub.
                </Typography>
              )}
              <SavePasswordForm hasPassword={hasPassword} />
            </>
          )}
        </Section>

        <Section title="API Tokens">
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Let Claude Code, other AI agents and your own scripts work on your boards. A token acts
            as you, only on the boards you choose.
          </Typography>
          <ApiTokens
            tokens={tokens}
            targets={targets}
            mcpUrl={`${site}/api/mcp`}
            graphqlUrl={`${site}/api/graphql`}
            verified={verified}
          />
        </Section>

        <Section title="Your Data">
          <Typography variant="body2" color="text.secondary">
            How Maple Flow handles your information is in the{" "}
            <Link href="/privacy">Privacy Policy</Link>, and the rules for using it are in the{" "}
            <Link href="/terms">Terms of Use</Link>. To get a copy of your information or delete
            your account, email <a href={`mailto:${contactEmail()}`}>{contactEmail()}</a> from{" "}
            {user.email}.
          </Typography>
        </Section>
      </PageContainer>
    </AppShell>
  );
}
