import type { McpServer, StandardSchemaWithJSON, ToolCallback } from "@modelcontextprotocol/server";
import { z } from "zod";
import { BOARD_TEMPLATES } from "../../lib/board-templates";
import { matchesSearch } from "../../lib/card-search";
import { PRIORITIES, type Priority } from "../../lib/priority";
import { TAG_COLORS } from "../../lib/tags";
import type { TokenCaller } from "../auth/api-tokens";
import { ToolError, type RunGraphQL } from "./execute";
import {
  isObjectId,
  pick,
  pickPerson,
  personName,
  reachableBoards,
  resolveBoardId,
  type Person,
} from "./resolve";

// The MCP tools. Each one runs the app's own GraphQL operations as the token's user (see
// execute.ts), so permissions, validation, activity and live updates match the app. Results are
// compact JSON: fields with nothing in them are left out.

// ---- Operations ----

const BOARD = /* GraphQL */ `
  query McpBoard($id: ID!) {
    board(id: $id) {
      id
      title
      isPastWeek
      weekOf
      project {
        id
        name
      }
      currentWeek {
        id
      }
      tags {
        id
        name
        color
      }
      members {
        id
        name
        email
      }
      lists {
        id
        title
        color
        done
        cards {
          id
          title
          description
          priority
          dueDate
          tags {
            id
            name
          }
          assignees {
            id
            name
            email
          }
        }
      }
    }
  }
`;

const CARD = /* GraphQL */ `
  query McpCard($id: ID!) {
    card(id: $id) {
      id
      title
      description
      priority
      dueDate
      archived
      createdAt
      list {
        id
        title
      }
      board {
        id
        title
      }
      tags {
        name
      }
      assignees {
        id
        name
        email
      }
      comments {
        id
        text
        createdAt
        editedAt
        via
        author {
          name
          email
        }
      }
      activity {
        kind
        from
        to
        createdAt
        via
        actor {
          name
          email
        }
        added
        removed
        addedUsers {
          name
          email
        }
        removedUsers {
          name
          email
        }
      }
    }
  }
`;

/** A card with what's needed to change it: its board's tags, members and lists. */
const CARD_CONTEXT = /* GraphQL */ `
  query McpCardContext($id: ID!) {
    card(id: $id) {
      id
      title
      archived
      listId
      tags {
        id
      }
      assignees {
        id
      }
      board {
        id
        title
        tags {
          id
          name
          color
        }
        members {
          id
          name
          email
        }
        lists {
          id
          title
          cards {
            id
          }
        }
      }
    }
  }
`;

const CREATE_CARD = /* GraphQL */ `
  mutation McpCreateCard(
    $listId: ID!
    $title: String!
    $description: String
    $tagIds: [ID!]
    $priority: Priority
    $dueDate: String
    $assigneeIds: [ID!]
  ) {
    createCard(
      listId: $listId
      title: $title
      description: $description
      tagIds: $tagIds
      priority: $priority
      dueDate: $dueDate
      assigneeIds: $assigneeIds
    ) {
      id
      title
      cards {
        id
      }
    }
  }
`;

const UPDATE_CARD = /* GraphQL */ `
  mutation McpUpdateCard(
    $id: ID!
    $title: String
    $description: String
    $tagIds: [ID!]
    $priority: Priority
    $dueDate: String
    $assigneeIds: [ID!]
  ) {
    updateCard(
      id: $id
      title: $title
      description: $description
      tagIds: $tagIds
      priority: $priority
      dueDate: $dueDate
      assigneeIds: $assigneeIds
    ) {
      id
    }
  }
`;

const MOVE_CARD = /* GraphQL */ `
  mutation McpMoveCard($id: ID!, $toListId: ID!, $afterId: ID) {
    moveCard(id: $id, toListId: $toListId, afterId: $afterId) {
      toList {
        title
      }
    }
  }
`;

const MOVE_TO_BOARD = /* GraphQL */ `
  mutation McpMoveToBoard($cardIds: [ID!]!, $toListId: ID) {
    moveCardsToBoard(cardIds: $cardIds, toListId: $toListId) {
      toBoard {
        id
        title
      }
      toList {
        title
      }
    }
  }
`;

const ARCHIVE_CARD = `mutation McpArchiveCard($id: ID!) { archiveCard(id: $id) { id } }`;
const DELETE_CARD = `mutation McpDeleteCard($id: ID!) { deleteCard(id: $id) { deletedId } }`;
const RESTORE_CARD = /* GraphQL */ `
  mutation McpRestoreCard($id: ID!, $listId: ID) {
    restoreCard(id: $id, listId: $listId) {
      list {
        title
      }
    }
  }
`;

