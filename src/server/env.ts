// Production settings: what has to be set, and the site's own address. Framework-free (no
// next/*), so the health check, instrumentation and tests can all use it.

type Env = Record<string, string | undefined>;

const isProduction = (env: Env) => env.NODE_ENV === "production";
/** Vercel preview deployments (one per pull request) have their own address in VERCEL_URL. */
const isVercelPreview = (env: Env) => env.VERCEL_ENV === "preview";

/**
 * The environment variables a production server needs that aren't set (an empty list in
 * development and tests). AUTH_URL isn't needed on Vercel previews, whose address changes.
 */
export function missingProductionEnv(env: Env = process.env): string[] {
  if (!isProduction(env)) return [];
  const required = [
    "MONGODB_URI",
    "AUTH_SECRET",
    "BREVO_API_KEY",
    "EMAIL_FROM",
    "CONTACT_EMAIL",
    // Live updates between people on a board (see src/server/realtime/).
    "ABLY_API_KEY",
  ];
  if (!isVercelPreview(env)) required.push("AUTH_URL");
  return required.filter((name) => !env[name]?.trim());
}

/**
 * Where people write about privacy, their account or the terms (shown on /privacy and /terms).
 * Required in production; locally a placeholder stands in.
 */
export function contactEmail(env: Env = process.env): string {
  return env.CONTACT_EMAIL?.trim() || "privacy@example.com";
}

/**
 * Which build is running, for bug reports: the commit's short hash and the Vercel environment
 * ("a1b2c3d (production)"), or "local" off Vercel.
 */
export function appVersion(env: Env = process.env): string {
  const sha = env.VERCEL_GIT_COMMIT_SHA?.trim().slice(0, 7);
  if (!sha) return "local";
  const where = env.VERCEL_ENV?.trim();
  return where ? `${sha} (${where})` : sha;
}

/**
 * The site's address for links in emails, e.g. "https://mapleflow.app": AUTH_URL, else the
 * deployment's own Vercel address, else null (the caller falls back to the request's Host,
 * which is only safe locally: a forged Host would put another site's address in the link).
 */
export function configuredSiteUrl(env: Env = process.env): string | null {
  const fromAuthUrl = env.AUTH_URL?.trim();
  if (fromAuthUrl) {
    try {
      return new URL(fromAuthUrl).origin;
    } catch {
      // Not a URL: ignore it here; Auth.js reports a bad AUTH_URL itself.
    }
  }
  const vercelUrl = env.VERCEL_URL?.trim();
  return vercelUrl ? `https://${vercelUrl}` : null;
}
