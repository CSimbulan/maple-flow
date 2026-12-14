import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as health } from "../src/app/api/health/route";
import { connectDb } from "../src/server/db/connect";
import { RateLimitModel } from "../src/server/db/models";
import { sendEmail } from "../src/server/email";
import { configuredSiteUrl, contactEmail, missingProductionEnv } from "../src/server/env";
import { clientIp, hitLimit } from "../src/server/rate-limit";

let mongo: MongoMemoryServer;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongo.getUri("maple-flow-deploy-test");
  await connectDb(process.env.MONGODB_URI);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await RateLimitModel.deleteMany({});
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

const PRODUCTION = {
  NODE_ENV: "production",
  MONGODB_URI: "mongodb+srv://x",
  AUTH_SECRET: "s",
  AUTH_URL: "https://mapleflow.app",
  BREVO_API_KEY: "k",
  EMAIL_FROM: "Maple Flow <noreply@mapleflow.app>",
  CONTACT_EMAIL: "privacy@mapleflow.app",
  ABLY_API_KEY: "app.key:secret",
};

describe("production settings", () => {
  it("lists what's missing only in production", () => {
    expect(missingProductionEnv({ NODE_ENV: "development" })).toEqual([]);
    expect(missingProductionEnv(PRODUCTION)).toEqual([]);
    expect(
      missingProductionEnv({ ...PRODUCTION, BREVO_API_KEY: " ", AUTH_URL: undefined }),
    ).toEqual(["BREVO_API_KEY", "AUTH_URL"]);
    // Without Ably, nobody sees anyone else's changes until they reload.
    expect(missingProductionEnv({ ...PRODUCTION, ABLY_API_KEY: "" })).toEqual(["ABLY_API_KEY"]);
    // Vercel previews have their own address, so AUTH_URL isn't needed there.
    expect(missingProductionEnv({ ...PRODUCTION, AUTH_URL: "", VERCEL_ENV: "preview" })).toEqual(
      [],
    );
  });

  it("shows the contact email, with a placeholder locally", () => {
    expect(contactEmail({ CONTACT_EMAIL: " privacy@mapleflow.app " })).toBe(
      "privacy@mapleflow.app",
    );
    expect(contactEmail({})).toBe("privacy@example.com");
  });

  it("builds emailed links from AUTH_URL, then the Vercel address, never a request header", () => {
    expect(configuredSiteUrl({ AUTH_URL: "https://mapleflow.app/some/path" })).toBe(
      "https://mapleflow.app",
    );
    expect(configuredSiteUrl({ VERCEL_URL: "maple-flow-abc.vercel.app" })).toBe(
      "https://maple-flow-abc.vercel.app",
    );
    expect(configuredSiteUrl({ AUTH_URL: "not a url", VERCEL_URL: "x.vercel.app" })).toBe(
      "https://x.vercel.app",
    );
    expect(configuredSiteUrl({})).toBeNull();
  });

  it("refuses to send email without a key in production instead of logging it", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("BREVO_API_KEY", "");
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    await expect(
      sendEmail({ to: "a@example.com", subject: "Reset", text: "secret link", html: "" }),
    ).rejects.toThrow("BREVO_API_KEY");
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });
});

describe("rate limits", () => {
  it("allows `max` uses per window, then refuses, per key", async () => {
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await hitLimit("signUp:1.2.3.4", 3, 60_000));
    expect(results).toEqual([false, false, false, true]);
    expect(await hitLimit("signUp:5.6.7.8", 3, 60_000)).toBe(false);
  });

  it("starts over when the window ends", async () => {
    for (let i = 0; i < 4; i++) await hitLimit("k", 3, 60_000);
    await RateLimitModel.updateOne({ key: "k" }, { expiresAt: new Date(Date.now() - 1000) });
    expect(await hitLimit("k", 3, 60_000)).toBe(false);
    expect((await RateLimitModel.findOne({ key: "k" }).lean())!.count).toBe(1);
  });

  it("counts uses that arrive at the same time", async () => {
    const results = await Promise.all(
      Array.from({ length: 6 }, () => hitLimit("burst", 3, 60_000)),
    );
    expect(results.filter((over) => over)).toHaveLength(3);
    expect((await RateLimitModel.findOne({ key: "burst" }).lean())!.count).toBe(6);
  });

  it("takes the visitor's address from the host's headers", () => {
    const headers = (h: Record<string, string>) => new Headers(h);
    expect(clientIp(headers({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }))).toBe("203.0.113.7");
    expect(clientIp(headers({ "x-real-ip": "198.51.100.2" }))).toBe("198.51.100.2");
    expect(clientIp(headers({}))).toBeNull();
  });
});

describe("health check", () => {
  it("is ok when the database answers", async () => {
    const res = await health();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ ok: true });
  });

  it("names missing production settings, without values", async () => {
    vi.stubEnv("NODE_ENV", "production");
    for (const [k, v] of Object.entries(PRODUCTION)) vi.stubEnv(k, v);
    vi.stubEnv("BREVO_API_KEY", "");
    const res = await health();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, problem: "Missing settings: BREVO_API_KEY" });
  });
});