const ADD_COMMENT = /* GraphQL */ `
  mutation McpAddComment($cardId: ID!, $text: String!) {
    addComment(cardId: $cardId, text: $text) {
      comments {
        id
      }
    }
  }
`;
const UPDATE_COMMENT = `mutation McpUpdateComment($id: ID!, $text: String!) { updateComment(id: $id, text: $text) { id } }`;
const DELETE_COMMENT = `mutation McpDeleteComment($id: ID!) { deleteComment(id: $id) { id } }`;

const CREATE_LIST = /* GraphQL */ `
  mutation McpCreateList($boardId: ID!, $title: String!, $color: String) {
    createList(boardId: $boardId, title: $title, color: $color) {
      lists {
        id
        title
      }
    }
  }
`;
const RENAME_LIST = `mutation McpRenameList($id: ID!, $title: String!) { renameList(id: $id, title: $title) { id } }`;
const LIST_COLOR = `mutation McpListColor($id: ID!, $color: String!) { updateListColor(id: $id, color: $color) { id } }`;
const LIST_DONE = `mutation McpListDone($id: ID!, $done: Boolean!) { setListDone(id: $id, done: $done) { id } }`;
const ARCHIVE_LIST = `mutation McpArchiveList($id: ID!) { archiveList(id: $id) { id } }`;
const DELETE_LIST = `mutation McpDeleteList($id: ID!) { deleteList(id: $id) { deletedId } }`;

const CREATE_TAG = /* GraphQL */ `
  mutation McpCreateTag($boardId: ID!, $name: String!, $color: String!) {
    createTag(boardId: $boardId, name: $name, color: $color) {
      tags {
        id
        name
      }
    }
  }
`;
const UPDATE_TAG = /* GraphQL */ `
  mutation McpUpdateTag($boardId: ID!, $tagId: ID!, $name: String, $color: String) {
    updateTag(boardId: $boardId, tagId: $tagId, name: $name, color: $color) {
      id
    }
  }
`;
const DELETE_TAG = `mutation McpDeleteTag($boardId: ID!, $tagId: ID!) { deleteTag(boardId: $boardId, tagId: $tagId) { id } }`;

const PROJECTS = /* GraphQL */ `
  query McpProjects {
    workspaces {
      name
      projects {
        id
        name
      }
    }
  }
`;
const PROJECT = `query McpProject($id: ID!) { project(id: $id) { id name } }`;
const PROJECT_TEMPLATES = /* GraphQL */ `
  query McpProjectTemplates($id: ID!) {
    project(id: $id) {
      boardTemplates {
        id
        name
      }
    }
  }
`;
const CREATE_BOARD = /* GraphQL */ `
  mutation McpCreateBoard(
    $projectId: ID!
    $title: String!
    $background: String
    $builtInTemplate: String
    $savedTemplateId: ID
    $copyFromBoardId: ID
  ) {
    createBoard(
      projectId: $projectId
      title: $title
      background: $background
      builtInTemplate: $builtInTemplate
      savedTemplateId: $savedTemplateId
      copyFromBoardId: $copyFromBoardId
    ) {
      id
      title
      lists {
        title
      }
    }
  }
`;
const UPDATE_BOARD = /* GraphQL */ `
  mutation McpUpdateBoard($id: ID!, $title: String, $background: String) {
    updateBoard(id: $id, title: $title, background: $background) {
      id
      title
    }
  }
`;
const DELETE_BOARD = `mutation McpDeleteBoard($id: ID!) { deleteBoard(id: $id) }`;

const LIST_BOARDS_ALL = /* GraphQL */ `
  query McpListBoards {
    moveTargets {
      id
      title
      openCardCount
      project {
        name
        workspace {
          name
        }
      }
    }
  }
`;
const LIST_BOARDS_SCOPED = /* GraphQL */ `
  query McpListBoardsScoped {
    moveTargets {
      id
      title
      openCardCount
      project {
        name
      }
    }
  }
`;

// ---- Result types ----

type Tag = { id: string; name: string; color: string };
type CardRow = {
  id: string;
  title: string;
  description: string;
  priority: Priority | null;
  dueDate: string | null;
  tags: { id: string; name: string }[];
  assignees: Person[];
};
type ListRow = { id: string; title: string; color: string; done: boolean; cards: CardRow[] };
type Board = {
  id: string;
  title: string;
  isPastWeek: boolean;
  weekOf: string | null;
  project: { id: string; name: string } | null;
  currentWeek: { id: string } | null;
  tags: Tag[];
  members: Person[];
  lists: ListRow[];
};
type CardContext = {
  id: string;
  title: string;
  archived: boolean;
  listId: string;
  tags: { id: string }[];
  assignees: { id: string }[];
  board: {
    id: string;
    title: string;
    tags: Tag[];
    members: Person[];
    lists: { id: string; title: string; cards: { id: string }[] }[];
  };
};

