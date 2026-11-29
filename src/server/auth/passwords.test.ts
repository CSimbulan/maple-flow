import { describe, expect, it } from "vitest";
import { hashPassword, hashToken, newToken, passwordSchema, verifyPassword } from "./passwords";

describe("passwords", () => {
  it("verifies the right password and rejects others", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("correct horse battery", hash)).toBe(true);
    expect(await verifyPassword("correct horse batterY", hash)).toBe(false);
  });

  it("salts each hash", async () => {
    expect(await hashPassword("same password")).not.toBe(await hashPassword("same password"));
  });

  it("rejects malformed hashes instead of throwing", async () => {
    for (const bad of [
      "",
      "plain",
      "scrypt$16384$8$1$$",
      "bcrypt$x$y",
      "scrypt$abc$8$1$c2FsdA$a2V5",
    ]) {
      expect(await verifyPassword("anything", bad)).toBe(false);
    }
  });

  it("needs 8 to 128 characters", () => {
    expect(passwordSchema.safeParse("short").success).toBe(false);
    expect(passwordSchema.safeParse("long enough").success).toBe(true);
    expect(passwordSchema.safeParse("x".repeat(129)).success).toBe(false);
  });
});

describe("tokens", () => {
  it("stores only a hash of the emailed token", () => {
    const { token, tokenHash } = newToken();
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(tokenHash).toBe(hashToken(token));
    expect(tokenHash).not.toContain(token);
    expect(newToken().token).not.toBe(token);
  });
});
