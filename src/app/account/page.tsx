import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import RadioButtonUncheckedIcon from "@mui/icons-material/RadioButtonUnchecked";
import Alert from "@mui/material/Alert";
import Paper from "@mui/material/Paper";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AppShell } from "@/client/components/AppShell";
import { NameForm, SavePasswordForm } from "@/client/components/AuthForms";
import { AvatarSetting } from "@/client/components/AvatarPicker";
import { PageContainer } from "@/client/components/OrgPages";
import { avatarOptions } from "@/server/auth/accounts";
import { oauthProviders } from "@/server/auth/config";
import { requireUser } from "@/server/auth/session";
import { connectDb } from "@/server/db/connect";
import { UserModel, isEmailVerified, type UserDoc } from "@/server/db/models";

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

/** One way to sign in, ticked once it's been used. */
function Method({ name, used, note }: { name: string; used: boolean; note: string }) {
  return (
    <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
      {used ? (
        <CheckCircleIcon fontSize="small" color="success" titleAccess="Used" />
      ) : (
        <RadioButtonUncheckedIcon fontSize="small" color="disabled" titleAccess="Not used yet" />
      )}
      <Typography sx={{ minWidth: 72, fontWeight: 600 }}>{name}</Typography>
      <Typography variant="body2" color="text.secondary">
        {note}
      </Typography>
    </Stack>
  );
}

/** /account: your name, how you sign in, and your password. */
export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string }>;
}) {
  const sessionUser = await requireUser();
  await connectDb();
  const user = await UserModel.findById(sessionUser.id).lean<UserDoc>();
  if (!user) return null;
  const { saved } = await searchParams;
  const methods = new Set(user.signInMethods ?? []);
  const hasPassword = !!user.passwordHash;
  const verified = isEmailVerified(user);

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
            They all lead to this account as long as they use {user.email}.
          </Typography>
          <Stack spacing={1.5}>
            {oauthProviders.map((p) => (
              <Method
                key={p.id}
                name={p.name}
                used={methods.has(p.id)}
                note={methods.has(p.id) ? "Used to sign in" : "Not used yet"}
              />
            ))}
            <Method
              name="Password"
              used={hasPassword}
              note={hasPassword ? "Set" : "Not set: add one below"}
            />
          </Stack>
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
      </PageContainer>
    </AppShell>
  );
}