// ---- Helpers ----

/** Drops undefined values, empty arrays and empty strings, so results stay short. */
function compact<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(
      ([, v]) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length),
    ),
  ) as Partial<T>;
}

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : undefined);
const MAX_DESCRIPTION = 4000;

function cardSummary(card: CardRow, descriptions: boolean) {
  return compact({
    id: card.id,
    title: card.title,
    priority: card.priority ?? undefined,
    due: day(card.dueDate),
    tags: card.tags.map((t) => t.name),
    assignees: card.assignees.map(personName),
    description: descriptions ? card.description.slice(0, MAX_DESCRIPTION) : undefined,
  });
}

async function loadBoard(run: RunGraphQL, id: string): Promise<Board> {
  const { board } = await run<{ board: Board | null }>(BOARD, { id });
  if (!board) throw new ToolError(`No board with id ${id} that this token can open.`);
  return board;
}

async function loadCardContext(run: RunGraphQL, id: string): Promise<CardContext> {
  if (!isObjectId(id)) throw new ToolError(`"${id}" isn't a card id. Get ids from get_board.`);
  const { card } = await run<{ card: CardContext | null }>(CARD_CONTEXT, { id });
  if (!card) throw new ToolError(`No card with id ${id} that this token can open.`);
  return card;
}

const tagIds = (tags: Tag[], names: string[]) => [
  ...new Set(names.map((n) => pick(tags, n, (t) => t.name, "tag").id)),
];

const personIds = (people: Person[], refs: string[], caller: TokenCaller) => [
  ...new Set(refs.map((r) => pickPerson(people, r, caller).id)),
];

/** "YYYY-MM-DD" or "none" (clears it) to the GraphQL argument; undefined leaves it alone. */
function dueDateArg(value: string | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (/^(none|null|)$/i.test(value.trim())) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    throw new ToolError(`Due dates look like 2026-12-31 (or "none" to clear), not "${value}".`);
  }
  return value.trim();
}

const priorityArg = (value: string | undefined): Priority | null | undefined =>
  value === undefined ? undefined : value === "NONE" ? null : (value as Priority);

/** A color for a new tag: the first palette color no tag on the board uses yet. */
function freeTagColor(tags: Tag[]): string {
  const used = new Set(tags.map((t) => t.color.toLowerCase()));
  return TAG_COLORS.find((c) => !used.has(c.toLowerCase())) ?? TAG_COLORS[0];
}

// ---- Schemas ----

const boardRef = z
  .string()
  .optional()
  .describe(
    "Board id or title. Optional when the token is for one board, or its project has one board.",
  );
const listRef = z.string().describe('List id or title, e.g. "To Do" (case and spaces ignored).');
const cardRef = z.string().describe("Card id, from get_board, search_cards or get_card.");
const priority = z
  .enum([...PRIORITIES, "NONE"])
  .optional()
  .describe("HIGHEST, HIGH, MEDIUM, LOW, LOWEST, or NONE to clear it.");
const dueDate = z.string().optional().describe('YYYY-MM-DD, or "none" to clear it.');
const color = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "Use a hex color like #2e7d32")
  .optional()
  .describe("Hex color, e.g. #2e7d32.");
const names = (what: string) => z.array(z.string()).optional().describe(what);

// ---- Registration ----

type Annotations = { readOnly?: boolean; destructive?: boolean };

