let id: string | undefined;

/**
 * This browser tab's id. It goes with every GraphQL request (CLIENT_ID_HEADER), and live updates
 * carry it back, so the tab that made a change doesn't refetch what it already has.
 */
export function tabId(): string {
  id ??=
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return id;
}
