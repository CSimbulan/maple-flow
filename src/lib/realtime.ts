// Live updates, shared by server and client (see src/server/realtime/ and src/client/realtime/).

/**
 * How live updates travel: through Ably in production, through an in-process stand-in
 * (Server-Sent Events) in development and tests, or not at all (production without a key).
 */
export type RealtimeMode = "ably" | "local" | "off";

/** Header carrying the browser tab's id with every GraphQL request, so it skips its own echo. */
export const CLIENT_ID_HEADER = "x-mf-client";

/** Name of the message sent on a board's channel after a change. */
export const CHANGED_EVENT = "changed";

/** What a "changed" message carries: only which tab made the change, never any content. */
export type ChangedMessage = { origin: string | null };

/**
 * A board's Ably channel, e.g. "production:board:<id>". The namespace is the deployment's
 * environment (see channelNamespace), so previews and production never share channels.
 */
export function boardChannelName(namespace: string, boardId: string): string {
  return `${namespace}:board:${boardId}`;
}

/** A tab id as sent in CLIENT_ID_HEADER, or null if missing or malformed. */
export function validClientId(value: string | null | undefined): string | null {
  return value && /^[A-Za-z0-9-]{1,64}$/.test(value) ? value : null;
}