/** Registers the tools for a token's requests. `run` runs GraphQL as the token's user. */
export function registerTools(server: McpServer, run: RunGraphQL, caller: TokenCaller) {
  function tool<S extends z.ZodObject>(
    name: string,
    config: { title: string; description: string; input: S } & Annotations,
    handler: (args: z.output<S>) => Promise<unknown>,
  ) {
    const callback = async (args: z.output<S>) => {
      try {
        const result = await handler(args);
        const text = typeof result === "string" ? result : JSON.stringify(result);
        return { content: [{ type: "text" as const, text }] };
      } catch (err) {
        if (!(err instanceof ToolError)) throw err;
        return { content: [{ type: "text" as const, text: err.message }], isError: true };
      }
    };
    server.registerTool(
      name,
      {
        title: config.title,
        description: config.description,
        inputSchema: config.input as StandardSchemaWithJSON,
        annotations: {
          readOnlyHint: !!config.readOnly,
          destructiveHint: !!config.destructive,
          openWorldHint: false,
        },
      },
      // The SDK's callback type can't follow a generic schema; `callback` is typed by `S`.
      callback as unknown as ToolCallback<StandardSchemaWithJSON>,
    );
  }

  // ---- Reading ----

  tool(
    "list_boards",
    {
      title: "List Boards",
      description:
        "Boards this token can reach (not archived, not past weeks), with their project and " +
        "how many open cards they have.",
      input: z.object({}),
      readOnly: true,
    },
    async () => {
      type Row = {
        id: string;
        title: string;
        openCardCount: number;
        project: { name: string; workspace?: { name: string } } | null;
      };
      const query = caller.access.kind === "all" ? LIST_BOARDS_ALL : LIST_BOARDS_SCOPED;
      const { moveTargets } = await run<{ moveTargets: Row[] }>(query);
      return moveTargets.map((b) =>
        compact({
          id: b.id,
          title: b.title,
          project: b.project?.name,
          workspace: b.project?.workspace?.name,
          openCards: b.openCardCount,
        }),
      );
    },
  );

  tool(
    "get_board",
    {
      title: "Get Board",
      description:
        "A board's lists in order (left to right) with their cards (top to bottom), plus its " +
        "tags and members. Lists marked done hold finished cards. Use `list` for one list only.",
      input: z.object({
        board: boardRef,
        list: z.string().optional().describe("Only this list (id or title)."),
        includeDescriptions: z
          .boolean()
          .optional()
          .describe("Include each card's description (longer output)."),
      }),
      readOnly: true,
    },
    async (args) => {
      const board = await loadBoard(run, await resolveBoardId(run, caller, args.board));
      const lists = args.list
        ? [pick(board.lists, args.list, (l) => l.title, "list")]
        : board.lists;
      return compact({
        id: board.id,
        title: board.title,
        project: board.project?.name,
        weekOf: board.weekOf ?? undefined,
        note:
          board.isPastWeek && board.currentWeek
            ? `This is a past week. The current week is board ${board.currentWeek.id}.`
            : undefined,
        lists: lists.map((l) =>
          compact({
            id: l.id,
            title: l.title,
            done: l.done || undefined,
            cards: l.cards.map((c) => cardSummary(c, !!args.includeDescriptions)),
          }),
        ),
        tags: board.tags.map((t) => t.name),
        members: board.members.map((m) => compact({ id: m.id, name: m.name, email: m.email })),
      });
    },
  );

  tool(
    "get_card",
    {
      title: "Get Card",
      description:
        "One card in full: description, list, tags, assignees, comments and activity history.",
      input: z.object({ card: cardRef }),
      readOnly: true,
    },
    async ({ card: id }) => {
      if (!isObjectId(id)) throw new ToolError(`"${id}" isn't a card id. Get ids from get_board.`);
      type Who = { name: string | null; email: string } | null;
      const who = (p: Who, via: string | null) =>
        (p ? personName(p) : "Weekly Refresh") + (via ? ` via ${via}` : "");
      const { card } = await run<{
        card: {
          id: string;
          title: string;
          description: string;
          priority: Priority | null;
          dueDate: string | null;
          archived: boolean;
          createdAt: string;
          list: { id: string; title: string };
          board: { id: string; title: string };
          tags: { name: string }[];
          assignees: Person[];
          comments: {
            id: string;
            text: string;
            createdAt: string;
            editedAt: string | null;
            via: string | null;
            author: Who;
          }[];
          activity: {
            kind: string;
            from: string | null;
            to: string | null;
            createdAt: string;
            via: string | null;
            actor: Who;
            added: string[];
            removed: string[];
            addedUsers: Person[];
            removedUsers: Person[];
          }[];
        } | null;
      }>(CARD, { id });
      if (!card) throw new ToolError(`No card with id ${id} that this token can open.`);
      return compact({
        id: card.id,
        title: card.title,
        board: `${card.board.title} (id ${card.board.id})`,
        list: `${card.list.title} (id ${card.list.id})`,
        archived: card.archived || undefined,
        priority: card.priority ?? undefined,
        due: day(card.dueDate),
        tags: card.tags.map((t) => t.name),
        assignees: card.assignees.map(personName),
        description: card.description,
        comments: card.comments.map((c) =>
          compact({
            id: c.id,
            by: who(c.author, c.via),
            at: c.createdAt,
            edited: c.editedAt ? true : undefined,
            text: c.text,
          }),
        ),
        activity: card.activity.slice(-30).map((a) =>
          compact({
            at: a.createdAt,
            by: who(a.actor, a.via),
            kind: a.kind,
            from: a.from,
            to: a.to,
            added: [...a.added, ...a.addedUsers.map(personName)],
            removed: [...a.removed, ...a.removedUsers.map(personName)],
          }),
        ),
      });
    },
  );

  tool(
    "search_cards",
    {
      title: "Search Cards",
      description:
        "Find open cards by text (title or description), list, tag, assignee or priority. " +
        "Searches one board, or every board the token reaches when `board` is left out.",
      input: z.object({
        board: boardRef,
        text: z.string().optional().describe("Words in the title or description."),
        list: z.string().optional().describe("Only cards in this list (title)."),
        tag: z.string().optional().describe("Only cards with this tag."),
        assignee: z
          .string()
          .optional()
          .describe('Only cards assigned to this person ("me" works).'),
        priority: z.enum(PRIORITIES).optional(),
      }),
      readOnly: true,
    },
    async (args) => {
      const ids =
        args.board || caller.access.kind === "board"
          ? [await resolveBoardId(run, caller, args.board)]
          : (await reachableBoards(run)).slice(0, 30).map((b) => b.id);
      const results: unknown[] = [];
      for (const id of ids) {
        const board = await loadBoard(run, id);
        const person = args.assignee ? pickPerson(board.members, args.assignee, caller) : null;
        for (const list of board.lists) {
          if (args.list && list.title.toLowerCase() !== args.list.trim().toLowerCase()) continue;
          for (const card of list.cards) {
            if (args.text && !matchesSearch(card, args.text)) continue;
            if (
              args.tag &&
              !card.tags.some((t) => t.name.toLowerCase() === args.tag!.toLowerCase())
            )
              continue;
            if (person && !card.assignees.some((a) => a.id === person.id)) continue;
            if (args.priority && card.priority !== args.priority) continue;
            results.push({ board: board.title, list: list.title, ...cardSummary(card, false) });
            if (results.length >= 50) return { results, note: "Showing the first 50 matches." };
          }
        }
      }
      return { results };
    },
  );

  // ---- Cards ----

  tool(
    "create_card",
    {
      title: "Create Card",
      description:
        "Add a card at the bottom of a list. Tags must already exist on the board " +
        '(create_tag adds one). Assign people by name, email or "me".',
      input: z.object({
        board: boardRef,
        list: listRef,
        title: z.string().min(1),
        description: z.string().optional().describe("Plain text or Markdown."),
        tags: names("Tag names."),
        priority,
        dueDate,
        assignees: names('People to assign: names, emails or "me".'),
      }),
    },
    async (args) => {
      const board = await loadBoard(run, await resolveBoardId(run, caller, args.board));
      const list = pick(board.lists, args.list, (l) => l.title, "list");
      const variables = compact({
        listId: list.id,
        title: args.title,
        description: args.description,
        tagIds: args.tags ? tagIds(board.tags, args.tags) : undefined,
        dueDate: dueDateArg(args.dueDate) ?? undefined,
        assigneeIds: args.assignees ? personIds(board.members, args.assignees, caller) : undefined,
      }) as Record<string, unknown>;
      const p = priorityArg(args.priority);
      if (p) variables.priority = p;
      const before = new Set(list.cards.map((c) => c.id));
      const { createCard } = await run<{ createCard: { title: string; cards: { id: string }[] } }>(
        CREATE_CARD,
        variables,
      );
      const created = createCard.cards.filter((c) => !before.has(c.id)).at(-1);
      return { created: created?.id, board: board.title, list: createCard.title };
    },
  );

  tool(
    "update_card",
    {
      title: "Update Card",
      description:
        "Change a card's title, description, priority, due date, tags or assignees. Fields left " +
        "out stay as they are. `tags` and `assignees` replace the whole set; use addTags, " +
        "removeTags, addAssignees and removeAssignees to change only some.",
      input: z.object({
        card: cardRef,
        title: z.string().min(1).optional(),
        description: z.string().optional(),
        priority,
        dueDate,
        tags: names("The card's tags, replacing the current ones."),
        addTags: names("Tags to add."),
        removeTags: names("Tags to remove."),
        assignees: names("Everyone assigned, replacing the current assignees."),
        addAssignees: names('People to assign: names, emails or "me".'),
        removeAssignees: names("People to unassign."),
      }),
    },
    async (args) => {
      const card = await loadCardContext(run, args.card);
      const { board } = card;
      const variables: Record<string, unknown> = { id: card.id };
      if (args.title !== undefined) variables.title = args.title;
      if (args.description !== undefined) variables.description = args.description;
      const p = priorityArg(args.priority);
      if (p !== undefined) variables.priority = p;
      const due = dueDateArg(args.dueDate);
      if (due !== undefined) variables.dueDate = due;
      if (args.tags || args.addTags || args.removeTags) {
        let ids = args.tags ? tagIds(board.tags, args.tags) : card.tags.map((t) => t.id);
        if (args.addTags) ids = [...new Set([...ids, ...tagIds(board.tags, args.addTags)])];
        if (args.removeTags) {
          const remove = new Set(tagIds(board.tags, args.removeTags));
          ids = ids.filter((id) => !remove.has(id));
        }
        variables.tagIds = ids;
      }
      if (args.assignees || args.addAssignees || args.removeAssignees) {
        let ids = args.assignees
          ? personIds(board.members, args.assignees, caller)
          : card.assignees.map((a) => a.id);
        if (args.addAssignees) {
          ids = [...new Set([...ids, ...personIds(board.members, args.addAssignees, caller)])];
        }
        if (args.removeAssignees) {
          const remove = new Set(personIds(board.members, args.removeAssignees, caller));
          ids = ids.filter((id) => !remove.has(id));
        }
        variables.assigneeIds = ids;
      }
      if (Object.keys(variables).length === 1) throw new ToolError("Nothing to change.");
      await run(UPDATE_CARD, variables);
      return { updated: card.id };
    },
  );

  tool(
    "move_card",
    {
      title: "Move Card",
      description:
        "Move a card to another list (e.g. from To Do to Doing), at the bottom unless " +
        "`position` is top. With `board`, moves it to a list on another board.",
      input: z.object({
        card: cardRef,
        list: listRef.describe("The list to move it to (id or title)."),
        position: z.enum(["top", "bottom"]).optional(),
        board: z
          .string()
          .optional()
          .describe("Another board to move it to (id or title). Leave out for the same board."),
      }),
    },
    async (args) => {
      const card = await loadCardContext(run, args.card);
      if (card.archived) throw new ToolError("That card is archived. Restore it first.");
      const toBoardId = args.board ? await resolveBoardId(run, caller, args.board) : card.board.id;
      if (toBoardId !== card.board.id) {
        const target = await loadBoard(run, toBoardId);
        const list = pick(target.lists, args.list, (l) => l.title, "list");
        const { moveCardsToBoard } = await run<{
          moveCardsToBoard: { toBoard: { title: string }; toList: { title: string } };
        }>(MOVE_TO_BOARD, { cardIds: [card.id], toListId: list.id });
        return {
          moved: card.id,
          board: moveCardsToBoard.toBoard.title,
          list: moveCardsToBoard.toList.title,
        };
      }
      const list = pick(card.board.lists, args.list, (l) => l.title, "list");
      const others = list.cards.filter((c) => c.id !== card.id);
      const afterId = args.position === "top" && others.length ? others[0].id : undefined;
      const { moveCard } = await run<{ moveCard: { toList: { title: string } } }>(MOVE_CARD, {
        id: card.id,
        toListId: list.id,
        ...(afterId ? { afterId } : {}),
      });
      return { moved: card.id, list: moveCard.toList.title, position: args.position ?? "bottom" };
    },
  );

  tool(
    "archive_card",
    {
      title: "Archive Card",
      description: "Archive a card (it can be restored with restore_card).",
      input: z.object({ card: cardRef }),
    },
    async ({ card }) => {
      await run(ARCHIVE_CARD, { id: (await loadCardContext(run, card)).id });
      return { archived: card };
    },
  );

  tool(
    "restore_card",
    {
      title: "Restore Card",
      description:
        "Un-archive a card, at the bottom of its old list, or of `list` if given (needed when " +
        "its old list is archived too).",
      input: z.object({ card: cardRef, list: z.string().optional().describe("List id or title.") }),
    },
    async (args) => {
      const card = await loadCardContext(run, args.card);
      const listId = args.list
        ? pick(card.board.lists, args.list, (l) => l.title, "list").id
        : undefined;
      const { restoreCard } = await run<{ restoreCard: { list: { title: string } } }>(
        RESTORE_CARD,
        { id: card.id, ...(listId ? { listId } : {}) },
      );
      return { restored: card.id, list: restoreCard.list.title };
    },
  );

  tool(
    "delete_card",
    {
      title: "Delete Card",
      description: "Permanently delete a card with its comments and history. Can't be undone.",
      input: z.object({ card: cardRef }),
      destructive: true,
    },
    async ({ card }) => {
      await run(DELETE_CARD, { id: (await loadCardContext(run, card)).id });
      return { deleted: card };
    },
  );

  // ---- Comments ----

  tool(
    "add_comment",
    {
      title: "Add Comment",
      description: "Comment on a card, e.g. to note progress or what was done.",
      input: z.object({ card: cardRef, text: z.string().min(1).describe("Plain text.") }),
    },
    async ({ card, text }) => {
      if (!isObjectId(card)) throw new ToolError(`"${card}" isn't a card id.`);
      const { addComment } = await run<{ addComment: { comments: { id: string }[] } }>(
        ADD_COMMENT,
        { cardId: card, text },
      );
      return { comment: addComment.comments.at(-1)?.id, card };
    },
  );

  tool(
    "update_comment",
    {
      title: "Update Comment",
      description: "Change the text of a comment this token's user wrote.",
      input: z.object({
        comment: z.string().describe("Comment id, from get_card."),
        text: z.string().min(1),
      }),
    },
    async ({ comment, text }) => {
      if (!isObjectId(comment)) throw new ToolError(`"${comment}" isn't a comment id.`);
      await run(UPDATE_COMMENT, { id: comment, text });
      return { updated: comment };
    },
  );

  tool(
    "delete_comment",
    {
      title: "Delete Comment",
      description: "Delete a comment this token's user wrote.",
      input: z.object({ comment: z.string().describe("Comment id, from get_card.") }),
      destructive: true,
    },
    async ({ comment }) => {
      if (!isObjectId(comment)) throw new ToolError(`"${comment}" isn't a comment id.`);
      await run(DELETE_COMMENT, { id: comment });
      return { deleted: comment };
    },
  );

  // ---- Lists ----

  tool(
    "create_list",
    {
      title: "Create List",
      description: "Add a list at the right end of a board.",
      input: z.object({ board: boardRef, title: z.string().min(1), color }),
    },
    async (args) => {
      const boardId = await resolveBoardId(run, caller, args.board);
      const { createList } = await run<{ createList: { lists: { id: string; title: string }[] } }>(
        CREATE_LIST,
        compact({ boardId, title: args.title, color: args.color }),
      );
      return { created: createList.lists.at(-1)?.id, title: args.title };
    },
  );

  tool(
    "update_list",
    {
      title: "Update List",
      description:
        "Rename a list, change its color, or mark it done (its cards count as finished, and a " +
        "weekly refresh leaves them behind).",
      input: z.object({
        board: boardRef,
        list: listRef,
        title: z.string().min(1).optional(),
        color,
        done: z.boolean().optional(),
      }),
    },
    async (args) => {
      const board = await loadBoard(run, await resolveBoardId(run, caller, args.board));
      const list = pick(board.lists, args.list, (l) => l.title, "list");
      if (args.title === undefined && args.color === undefined && args.done === undefined) {
        throw new ToolError("Nothing to change.");
      }
      if (args.title !== undefined) await run(RENAME_LIST, { id: list.id, title: args.title });
      if (args.color !== undefined) await run(LIST_COLOR, { id: list.id, color: args.color });
      if (args.done !== undefined) await run(LIST_DONE, { id: list.id, done: args.done });
      return { updated: list.id };
    },
  );

  tool(
    "archive_list",
    {
      title: "Archive List",
      description: "Archive a list with its cards (restorable in the app).",
      input: z.object({ board: boardRef, list: listRef }),
    },
    async (args) => {
      const board = await loadBoard(run, await resolveBoardId(run, caller, args.board));
      const list = pick(board.lists, args.list, (l) => l.title, "list");
      await run(ARCHIVE_LIST, { id: list.id });
      return { archived: list.id, title: list.title };
    },
  );

  tool(
    "delete_list",
    {
      title: "Delete List",
      description: "Permanently delete a list and every card in it. Can't be undone.",
      input: z.object({ board: boardRef, list: listRef }),
      destructive: true,
    },
    async (args) => {
      const board = await loadBoard(run, await resolveBoardId(run, caller, args.board));
      const list = pick(board.lists, args.list, (l) => l.title, "list");
      await run(DELETE_LIST, { id: list.id });
      return { deleted: list.id, title: list.title, cards: list.cards.length };
    },
  );

  // ---- Tags ----

  tool(
    "create_tag",
    {
      title: "Create Tag",
      description: "Add a tag to a board, so cards can carry it. Names are unique per board.",
      input: z.object({ board: boardRef, name: z.string().min(1), color }),
    },
    async (args) => {
      const board = await loadBoard(run, await resolveBoardId(run, caller, args.board));
      const { createTag } = await run<{ createTag: { tags: { id: string; name: string }[] } }>(
        CREATE_TAG,
        { boardId: board.id, name: args.name, color: args.color ?? freeTagColor(board.tags) },
      );
      return { created: createTag.tags.at(-1)?.id, name: args.name };
    },
  );

  tool(
    "update_tag",
    {
      title: "Update Tag",
      description: "Rename a board's tag or change its color.",
      input: z.object({
        board: boardRef,
        tag: z.string().describe("Tag id or name."),
        name: z.string().min(1).optional(),
        color,
      }),
    },
    async (args) => {
      const board = await loadBoard(run, await resolveBoardId(run, caller, args.board));
      const tag = pick(board.tags, args.tag, (t) => t.name, "tag");
      await run(
        UPDATE_TAG,
        compact({ boardId: board.id, tagId: tag.id, name: args.name, color: args.color }),
      );
      return { updated: tag.id };
    },
  );

  tool(
    "delete_tag",
    {
      title: "Delete Tag",
      description: "Remove a tag from a board and from every card that has it.",
      input: z.object({ board: boardRef, tag: z.string().describe("Tag id or name.") }),
      destructive: true,
    },
    async (args) => {
      const board = await loadBoard(run, await resolveBoardId(run, caller, args.board));
      const tag = pick(board.tags, args.tag, (t) => t.name, "tag");
      await run(DELETE_TAG, { boardId: board.id, tagId: tag.id });
      return { deleted: tag.id, name: tag.name };
    },
  );

  // ---- Boards ----

  tool(
    "create_board",
    {
      title: "Create Board",
      description:
        "Create a board in a project. Its lists and tags come from a template (by default " +
        "Software: To do, Doing and Done with software tags) or are copied from another board " +
        "(never its cards). Not available to a token for one board.",
      input: z.object({
        project: z
          .string()
          .optional()
          .describe("Project id or name. Optional for a token limited to one project."),
        title: z.string().min(1),
        background: color.describe("Background hex color. Default: the template's."),
        template: z
          .string()
          .optional()
          .describe(
            `A built-in template (${BOARD_TEMPLATES.map((t) => t.name).join(", ")}) or the ` +
              "name of a template saved in the project's workspace.",
          ),
        copyFrom: z
          .string()
          .optional()
          .describe("Board id or title whose lists and tags to copy, instead of a template."),
      }),
    },
    async (args) => {
      if (caller.access.kind === "board") {
        throw new ToolError("This token only reaches one board, so it can't create boards.");
      }
      if (args.template && args.copyFrom) {
        throw new ToolError("Give a template or a board to copy, not both.");
      }
      let projectId: string;
      if (caller.access.kind === "project") {
        projectId = caller.access.projectId.toString();
        const { project } = await run<{ project: { id: string; name: string } | null }>(PROJECT, {
          id: projectId,
        });
        if (!project) throw new ToolError("This token's project is gone, or you lost access.");
        if (args.project && args.project !== project.id)
          pick([project], args.project, (p) => p.name, "project");
      } else {
        const { workspaces } = await run<{
          workspaces: { name: string; projects: { id: string; name: string }[] }[];
        }>(PROJECTS);
        const projects = workspaces.flatMap((w) =>
          w.projects.map((p) => ({ ...p, label: `${p.name} (${w.name})` })),
        );
        if (!args.project) {
          if (projects.length !== 1) {
            throw new ToolError(
              "Say which project. Projects: " +
                projects.map((p) => `${p.label} (id ${p.id})`).join(", ") +
                ".",
            );
          }
          projectId = projects[0].id;
        } else {
          projectId = pick(projects, args.project, (p) => p.name, "project").id;
        }
      }
      let source: { builtInTemplate?: string; savedTemplateId?: string; copyFromBoardId?: string } =
        {};
      if (args.template) {
        const { project } = await run<{
          project: { boardTemplates: { id: string; name: string }[] } | null;
        }>(PROJECT_TEMPLATES, { id: projectId });
        const choices = [
          ...BOARD_TEMPLATES.map((t) => ({ id: t.key, name: t.name, builtIn: true })),
          ...(project?.boardTemplates ?? []).map((t) => ({ ...t, builtIn: false })),
        ];
        const chosen = pick(choices, args.template, (t) => t.name, "template");
        source = chosen.builtIn ? { builtInTemplate: chosen.id } : { savedTemplateId: chosen.id };
      } else if (args.copyFrom) {
        source = { copyFromBoardId: await resolveBoardId(run, caller, args.copyFrom) };
      }
      const { createBoard } = await run<{
        createBoard: { id: string; title: string; lists: { title: string }[] };
      }>(
        CREATE_BOARD,
        compact({ projectId, title: args.title, background: args.background, ...source }),
      );
      return {
        created: createBoard.id,
        title: createBoard.title,
        lists: createBoard.lists.map((l) => l.title),
      };
    },
  );

  tool(
    "update_board",
    {
      title: "Update Board",
      description: "Rename a board or change its background color.",
      input: z.object({
        board: boardRef,
        title: z.string().min(1).optional(),
        background: color.describe("Background hex color."),
      }),
    },
    async (args) => {
      if (args.title === undefined && args.background === undefined) {
        throw new ToolError("Nothing to change.");
      }
      const id = await resolveBoardId(run, caller, args.board);
      const { updateBoard } = await run<{ updateBoard: { id: string; title: string } }>(
        UPDATE_BOARD,
        compact({ id, title: args.title, background: args.background }),
      );
      return { updated: updateBoard.id, title: updateBoard.title };
    },
  );

  tool(
    "delete_board",
    {
      title: "Delete Board",
      description:
        "Permanently delete a board with all its lists and cards. Only its creator or the " +
        "workspace owner can. Can't be undone.",
      input: z.object({ board: z.string().describe("Board id or title (required).") }),
      destructive: true,
    },
    async (args) => {
      const id = await resolveBoardId(run, caller, args.board);
      await run(DELETE_BOARD, { id });
      return { deleted: id };
    },
  );
}
