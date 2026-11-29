// Whether a Google or GitHub sign-in's email is verified by the provider. Emails join accounts
// together, so an unverified one would let someone sign in to another person's account.

type Fetch = typeof fetch;

export async function oauthEmailVerified(
  provider: string,
  {
    email,
    profile,
    accessToken,
  }: { email: string | null | undefined; profile?: Record<string, unknown>; accessToken?: string },
  fetchImpl: Fetch = fetch,
): Promise<boolean> {
  if (!email) return false;
  if (provider === "google") return profile?.email_verified === true;
  if (provider === "github") {
    // The profile doesn't say; ask GitHub which of the account's emails are verified.
    if (!accessToken) return false;
    const res = await fetchImpl("https://api.github.com/user/emails", {
      headers: { Authorization: `Bearer ${accessToken}`, "User-Agent": "maple-flow" },
    });
    if (!res.ok) return false;
    const emails = (await res.json()) as { email: string; verified: boolean }[];
    return emails.some((e) => e.verified && e.email.toLowerCase() === email.toLowerCase());
  }
  // Other providers (the Credentials ones) are checked elsewhere.
  return true;
}
