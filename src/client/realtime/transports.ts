import type { PubSubClient, RealtimeChannel } from "@ably/pubsub-device";
import { CHANGED_EVENT, type ChangedMessage } from "@/lib/realtime";

/** What a live connection reports. */
export type LiveHandlers = {
  /** Someone changed the board; `origin` is the tab that did. */
  onChanged(origin: string | null): void;
  /** The connection came back after dropping: anything could have changed meanwhile. */
  onReconnected(): void;
  /** Who's present on the board now (user ids, possibly with repeats). */
  onPresence(userIds: string[]): void;
};

export type LiveConnection = {
  /** Show this user as present on the board, or stop (Show Viewers on or off). */
  setPresent(present: boolean): void;
  close(): void;
};

/**
 * Development and tests: the server's Server-Sent Events stand-in for Ably. Presence is part
 * of the stream's address, so switching it reopens the stream.
 */
export function connectLocal(
  boardId: string,
  present: boolean,
  handlers: LiveHandlers,
): LiveConnection {
  let source: EventSource | null = null;
  let current = present;

  function open() {
    source?.close();
    const params = new URLSearchParams({ board: boardId, present: current ? "1" : "0" });
    const s = new EventSource(`/api/realtime/local?${params}`);
    let opened = false;
    s.addEventListener("open", () => {
      // The browser reconnects by itself after a drop; catch up on what was missed.
      if (opened) handlers.onReconnected();
      opened = true;
    });
    s.addEventListener("changed", (e) => {
      handlers.onChanged((JSON.parse((e as MessageEvent).data) as ChangedMessage).origin ?? null);
    });
    s.addEventListener("presence", (e) => {
      handlers.onPresence((JSON.parse((e as MessageEvent).data) as { userIds: string[] }).userIds);
    });
    source = s;
  }

  open();
  return {
    setPresent(next) {
      if (next === current || !source) return;
      current = next;
      open();
    },
    close() {
      source?.close();
      source = null;
    },
  };
}

/**
 * Production: Ably, through its package for end users' devices (each browser counts as one of
 * the account's monthly active users). The library loads only when a board opens. The browser gets a token for
 * this one board from /api/realtime/token, which checks that the user can open it.
 */
export function connectAbly(
  boardId: string,
  channelName: string,
  present: boolean,
  handlers: LiveHandlers,
): LiveConnection {
  let closed = false;
  let wantPresent = present;
  let client: PubSubClient | null = null;
  let channel: RealtimeChannel | null = null;

  const reportPresence = () => {
    if (!channel || !wantPresent) return;
    channel.presence
      .get()
      .then((members) => {
        if (wantPresent) handlers.onPresence(members.map((m) => m.clientId));
      })
      .catch(() => {});
  };

  function applyPresence() {
    if (!channel) return;
    const presence = channel.presence;
    if (wantPresent) {
      presence.subscribe(reportPresence).catch(warn);
      presence.enter().then(reportPresence, warn);
    } else {
      presence.unsubscribe();
      presence.leave().catch(() => {});
      handlers.onPresence([]);
    }
  }

  void import("@ably/pubsub-device").then((Ably) => {
    if (closed) return;
    client = Ably.createClient({
      authCallback: (_params, callback) => {
        fetch(`/api/realtime/token?${new URLSearchParams({ board: boardId })}`, {
          credentials: "same-origin",
          cache: "no-store",
        })
          .then(async (res) => {
            if (res.ok) callback(null, await res.json());
            // Signed out or no longer on the board: a 403 makes Ably stop instead of retrying.
            else callback(new Ably.ErrorInfo("Live updates aren't available", 40300, 403), null);
          })
          .catch((err) => callback(String(err), null));
      },
    });
    let connectedBefore = false;
    client.connection.on("connected", () => {
      if (connectedBefore) handlers.onReconnected();
      connectedBefore = true;
    });
    channel = client.channels.get(channelName);
    channel
      .subscribe(CHANGED_EVENT, (message) => {
        handlers.onChanged((message.data as ChangedMessage | undefined)?.origin ?? null);
      })
      .catch(warn);
    if (wantPresent) applyPresence();
  }, warn);

  return {
    setPresent(next) {
      if (next === wantPresent) return;
      wantPresent = next;
      applyPresence();
    },
    close() {
      closed = true;
      client?.close();
      client = null;
      channel = null;
    },
  };
}

function warn(err: unknown) {
  console.warn("[live updates]", err);
}
