import Typography from "@mui/material/Typography";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthCard, AuthLink, AuthLinks } from "@/client/components/AuthCard";
import { SignUpForm } from "@/client/components/AuthForms";
import { auth, oauthProviders } from "@/server/auth/config";
import { OAuthButtons } from "../oauth-buttons";

export const metadata: Metadata = { title: "Create Account · Maple Flow" };

export default async function SignUpPage() {
  if ((await auth())?.user?.id) redirect("/");
  return (
    <AuthCard
      title="Create Account"
      subtitle={
        oauthProviders.length > 0
          ? `Sign up with ${oauthProviders.map((p) => p.name).join(", ")} or your email.`
          : "Sign up with your email. We'll send a link to confirm it."
      }
    >
      <OAuthButtons />
      <SignUpForm />
      <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center" }}>
        By creating an account, you agree to the <Link href="/terms">Terms of Use</Link> and{" "}
        <Link href="/privacy">Privacy Policy</Link>.
      </Typography>
      <AuthLinks>
        <AuthLink href="/signin">Sign In Instead</AuthLink>
      </AuthLinks>
    </AuthCard>
  );
}
