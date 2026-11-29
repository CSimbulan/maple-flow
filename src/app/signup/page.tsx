import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthCard, AuthLink, AuthLinks } from "@/client/components/AuthCard";
import { SignUpForm } from "@/client/components/AuthForms";
import { auth } from "@/server/auth/config";

export const metadata: Metadata = { title: "Create Account · Maple Flow" };

export default async function SignUpPage() {
  if ((await auth())?.user?.id) redirect("/");
  return (
    <AuthCard
      title="Create Account"
      subtitle="Sign up with your email. We'll send a link to confirm it."
    >
      <SignUpForm />
      <AuthLinks>
        <AuthLink href="/signin">Sign In Instead</AuthLink>
      </AuthLinks>
    </AuthCard>
  );
}
