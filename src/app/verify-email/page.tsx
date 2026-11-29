import Alert from "@mui/material/Alert";
import type { Metadata } from "next";
import { AuthButtonLink, AuthCard } from "@/client/components/AuthCard";
import { verifyEmail } from "@/server/auth/accounts";

export const metadata: Metadata = { title: "Confirm Email · Maple Flow" };

/**
 * Opened from the confirmation email. Works signed in or out: a signed-in session picks up the
 * confirmation on its next request (unconfirmed sessions re-check every time).
 */
export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  const userId = token ? await verifyEmail(token) : null;
  return (
    <AuthCard title={userId ? "Email Confirmed" : "Link Expired"}>
      {userId ? (
        <Alert severity="success">Thanks, your email is confirmed.</Alert>
      ) : (
        <Alert severity="error">
          This link has expired or was already used. Sign in and use Resend in the banner to get a
          new one.
        </Alert>
      )}
      <AuthButtonLink href="/">Go to Maple Flow</AuthButtonLink>
    </AuthCard>
  );
}
