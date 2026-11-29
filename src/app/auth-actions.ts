"use server";

import { AuthError } from "next-auth";
import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import {
  AccountError,
  TooManySignInAttempts,
  changePassword,
  chooseAvatar,
  requestPasswordEmail,
  resendVerification,
  resetPassword,
  setPassword,
  signUp,
  startLink,
  unlinkProvider,
  updateName,
} from "@/server/auth/accounts";
import { safeReturnPath } from "@/lib/return-path";
import { configuredSiteUrl } from "@/server/env";
import { clientIp, FORM_LIMITS, hitLimit, TOO_MANY_FROM_NETWORK } from "@/server/rate-limit";
import { LINK_COOKIE } from "@/server/auth/link-cookie";
import { auth, signIn, TOO_MANY_ATTEMPTS } from "@/server/auth/config";

// Server actions for the sign-in, sign-up, password and Account pages. Each returns a FormState
// for useActionState; success usually ends in a redirect (thrown by signIn) instead.

export type FormState = {
  error?: string;
  message?: string;
  /**
   * What was typed in the form's text fields (never passwords). React clears a form after its
   * action runs, so the fields refill from these after an error.
   */
  values?: Record<string, string>;
} | null;

/**
 * The site's address for emailed links: AUTH_URL or the Vercel deployment's own address (see
 * configuredSiteUrl), else, locally, this request's origin.
 */
async function baseUrl(): Promise<string> {
  const configured = configuredSiteUrl();
  if (configured) return configured;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

/**
 * Whether this visitor has used a form that creates accounts or sends email too often lately
 * (see FORM_LIMITS). Only applies where the host says who the visitor is.
 */
async function overFormLimit(form: keyof typeof FORM_LIMITS): Promise<boolean> {
  const ip = clientIp(await headers());
  if (!ip) return false;
  const { max, windowMs } = FORM_LIMITS[form];
  return hitLimit(`${form}:${ip}`, max, windowMs);
}

const field = (formData: FormData, name: string) => {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
};

const EMAIL_FAILED = "We couldn't send the email just now. Try again in a few minutes.";

/** Sign in with email and password; on success this redirects (signIn throws the redirect). */
async function passwordSignIn(email: string, password: string, redirectTo = "/") {
  await signIn("password", { email, password, redirectTo });
}

/** The form's non-password text fields, to refill it after an error. */
const kept = (formData: FormData, names: string[]) =>
  Object.fromEntries(names.map((name) => [name, field(formData, name)]));

/**
 * Turn an AccountError into a message for the form, keeping what was typed in `values`;
 * anything else is a real failure.
 */
function failure(err: unknown, values?: Record<string, string>): FormState {
  if (err instanceof AccountError) return { error: err.message, values };
  if (err instanceof AuthError && (err as { code?: string }).code === TOO_MANY_ATTEMPTS) {
    return { error: new TooManySignInAttempts().message, values };
  }
  if (err instanceof AuthError) return { error: "Wrong email or password.", values };
  throw err;
}

export async function signInWithPassword(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    await passwordSignIn(
      field(formData, "email"),
      field(formData, "password"),
      safeReturnPath(field(formData, "next")) ?? "/",
    );
  } catch (err) {
    return failure(err, kept(formData, ["email"]));
  }
  return null;
}

export async function signUpAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const email = field(formData, "email");
  const password = field(formData, "password");
  if (await overFormLimit("signUp")) {
    return { error: TOO_MANY_FROM_NETWORK, values: kept(formData, ["name", "email"]) };
  }
  try {
    const result = await signUp(
      { name: field(formData, "name"), email, password },
      await baseUrl(),
    );
    if (result.status === "check-inbox") {
      const values = kept(formData, ["name", "email"]);
      return result.email === "failed"
        ? { values, error: EMAIL_FAILED }
        : {
            values,
            message:
              "That email already signs in with Google or GitHub. We sent it a link to add a " +
              "password; open it to finish.",
          };
    }
  } catch (err) {
    return failure(err, kept(formData, ["name", "email"]));
  }
  // Signed in straight away; the banner asks them to confirm their email.
  try {
    await passwordSignIn(email, password, "/");
  } catch (err) {
    return failure(err);
  }
  return null;
}

