"use client";

import { useCallback, useSyncExternalStore } from "react";

/**
 * Which sidebar sections (Favorites, Workspaces, Projects, Shared with Me) are open. They start
 * collapsed and remember the viewer's last choice per browser. The sidebar is rendered twice (the
 * desktop rail and the mobile drawer), so both read one store.
 */

const storageKey = (section: string) => `mf-sidebar-open:${section}`;
// The value per section once read or set, so the toggle still works when storage is blocked.
const values = new Map<string, boolean>();
const listeners = new Set<() => void>();

function read(section: string): boolean {
  let open = values.get(section);
  if (open === undefined) {
    try {
      open = localStorage.getItem(storageKey(section)) === "open";
    } catch {
      open = false;
    }
    values.set(section, open);
  }
  return open;
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => listeners.delete(notify);
}

/** [open, toggle] for a sidebar section; collapsed until the viewer opens it. */
export function useSectionOpen(section: string): [boolean, () => void] {
  const open = useSyncExternalStore(
    subscribe,
    () => read(section),
    // On the server, and in the first browser render, sections are collapsed.
    () => false,
  );
  const toggle = useCallback(() => {
    const next = !read(section);
    values.set(section, next);
    try {
      if (next) localStorage.setItem(storageKey(section), "open");
      else localStorage.removeItem(storageKey(section));
    } catch {
      // Can't save (private window, full storage): it still applies until the page reloads.
    }
    listeners.forEach((notify) => notify());
  }, [section]);
  return [open, toggle];
}
