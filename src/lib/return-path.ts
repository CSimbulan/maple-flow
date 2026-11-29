/**
 * Where to go after signing in: the page someone opened while signed out, carried as `?next=`.
 * Only a path on this site is accepted, so a crafted link can't send people elsewhere.
 */
export function safeReturnPath(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 500) return null;
  // One leading slash: "//evil.example" and "/\evil.example" would leave the site.
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return null;
  // Control characters (tabs, newlines) are dropped by browsers and could hide a "//".
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  // Back to the auth pages would loop; the start page is the default anyway.
  if (/^\/(signin|signup)(\/|\?|$)/.test(value) || value === "/") return null;
  return value;
}

/** The Sign In page, set to come back to `next` (when it's a safe path) afterwards. */
export function signInPath(next?: string | null): string {
  const path = safeReturnPath(next);
  return path ? `/signin?next=${encodeURIComponent(path)}` : "/signin";
}