export async function forgotPasswordAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  if (await overFormLimit("passwordEmail")) {
    return { error: TOO_MANY_FROM_NETWORK, values: kept(formData, ["email"]) };
  }
  try {
    await requestPasswordEmail(field(formData, "email"), await baseUrl());
  } catch (err) {
    return failure(err, kept(formData, ["email"]));
  }
  return {
    message: "If an account uses that email, we sent it a link to reset the password.",
  };
}

export async function resetPasswordAction(
  token: string,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const password = field(formData, "password");
  let email: string | null;
  try {
    email = await resetPassword(token, password);
  } catch (err) {
    return failure(err);
  }
  if (!email) return { error: "This link has expired or was already used. Ask for a new one." };
  try {
    await passwordSignIn(email, password, "/");
  } catch (err) {
    return failure(err);
  }
  return null;
}

export async function resendVerificationAction(): Promise<FormState> {
  const session = await auth();
  if (!session?.user?.id) return { error: "Sign in first." };
  const outcome = await resendVerification(session.user.id, await baseUrl());
  if (outcome === "sent") return { message: "Sent. Check your inbox." };
  if (outcome === "throttled") return { error: "We just sent one. Wait a minute, then try again." };
  if (outcome === "failed") return { error: EMAIL_FAILED };
  return { message: "Your email is already confirmed." };
}

/**
 * Set or change the password from the Account page. Other sessions are signed out; this one
 * signs in again with the new password so it carries on.
 */
export async function savePasswordAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await auth();
  if (!session?.user?.id || !session.user.email) return { error: "Sign in first." };
  const next = field(formData, "password");
  try {
    if (formData.has("current")) {
      await changePassword(session.user.id, field(formData, "current"), next);
    } else {
      await setPassword(session.user.id, next);
    }
  } catch (err) {
    return failure(err);
  }
  try {
    await passwordSignIn(session.user.email, next, "/account?saved=password");
  } catch (err) {
    return failure(err);
  }
  return null;
}

export async function updateNameAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await auth();
  if (!session?.user?.id) return { error: "Sign in first." };
  try {
    await updateName(session.user.id, field(formData, "name"));
  } catch (err) {
    return failure(err, kept(formData, ["name"]));
  }
  revalidatePath("/account");
  return { message: "Saved.", values: kept(formData, ["name"]) };
}

/** Use one of the account's avatar options (a provider photo or initials). */
export async function chooseAvatarAction(source: string): Promise<FormState> {
  const session = await auth();
  if (!session?.user?.id) return { error: "Sign in first." };
  try {
    await chooseAvatar(session.user.id, source);
  } catch (err) {
    return failure(err);
  }
  return null;
}

/** Switch Google or GitHub off for this account (it can be linked again). */
export async function unlinkProviderAction(provider: string): Promise<FormState> {
  const session = await auth();
  if (!session?.user?.id) return { error: "Sign in first." };
  try {
    await unlinkProvider(session.user.id, provider);
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/account");
  return null;
}

/**
 * Link Google or GitHub: remember the request in a short-lived cookie, then send them through
 * the provider's sign-in, which comes back to the Account page.
 */
export async function linkProviderAction(provider: string): Promise<FormState> {
  const session = await auth();
  if (!session?.user?.id) return { error: "Sign in first." };
  let value: string;
  try {
    value = await startLink(session.user.id, provider);
  } catch (err) {
    return failure(err);
  }
  (await cookies()).set(LINK_COOKIE, value, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 10 * 60,
  });
  await signIn(provider, { redirectTo: `/account?linked=${provider}` });
  return null;
}
