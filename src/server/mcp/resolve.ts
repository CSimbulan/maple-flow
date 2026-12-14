import { Types } from "mongoose";
import type { TokenCaller } from "../auth/api-tokens";
import { ToolError, type RunGraphQL } from "./execute";

// Tools take names where an agent would naturally use them ("To Do", "Bug", "me") as well as
// ids. Names match ignoring case, then ignoring spaces and punctuation ("todo" = "To Do").
// Anything unknown or ambiguous is a ToolError that lists the choices, so the agent can retry.

/** Lowercase letters and digits only: "To Do" and "todo" match. */
export const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export const isObjectId = (value: string) =>
  Types.ObjectId.isValid(value) && /^[0-9a-f]{24}$/i.test(value);

/** One item by id or name; `kind` names it in errors ("list", "tag"). */
export function pick<T extends { id: string }>(
  items: readonly T[],
  ref: string,
  name: (item: T) => string,
  kind: string,
): T {
  const wanted = ref.trim();
  const byId = items.find((item) => item.id === wanted);
  if (byId) return byId;
  const tries = [
    (item: T) => name(item).trim().toLowerCase() === wanted.toLowerCase(),
    (item: T) => normalize(name(item)) === normalize(wanted),
  ];
  for (const matches of tries) {
    const found = items.filter(matches);
    if (found.length === 1) return found[0];
    if (found.length > 1) {
      throw new ToolError(
        `More than one ${kind} is called "${ref}": ` +
          found.map((item) => `${name(item)} (id ${item.id})`).join(", ") +
          ". Use the id.",
      );
    }
  }
  const choices = items.length ? items.map(name).join(", ") : "none";
  throw new ToolError(`No ${kind} called "${ref}". The ${kind}s are: ${choices}.`);
}

export type Person = { id: string; name: string | null; email: string };
export const personName = (p: Pick<Person, "name" | "email">) => p.name ?? p.email;

/**
 * A person by "me", id, email or name (a unique first name works too). Only people who can
 * open the board can be assigned, so `people` is the board's members.
 */
export function pickPerson(people: readonly Person[], ref: string, caller: TokenCaller): Person {
  const wanted = ref.trim();
  if (/^(me|myself)$/i.test(wanted)) {
    const me = people.find((p) => p.id === caller.userId);
    if (!me) throw new ToolError("You aren't a member of this board.");
    return me;
  }
  const byEmail = people.find((p) => p.email.toLowerCase() === wanted.toLowerCase());
  if (byEmail) return byEmail;
  const firstName = people.filter(
    (p) => normalize(p.name?.split(/\s+/)[0] ?? "") === normalize(wanted),
  );
  try {
    return pick(people, wanted, personName, "member of this board");
  } catch (err) {
    if (firstName.length === 1) return firstName[0];
    throw err instanceof ToolError
      ? new ToolError(
          `${err.message} People are: ` +
            people.map((p) => `${personName(p)} <${p.email}>`).join(", ") +
            '. Use "me" for yourself.',
        )
      : err;
  }
}

type BoardChoice = { id: string; title: string; project: { name: string } | null };

const REACHABLE_BOARDS = /* GraphQL */ `
  query McpReachableBoards {
    moveTargets {
      id
      title
      project {
        name
      }
    }
  }
`;

const CURRENT_WEEK = /* GraphQL */ `
  query McpCurrentWeek($id: ID!) {
    board(id: $id) {
      id
      currentWeek {
        id
      }
    }
  }
`;

/** Boards the token reaches (not archived, not past weeks), for picking one by name. */
export async function reachableBoards(run: RunGraphQL): Promise<BoardChoice[]> {
  return (await run<{ moveTargets: BoardChoice[] }>(REACHABLE_BOARDS)).moveTargets;
}

const boardLabel = (b: BoardChoice) => (b.project ? `${b.title} (${b.project.name})` : b.title);

/**
 * The board to work on: an id, a title, or nothing for a board token's own board (its current
 * week) or a project token's only board.
 */
export async function resolveBoardId(
  run: RunGraphQL,
  caller: TokenCaller,
  ref: string | undefined,
): Promise<string> {
  const wanted = ref?.trim();
  if (wanted && isObjectId(wanted)) return wanted;
  if (!wanted && caller.access.kind === "board") {
    const id = caller.access.boardId.toString();
    const data = await run<{ board: { id: string; currentWeek: { id: string } | null } | null }>(
      CURRENT_WEEK,
      { id },
    );
    if (!data.board) throw new ToolError("This token's board is gone, or you lost access to it.");
    return data.board.currentWeek?.id ?? data.board.id;
  }
  const boards = await reachableBoards(run);
  if (!wanted) {
    if (boards.length === 1) return boards[0].id;
    throw new ToolError(
      "Say which board. Boards: " +
        boards.map((b) => `${boardLabel(b)} (id ${b.id})`).join(", ") +
        ".",
    );
  }
  return pick(boards, wanted, (b) => b.title, "board").id;
}
