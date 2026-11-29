// Board card search: which cards match a search, used by the board page's Search Cards.

type Searchable = { title: string; description?: string | null };

/** Whether a card's title or description contains `query`, ignoring case. Blank matches none. */
export function matchesSearch(card: Searchable, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return false;
  return card.title.toLowerCase().includes(q) || !!card.description?.toLowerCase().includes(q);
}

/** Every matching card with its list, in board order (list by list, top to bottom). */
export function searchCards<L extends { cards: readonly Searchable[] }>(
  lists: readonly L[],
  query: string,
): { card: L["cards"][number]; list: L }[] {
  if (!query.trim()) return [];
  return lists.flatMap((list) =>
    list.cards.filter((card) => matchesSearch(card, query)).map((card) => ({ card, list })),
  );
}
