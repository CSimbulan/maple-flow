"use client";

import { useCallback, useSyncExternalStore } from "react";

/**
 * Whether a board shows the card count in each list's header. A per-person view setting, kept
 * in this browser's localStorage per board (shown unless turned off). Nothing is sent to the
 * server.
 */

const storageKey = (boardId: string) => `mf-card-counts:${boardId}`;
// The value per board once read or set, so the switch still works when storage is blocked.
const values = new Map<string, boolean>();
const listeners = new Set<() => void>();

function read(boardId: string): boolean {
  let shown = values.get(boardId);
  if (shown === undefined) {
    try {
      shown = localStorage.getItem(storageKey(boardId)) !== "hidden";
    } catch {
      shown = true;
    }
    values.set(boardId, shown);
  }
  return shown;
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => listeners.delete(notify);
}

/** [shown, setShown] for `boardId`'s card counts; every component using it updates together. */
export function useShowCardCounts(boardId: string): [boolean, (shown: boolean) => void] {
  const shown = useSyncExternalStore(
    subscribe,
    () => read(boardId),
    // On the server, and in the first browser render, they're shown.
    () => true,
  );
  const setShown = useCallback(
    (value: boolean) => {
      values.set(boardId, value);
      try {
        if (value) localStorage.removeItem(storageKey(boardId));
        else localStorage.setItem(storageKey(boardId), "hidden");
      } catch {
        // Can't save (private window, full storage): it still applies until the page reloads.
      }
      listeners.forEach((notify) => notify());
    },
    [boardId],
  );
  return [shown, setShown];
}
