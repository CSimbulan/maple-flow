// The in-process stand-in for Ably, used in development and tests (realtimeMode "local"). Only
// works within one server process, which is all `next dev` is.

export type LocalEvent =
  { type: "changed"; origin: string | null } | { type: "presence"; userIds: string[] };

type Listener = (event: LocalEvent) => void;

type Bus = {
  /** Board id → everyone listening to it. */
  listeners: Map<string, Set<Listener>>;
  /** Board id → the user of each listener that shows itself as present (Show Viewers). */
  present: Map<string, Map<Listener, string>>;
};

/**
 * Kept on globalThis: the GraphQL route (which publishes) and the stream route (which listens)
 * each load their own copy of this module in `next dev`, and both need the same bus.
 */
const bus: Bus = ((globalThis as { __mfRealtime?: Bus }).__mfRealtime ??= {
  listeners: new Map(),
  present: new Map(),
});

/** The users currently present on a board, each once. */
export function presentUserIds(boardId: string): string[] {
  return [...new Set(bus.present.get(boardId)?.values() ?? [])];
}

function broadcastPresence(boardId: string) {
  const event: LocalEvent = { type: "presence", userIds: presentUserIds(boardId) };
  for (const listener of bus.listeners.get(boardId) ?? []) listener(event);
}

/** Tell everyone listening to these boards that they changed. */
export function emitChanged(boardIds: string[], origin: string | null) {
  for (const boardId of boardIds) {
    for (const listener of bus.listeners.get(boardId) ?? []) {
      listener({ type: "changed", origin });
    }
  }
}

/**
 * Listen to a board's changes and presence. With `present`, `userId` counts as present until
 * the returned function is called. The listener gets the current presence straight away.
 */
export function subscribeLocal(
  boardId: string,
  userId: string,
  present: boolean,
  listener: Listener,
): () => void {
  let listeners = bus.listeners.get(boardId);
  if (!listeners) bus.listeners.set(boardId, (listeners = new Set()));
  listeners.add(listener);
  if (present) {
    let users = bus.present.get(boardId);
    if (!users) bus.present.set(boardId, (users = new Map()));
    users.set(listener, userId);
    broadcastPresence(boardId);
  } else {
    listener({ type: "presence", userIds: presentUserIds(boardId) });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) bus.listeners.delete(boardId);
    const users = bus.present.get(boardId);
    if (users?.delete(listener)) {
      if (users.size === 0) bus.present.delete(boardId);
      broadcastPresence(boardId);
    }
  };
}
