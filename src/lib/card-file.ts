import { z } from "zod";
import { PRIORITIES, type Priority } from "./priority";

/**
 * The JSON file a list's cards are exported to and imported from: an array of cards, each with
 * a title and optionally a description, tag names, a priority and a due date, e.g.
 *
 *   [{ "title": "Fix login", "description": "…", "tags": ["Bug"], "priority": "HIGH",
 *      "dueDate": "2026-12-01" }]
 *
 * Tags go by name, so a file moves between boards; names the board doesn't have are skipped.
 * Used by the list menu (Export Cards / Import Cards) and checked again by importCards.
 */
export type CardFileCard = {
  title: string;
  description?: string;
  tags?: string[];
  priority?: Priority;
  /** A calendar date, "YYYY-MM-DD". */
  dueDate?: string;
};

/** The most cards one import adds. */
export const CARD_FILE_LIMIT = 200;

const cardSchema = z.object({
  title: z.string().trim().min(1, "needs a title").max(200, "title is over 200 characters"),
  description: z.string().max(10_000, "description is over 10,000 characters").nullish(),
  tags: z.array(z.string().trim().min(1).max(50)).max(50).nullish(),
  priority: z
    .enum(PRIORITIES, { error: `priority must be one of ${PRIORITIES.join(", ")}` })
    .nullish(),
  dueDate: z.iso.date({ error: "dueDate must look like 2026-12-31" }).nullish(),
});

export const cardFileSchema = z
  .array(cardSchema, { error: 'The file should hold a list of cards: [ { "title": … } ]' })
  .min(1, "The file has no cards.")
  .max(CARD_FILE_LIMIT, `A file can hold at most ${CARD_FILE_LIMIT} cards.`);

/** The cards, tidied: empty fields dropped, so each card is just what it sets. */
export function normalizeCards(cards: z.infer<typeof cardFileSchema>): CardFileCard[] {
  return cards.map((c) => ({
    title: c.title,
    ...(c.description ? { description: c.description } : {}),
    ...(c.tags?.length ? { tags: [...new Set(c.tags)] } : {}),
    ...(c.priority ? { priority: c.priority } : {}),
    ...(c.dueDate ? { dueDate: c.dueDate } : {}),
  }));
}

/** Read a card file's text: its cards, or a message saying what's wrong (and in which card). */
export function parseCardFile(text: string): { cards: CardFileCard[] } | { error: string } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { error: "This file isn't valid JSON." };
  }
  const result = cardFileSchema.safeParse(data);
  if (result.success) return { cards: normalizeCards(result.data) };
  const issue = result.error.issues[0];
  const [index, field] = issue.path;
  if (typeof index === "number") {
    const where = `Card ${index + 1}`;
    if (issue.code === "invalid_type" && field === undefined) {
      return { error: `${where} should be an object like { "title": … }.` };
    }
    if (field === "title" && issue.code === "invalid_type")
      return { error: `${where} needs a title.` };
    return { error: `${where}: ${issue.message}.` };
  }
  return { error: issue.message };
}

/** Cards as they're written to an export file (tags by name, due date as a calendar date). */
export function toCardFile(
  cards: readonly {
    title: string;
    description: string;
    tags: readonly { name: string }[];
    priority?: Priority | null;
    dueDate?: string | null;
  }[],
): CardFileCard[] {
  return normalizeCards(
    cards.map((c) => ({
      title: c.title,
      description: c.description,
      tags: c.tags.map((t) => t.name),
      priority: c.priority ?? null,
      dueDate: c.dueDate ? c.dueDate.slice(0, 10) : null,
    })),
  );
}

/** A safe file name for a list's export, e.g. "To do.json". */
export function cardFileName(listTitle: string): string {
  const name = listTitle
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return `${name || "cards"}.json`;
}
