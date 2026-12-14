// Framework-free (no next/*): used by the GraphQL server, the realtime routes and the tests.
import { boardChannelName, type RealtimeMode } from "../../lib/realtime";

type Env = Record<string, string | undefined>;

/**
 * Ably when ABLY_API_KEY is set; otherwise the in-process stand-in in development and tests
 * ("local"), and nothing in production, where several server instances can't share one.
 */
export function realtimeMode(env: Env = process.env): RealtimeMode {
  if (env.ABLY_API_KEY?.trim()) return "ably";
  return env.NODE_ENV === "production" ? "off" : "local";
}

/**
 * The first part of every channel name: the Vercel environment ("production", "preview"), or
 * "local". Previews have their own database, so they never share channels with production.
 */
export function channelNamespace(env: Env = process.env): string {
  return env.VERCEL_ENV?.trim() || "local";
}

/** A board's Ably channel, e.g. "production:board:<id>". */
export function boardChannel(boardId: string, env: Env = process.env): string {
  return boardChannelName(channelNamespace(env), boardId);
}
