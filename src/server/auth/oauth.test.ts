import { describe, expect, it } from "vitest";
import { oauthEmailVerified } from "./oauth";

const githubEmails = (emails: { email: string; verified: boolean }[], ok = true) =>
  (async () => new Response(JSON.stringify(emails), { status: ok ? 200 : 401 })) as typeof fetch;

describe("oauthEmailVerified", () => {
  it("trusts Google only when it says the email is verified", async () => {
    const email = "ann@example.com";
    expect(await oauthEmailVerified("google", { email, profile: { email_verified: true } })).toBe(
      true,
    );
    expect(await oauthEmailVerified("google", { email, profile: { email_verified: false } })).toBe(
      false,
    );
    expect(await oauthEmailVerified("google", { email, profile: {} })).toBe(false);
  });

  it("asks GitHub whether the sign-in email is one of the verified ones", async () => {
    const emails = [
      { email: "Ann@Example.com", verified: true },
      { email: "old@example.com", verified: false },
    ];
    const check = (email: string) =>
      oauthEmailVerified("github", { email, accessToken: "t" }, githubEmails(emails));
    expect(await check("ann@example.com")).toBe(true);
    expect(await check("old@example.com")).toBe(false);
    expect(await check("other@example.com")).toBe(false);
  });

  it("refuses GitHub without a token or when the API fails", async () => {
    const ok = githubEmails([{ email: "ann@example.com", verified: true }]);
    expect(await oauthEmailVerified("github", { email: "ann@example.com" }, ok)).toBe(false);
    expect(
      await oauthEmailVerified(
        "github",
        { email: "ann@example.com", accessToken: "t" },
        githubEmails([], false),
      ),
    ).toBe(false);
  });

  it("needs an email", async () => {
    expect(
      await oauthEmailVerified("google", { email: null, profile: { email_verified: true } }),
    ).toBe(false);
  });
});
