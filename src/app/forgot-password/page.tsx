import type { Metadata } from "next";
import { AuthCard, AuthLink, AuthLinks } from "@/client/components/AuthCard";
import { ForgotPasswordForm } from "@/client/components/AuthForms";

export const metadata: Metadata = { title: "Set a Password · Maple Flow" };

/** Also how someone who signed up with Google or GitHub adds a password while signed out. */
export default function ForgotPasswordPage() {
  return (
    <AuthCard
      title="Set a Password"
      subtitle="Enter your email and we'll send a link to choose a new password."
    >
      <ForgotPasswordForm />
      <AuthLinks>
        <AuthLink href="/signin">Back to Sign In</AuthLink>
      </AuthLinks>
    </AuthCard>
  );
}
