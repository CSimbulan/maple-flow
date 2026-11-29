import Alert from "@mui/material/Alert";
import type { Metadata } from "next";
import { AuthCard, AuthLink, AuthLinks } from "@/client/components/AuthCard";
import { ResetPasswordForm } from "@/client/components/AuthForms";

export const metadata: Metadata = { title: "Choose a Password · Maple Flow" };

/** Opened from the emailed link; the token is checked when the form is sent. */
export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  return (
    <AuthCard title="Choose a Password" subtitle="You'll be signed in once it's saved.">
      {token ? (
        <ResetPasswordForm token={token} />
      ) : (
        <Alert severity="error">This link is incomplete. Open the one in your email.</Alert>
      )}
      <AuthLinks>
        <AuthLink href="/forgot-password">Send a New Link</AuthLink>
        <AuthLink href="/signin">Back to Sign In</AuthLink>
      </AuthLinks>
    </AuthCard>
  );
}
