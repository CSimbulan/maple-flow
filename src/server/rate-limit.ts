// Fixed-window limits kept in MongoDB, so they hold across server instances (Vercel runs many).
// Framework-free, like the rest of src/server.

import { connectDb } from "./db/connect";
import { RateLimitModel } from "./db/models";

/**
 * Count one use of `key` and say whether it's over the limit: `max` uses per `windowMs`, the
 * window starting at the first use. Uses beyond the limit still count, so hammering doesn't
 * help. Returns true when this use should be refused.
 */
export async function hitLimit(key: string, max: number, windowMs: number): Promise<boolean> {
  await connectDb();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + windowMs);
  // A window that has ended starts over with this use.
  const restarted = await RateLimitModel.findOneAndUpdate(
    { key, expiresAt: { $lte: now } },
    { $set: { count: 1, expiresAt } },
    { returnDocument: "after" },
  ).lean();
  if (restarted) return restarted.count > max;
  try {
    const doc = await RateLimitModel.findOneAndUpdate(
      { key },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt } },
      { upsert: true, returnDocument: "after" },
    ).lean();
    return doc!.count > max;
  } catch (err) {
    // Two first uses at once both tried to create it: count this one on the one that won.
    if ((err as { code?: number }).code !== 11000) throw err;
    const doc = await RateLimitModel.findOneAndUpdate(
      { key },
      { $inc: { count: 1 } },
      { returnDocument: "after" },
    ).lean();
    return doc!.count > max;
  }
}

/**
 * The visitor's address from the request headers, for per-visitor limits. Vercel (like most
 * hosts) puts the real client first in X-Forwarded-For. Null without one (local development,
 * tests), where the limits don't apply.
 */
export function clientIp(headers: { get(name: string): string | null }): string | null {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || headers.get("x-real-ip")?.trim() || null;
}

/** Per-visitor limits on forms that create accounts or send email. */
export const FORM_LIMITS = {
  signUp: { max: 5, windowMs: 60 * 60 * 1000 },
  passwordEmail: { max: 5, windowMs: 60 * 60 * 1000 },
} as const;

export const TOO_MANY_FROM_NETWORK = "Too many attempts from your network. Try again later.";
