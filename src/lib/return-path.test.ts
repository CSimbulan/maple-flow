import { describe, expect, it } from "vitest";
import { safeReturnPath, signInPath } from "./return-path";

describe("safeReturnPath", () => {
  it("keeps paths on this site", () => {
    expect(safeReturnPath("/b/123")).toBe("/b/123");
    expect(safeReturnPath("/w/1/p/2?card=3")).toBe("/w/1/p/2?card=3");
  });

  it("refuses anything that could leave the site", () => {
    for (const bad of [
      "https://evil.example",
      "//evil.example",
      String.raw`/\evil.example`,
      "/\t/evil.example",
      "evil.example",
      "",
      undefined,
      42,
    ]) {
      expect(safeReturnPath(bad)).toBeNull();
    }
  });

  it("skips the auth pages and the root", () => {
    expect(safeReturnPath("/signin")).toBeNull();
    expect(safeReturnPath("/signin?next=/b/1")).toBeNull();
    expect(safeReturnPath("/signup")).toBeNull();
    expect(safeReturnPath("/")).toBeNull();
    expect(safeReturnPath("/signing-off")).toBe("/signing-off");
  });
});

describe("signInPath", () => {
  it("adds a safe next and drops an unsafe one", () => {
    expect(signInPath("/b/1?card=2")).toBe("/signin?next=%2Fb%2F1%3Fcard%3D2");
    expect(signInPath("//evil.example")).toBe("/signin");
    expect(signInPath()).toBe("/signin");
  });
});
