import { z } from "zod";
import { PRIORITIES, type Priority } from "./priority";
import { MAX_TAGS, nextTagColor, sameTagName } from "./tags";

/**
 * The JSON file a list's cards are exported to and imported from: an array of cards, each with
 * a title and optionally a description, tags, a priority and a due date, e.g.
 *
 *   [{ "title": "Fix login", "description": "…", "tags": [{ "name": "Bug", "color": "#c62828" }],
 *      "priority": "HIGH", "dueDate": "2026-12-01" }]
 *
 * Tags go by name, so a file moves between boards. A tag can also be just its name ("Bug"), as
 * in files from before colors were exported. Importing adds the names a board doesn't have, in
 * the file's color or else the next unused palette color (`newTagsFor`).
 * Used by the list menu (Export Cards / Import Cards) and checked again by importCards.
 */
export type CardFileCard = {
  title: string;
  description?: string;
  tags?: CardFileTag[];
  priority?: Priority;
  /** A calendar date, "YYYY-MM-DD". */
  dueDate?: string;
};

export type CardFileTag = { name: string; color?: string };

/** The most cards one import adds. */
export const CARD_FILE_LIMIT = 200;

const tagSchema = z.preprocess(
  // A bare name is a tag without a color.
  (tag) => (typeof tag === "string" ? { name: tag } : tag),
  z.object(
    {
      name: z
        .string({ error: "each tag needs a name" })
        .trim()
        .min(1, "tag names can't be empty")
        .max(40, "tag names are at most 40 characters"),
      color: z
        .string()
        .regex(/^#[0-9a-fA-F]{6}$/, "tag colors must look like #c62828")
        .nullish(),
    },
    { error: 'each tag should be a name like "Bug"' },
  ),
);

const cardSchema = z.object({
  title: z.string().trim().min(1, "needs a title").max(200, "title is over 200 characters"),
  description: z.string().max(10_000, "description is over 10,000 characters").nullish(),
  tags: z.array(tagSchema).max(50).nullish(),
  priority: z
    .enum(PRIORITIES, { error: `priority must be one of ${PRIORITIES.join(", ")}` })
    .nullish(),
  dueDate: z.iso.date({ error: "dueDate must look like 2026-12-31" }).nullish(),
});

export const cardFileSchema = z
  .array(cardSchema, { error: 'The file should hold a list of cards: [ { "title": … } ]' })
  .min(1, "The file has no cards.")
  .max(CARD_FILE_LIMIT, `A file can hold at most ${CARD_FILE_LIMIT} cards.`);

/** A card's tags, each name once (any case; the first spelling and color win). */
function uniqueTags(tags: readonly { name: string; color?: string | null }[]): CardFileTag[] {
  const out: CardFileTag[] = [];
  for (const tag of tags) {
    if (out.some((t) => sameTagName(t.name, tag.name))) continue;
    out.push(tag.color ? { name: tag.name, color: tag.color.toLowerCase() } : { name: tag.name });
  }
  return out;
}

/** The cards, tidied: empty fields dropped, so each card is just what it sets. */
export function normalizeCards(cards: z.infer<typeof cardFileSchema>): CardFileCard[] {
  return cards.map((c) => ({
    title: c.title,
    ...(c.description ? { description: c.description } : {}),
    ...(c.tags?.length ? { tags: uniqueTags(c.tags) } : {}),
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

/**
 * The tags importing `cards` adds to a board that has `boardTags`: each name it doesn't have,
 * once (first spelling), in the first color the file gives it, else the next palette color the
 * board isn't using (`nextTagColor`). Names past the board's MAX_TAGS are `skipped`.
 */
export function newTagsFor(
  boardTags: readonly { name: string; color: string }[],
  cards: readonly CardFileCard[],
): { added: { name: string; color: string }[]; skipped: string[] } {
  const missing: CardFileTag[] = [];
  for (const tag of cards.flatMap((c) => c.tags ?? [])) {
    if (boardTags.some((t) => sameTagName(t.name, tag.name))) continue;
    const seen = missing.find((t) => sameTagName(t.name, tag.name));
    if (!seen) missing.push({ ...tag });
    else if (!seen.color && tag.color) seen.color = tag.color;
  }
  const room = Math.max(0, MAX_TAGS - boardTags.length);
  const kept = missing.slice(0, room);
  // Colors the file sets are taken first, so a tag without one doesn't pick the same color.
  const used = [...boardTags, ...kept].flatMap((t) => (t.color ? [t.color] : []));
  const added = kept.map((tag) => {
    if (tag.color) return { name: tag.name, color: tag.color };
    const color = nextTagColor(used);
    used.push(color);
    return { name: tag.name, color };
  });
  return { added, skipped: missing.slice(room).map((t) => t.name) };
}

/** Cards as they're written to an export file (tags by name and color, due date as a date). */
export function toCardFile(
  cards: readonly {
    title: string;
    description: string;
    tags: readonly { name: string; color: string }[];
    priority?: Priority | null;
    dueDate?: string | null;
  }[],
): CardFileCard[] {
  return normalizeCards(
    cards.map((c) => ({
      title: c.title,
      description: c.description,
      tags: c.tags.map((t) => ({ name: t.name, color: t.color })),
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
