// Ably's server package: its traffic isn't counted as one of the account's monthly active users.
import { createHttpClient, type PubSubHttpClient, type TokenRequest } from "@ably/pubsub-server";
import { CHANGED_EVENT, type ChangedMessage } from "../../lib/realtime";
import { boardChannel } from "./config";

/** How long a browser's Ably token lasts; Ably asks for a new one (same board) before then. */
const TOKEN_TTL_MS = 60 * 60 * 1000;

let cached: { key: string; client: PubSubHttpClient } | undefined;

/** The server's Ably REST client (no open connection: each call is one HTTPS request). */
function rest(): PubSubHttpClient {
  const key = process.env.ABLY_API_KEY?.trim();
  if (!key) throw new Error("ABLY_API_KEY isn't set");
  if (cached?.key !== key) cached = { key, client: createHttpClient({ key }) };
  return cached.client;
}

/** Send "changed" on each board's channel. */
export async function publishToAbly(boardIds: string[], message: ChangedMessage) {
  const client = rest();
  await Promise.all(
    boardIds.map((id) => client.channels.get(boardChannel(id)).publish(CHANGED_EVENT, message)),
  );
}

/**
 * A signed token request that lets the browser connect as `userId` (so presence can't be
 * faked) and subscribe to, or show itself present on, one board's channel. The caller checks
 * that the user can open the board. Signed locally: no request to Ably. The token is for a
 * device (no server claim), and carries the client id Ably requires of every device.
 *
 * Presence is always allowed: a browser only enters it while the board's Show Viewers is on,
 * and entering can only ever announce the caller.
 */
export function createBoardToken(userId: string, boardId: string): Promise<TokenRequest> {
  return rest().auth.createTokenRequest({
    clientId: userId,
    capability: { [boardChannel(boardId)]: ["subscribe", "presence"] },
    ttl: TOKEN_TTL_MS,
  });
}
