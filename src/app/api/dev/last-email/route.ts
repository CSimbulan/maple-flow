import { devLoginEnabled } from "@/server/auth/config";
import { outbox } from "@/server/email";

/**
 * Development only (with the dev login on and no BREVO_API_KEY): the last email that would have
 * been sent to `?to=`, so the e2e test can follow a confirmation link. 404 everywhere else.
 */
export function GET(request: Request) {
  if (!devLoginEnabled || process.env.BREVO_API_KEY) return new Response(null, { status: 404 });
  const to = new URL(request.url).searchParams.get("to")?.toLowerCase();
  const email = outbox.findLast((e) => !to || e.to === to);
  return email ? Response.json(email) : new Response(null, { status: 404 });
}
