import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Divider from "@mui/material/Divider";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthCard, AuthLink, AuthLinks } from "@/client/components/AuthCard";
import { PasswordSignInForm } from "@/client/components/AuthForms";
import { auth, devLoginEnabled, oauthProviders } from "@/server/auth/config";
import { OAuthButtons, signInWith } from "../oauth-buttons";

export const metadata: Metadata = { title: "Sign In · Maple Flow" };

const ERRORS: Record<string, string> = {
  CredentialsSignin: "Wrong email or password.",
  UnverifiedEmail:
    "That account's email isn't verified with the provider yet. Verify it there, then try again.",
  OAuthAccountNotLinked: "That email is already linked to another sign-in method.",
  AccessDenied: "Sign-in was cancelled or isn't allowed.",
};

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; provider?: string }>;
}) {
  if ((await auth())?.user?.id) redirect("/");
  const { error, provider } = await searchParams;
  const providerName = oauthProviders.find((p) => p.id === provider)?.name ?? "That sign-in method";

  return (
    <AuthCard title="Maple Flow" subtitle="Sign in to see your boards.">
      {error && (
        <Alert severity="error">
          {error === "Unlinked"
            ? `${providerName} is unlinked from this account. Sign in another way, then link it again from your Account page.`
            : (ERRORS[error] ?? "Sign-in failed. Try again.")}
        </Alert>
      )}

      <OAuthButtons />

      <PasswordSignInForm />
      <AuthLinks>
        <AuthLink href="/forgot-password">Forgot Password?</AuthLink>
        <AuthLink href="/signup">Create Account</AuthLink>
      </AuthLinks>

      {devLoginEnabled && (
        <>
          <Divider>development</Divider>
          <form
            action={async (formData: FormData) => {
              "use server";
              await signInWith("dev", { email: formData.get("email") });
            }}
          >
            <Stack spacing={1.5}>
              <TextField
                name="email"
                type="email"
                label="Dev Email"
                required
                fullWidth
                helperText="Development only: signs in with just an email."
              />
              <Button type="submit" variant="outlined" size="large">
                Sign In (Dev)
              </Button>
            </Stack>
          </form>
        </>
      )}
    </AuthCard>
  );
}
