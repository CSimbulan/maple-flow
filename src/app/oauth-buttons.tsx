import Button from "@mui/material/Button";
import Divider from "@mui/material/Divider";
import Stack from "@mui/material/Stack";
import { AuthError } from "next-auth";
import { redirect } from "next/navigation";
import { ProviderIcon } from "@/client/components/ProviderIcon";
import { oauthProviders, signIn } from "@/server/auth/config";

/** Signs in with `provider`; a failure comes back to Sign In with the error's type. */
export async function signInWith(provider: string, options: Record<string, unknown> = {}) {
  "use server";
  try {
    await signIn(provider, { ...options, redirectTo: "/" });
  } catch (err) {
    // signIn signals success by throwing a redirect; only handle real auth failures here.
    if (err instanceof AuthError) redirect(`/signin?error=${err.type}`);
    throw err;
  }
}

/**
 * "Continue with Google" / "Continue with GitHub" (those that are configured), each with its
 * logo, then an "or" divider before the email form. Used by Sign In and Create Account: either
 * one creates the account if it's new.
 */
export function OAuthButtons() {
  if (oauthProviders.length === 0) return null;
  return (
    <>
      <Stack spacing={1.5}>
        {oauthProviders.map((p) => (
          <form key={p.id} action={signInWith.bind(null, p.id, {})}>
            <Button
              type="submit"
              variant="outlined"
              fullWidth
              size="large"
              // GitHub's mark in black, not the button's red text color.
              startIcon={<ProviderIcon id={p.id} sx={{ color: "#000" }} />}
            >
              Continue with {p.name}
            </Button>
          </form>
        ))}
      </Stack>
      <Divider>or</Divider>
    </>
  );
}
