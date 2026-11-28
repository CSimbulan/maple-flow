// Orders for a project page's board tiles. Sorting happens in the browser and the choice is
// remembered per browser.

export const BOARD_SORTS = ["RECENT", "NAME", "NEWEST"] as const;

export type BoardSort = (typeof BOARD_SORTS)[number];

export const BOARD_SORT_LABELS: Record<BoardSort, string> = {
  RECENT: "Recent Activity",
  NAME: "Name",
  NEWEST: "Newest",
};

export const DEFAULT_BOARD_SORT: BoardSort = "RECENT";

/** What the orders look at. Dates are ISO strings, as the API returns them. */
export type BoardSortable = { title: string; createdAt: string; lastActivityAt: string };

type Compare = (a: BoardSortable, b: BoardSortable) => number;

const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
const byName: Compare = (a, b) => collator.compare(a.title, b.title);
const latest =
  (field: "createdAt" | "lastActivityAt"): Compare =>
  (a, b) =>
    Date.parse(b[field]) - Date.parse(a[field]) || byName(a, b);

const COMPARES: Record<BoardSort, Compare> = {
  RECENT: latest("lastActivityAt"),
  NAME: byName,
  NEWEST: latest("createdAt"),
};

/** The boards in the order `sort` puts them (a new array). */
export function sortBoards<T extends BoardSortable>(boards: readonly T[], sort: BoardSort): T[] {
  return [...boards].sort(COMPARES[sort]);
}

/** A stored value back to a sort, or the default if it isn't one. */
export function parseBoardSort(value: string | null | undefined): BoardSort {
  return (BOARD_SORTS as readonly string[]).includes(value ?? "")
    ? (value as BoardSort)
    : DEFAULT_BOARD_SORT;
}
