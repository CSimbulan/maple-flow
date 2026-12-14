import { graphql, type ExecutionResult } from "graphql";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connectDb } from "../src/server/db/connect";
import {
  ActivityModel,
  BoardModel,
  BoardTemplateModel,
  CardModel,
  CommentModel,
  ListModel,
  OrganizationModel,
  UserModel,
} from "../src/server/db/models";
import { ensureWorkspace, startPath } from "../src/server/db/workspace";
import { DEFAULT_TAGS, MAX_TAGS } from "../src/lib/tags";
import { createContext } from "../src/server/graphql/context";
import { schema } from "../src/server/graphql/schema";

let mongo: MongoMemoryServer;
let ann: string;
let bob: string;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await connectDb(mongo.getUri("maple-flow-test"));
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await mongoose.connection.db!.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
  ann = (await UserModel.create({ email: "ann@example.com", name: "Ann" }))._id.toString();
  bob = (await UserModel.create({ email: "bob@example.com", name: "Bob" }))._id.toString();
});

/** Run an operation as `userId`; throws on GraphQL errors unless `allowErrors`. */
async function run<T = any>( // eslint-disable-line @typescript-eslint/no-explicit-any
  userId: string | null,
  source: string,
  variableValues: Record<string, unknown> = {},
): Promise<T> {
  const result = (await graphql({
    schema,
    source,
    variableValues,
    contextValue: createContext(userId),
  })) as ExecutionResult<T>;
  if (result.errors?.length) throw result.errors[0];
  return result.data as T;
}

async function errorCode(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (err) {
    return (err as { extensions?: { code?: string } }).extensions?.code;
  }
  throw new Error("Expected an error");
}

const BOARD = /* GraphQL */ `
  query ($id: ID!) {
    board(id: $id) {
      id
      title
      members {
        id
      }
      lists {
        id
        title
        cards {
          id
          title
          position
          assignees {
            id
          }
          dueDate
        }
      }
    }
  }
`;

/** The user's first project, creating their personal workspace if needed. */
async function projectOf(userId = ann): Promise<string> {
  await ensureWorkspace(userId);
  const data = await run(userId, `{ workspaces { projects { id } } }`);
  return data.workspaces[0].projects[0].id;
}

async function orgOf(userId = ann): Promise<string> {
  await ensureWorkspace(userId);
  return (await run(userId, `{ workspaces { id } }`)).workspaces[0].id;
}

async function newBoard(userId = ann, projectId?: string) {
  const data = await run(
    userId,
    `mutation ($p: ID!) { createBoard(projectId: $p, title: "Launch") { id lists { id title } } }`,
    { p: projectId ?? (await projectOf(userId)) },
  );
  return data.createBoard as { id: string; lists: { id: string; title: string }[] };
}

const PROJECT_BOARDS = `query ($p: ID!) { project(id: $p) { boards { id } } }`;

async function addCards(userId: string, listId: string, titles: string[]) {
  for (const title of titles) {
    await run(
      userId,
      `mutation ($l: ID!, $t: String!) { createCard(listId: $l, title: $t) { id } }`,
      {
        l: listId,
        t: title,
      },
    );
  }
}

async function cardTitles(boardId: string, userId = ann) {
  const { board } = await run(userId, BOARD, { id: boardId });
  return Object.fromEntries(
    board.lists.map((l: { title: string; cards: { title: string }[] }) => [
      l.title,
      l.cards.map((c) => c.title),
    ]),
  );
}

async function cardId(boardId: string, title: string) {
  const { board } = await run(ann, BOARD, { id: boardId });
  for (const l of board.lists)
    for (const c of l.cards) if (c.title === title) return c.id as string;
  throw new Error(`No card ${title}`);
}

describe("boards", () => {
  it("creates a board with default lists, visible only to members", async () => {
    const board = await newBoard();
    expect(board.lists.map((l) => l.title)).toEqual(["To do", "Doing", "Done"]);

    const p = await projectOf(ann);
    expect((await run(ann, PROJECT_BOARDS, { p })).project.boards).toHaveLength(1);
    expect((await run(bob, PROJECT_BOARDS, { p })).project).toBeNull();
    expect((await run(bob, BOARD, { id: board.id })).board).toBeNull();
  });

  it("requires sign-in", async () => {
    expect(await errorCode(run(null, `{ workspaces { id } }`))).toBe("UNAUTHENTICATED");
  });

  it("hides boards from non-members on mutations", async () => {
    const board = await newBoard();
    const code = await errorCode(
      run(bob, `mutation ($b: ID!) { createList(boardId: $b, title: "x") { id } }`, {
        b: board.id,
      }),
    );
    expect(code).toBe("NOT_FOUND");
  });

  it("validates input", async () => {
    const code = await errorCode(
      run(ann, `mutation ($p: ID!) { createBoard(projectId: $p, title: "   ") { id } }`, {
        p: await projectOf(ann),
      }),
    );
    expect(code).toBe("BAD_USER_INPUT");
  });

  it("keeps Show Viewers off until anyone on the board turns it on", async () => {
    const board = await newBoard();
    await run(
      ann,
      `mutation ($b: ID!, $e: String!) { addBoardMember(boardId: $b, email: $e) { id } }`,
      {
        b: board.id,
        e: "bob@example.com",
      },
    );
    const SHOW = `query ($id: ID!) { board(id: $id) { showViewers } }`;
    const SET = `mutation ($b: ID!, $on: Boolean) { updateBoard(id: $b, showViewers: $on) { title showViewers } }`;
    expect((await run(ann, SHOW, { id: board.id })).board.showViewers).toBe(false);
    // A guest can switch it, and leaving it out keeps it.
    expect((await run(bob, SET, { b: board.id, on: true })).updateBoard).toEqual({
      title: "Launch",
      showViewers: true,
    });
    expect((await run(ann, SET, { b: board.id })).updateBoard.showViewers).toBe(true);
    expect((await run(ann, SET, { b: board.id, on: false })).updateBoard.showViewers).toBe(false);
    expect(await errorCode(run(bob, SET, { b: (await newBoard()).id, on: true }))).toBe(
      "NOT_FOUND",
    );
  });
});

describe("list colors", () => {
  const COLORS = `query ($id: ID!) { board(id: $id) { lists { title color } } }`;
  const colorsOf = async (boardId: string) =>
    (await run(ann, COLORS, { id: boardId })).board.lists.map(
      (l: { title: string; color: string }) => [l.title, l.color],
    );
  const addList = (boardId: string, title: string, color?: string) =>
    run(
      ann,
      `mutation ($b: ID!, $t: String!, $c: String) {
        createList(boardId: $b, title: $t, color: $c) { id }
      }`,
      { b: boardId, t: title, c: color },
    );

  it("gives new lists the next default color, cycling after five", async () => {
    const board = await newBoard();
    await addList(board.id, "Review");
    await addList(board.id, "Shipped");
    await addList(board.id, "Later");
    expect(await colorsOf(board.id)).toEqual([
      ["To do", "#B3E5FC"],
      ["Doing", "#C8E6C9"],
      ["Done", "#FFECB3"],
      ["Review", "#F8BBD0"],
      ["Shipped", "#D1C4E9"],
      ["Later", "#B3E5FC"],
    ]);
  });

  it("uses a picked color and lets members change it", async () => {
    const board = await newBoard();
    await addList(board.id, "Review", "#C8E6C9");
    expect((await colorsOf(board.id))[3]).toEqual(["Review", "#C8E6C9"]);

    const SET = `mutation ($id: ID!, $c: String!) { updateListColor(id: $id, color: $c) { color } }`;
    const todo = board.lists[0].id;
    expect((await run(ann, SET, { id: todo, c: "#D1C4E9" })).updateListColor.color).toBe("#D1C4E9");
    expect(await errorCode(run(ann, SET, { id: todo, c: "blue" }))).toBe("BAD_USER_INPUT");
    expect(await errorCode(addList(board.id, "Bad", "#12345"))).toBe("BAD_USER_INPUT");
    expect(await errorCode(run(bob, SET, { id: todo, c: "#B3E5FC" }))).toBe("NOT_FOUND");
  });

  it("colors lists from before colors existed by their place, and keeps it", async () => {
    const board = await newBoard();
    await ListModel.updateMany({ boardId: board.id }, { $unset: { color: 1 } });
    // Move "Done" first: it takes the first default color and keeps it from then on.
    await run(ann, `mutation ($id: ID!, $a: ID) { moveList(id: $id, afterId: $a) { id } }`, {
      id: board.lists[2].id,
      a: board.lists[0].id,
    });
    expect(await colorsOf(board.id)).toEqual([
      ["Done", "#B3E5FC"],
      ["To do", "#C8E6C9"],
      ["Doing", "#FFECB3"],
    ]);
    const stored = await ListModel.findById(board.lists[2].id).lean();
    expect(stored?.color).toBe("#B3E5FC");
  });
});

describe("tags", () => {
  const TAGS = `query ($id: ID!) { board(id: $id) { tags { id name color } } }`;
  const tagsOf = async (boardId: string, userId = ann) =>
    (await run(userId, TAGS, { id: boardId })).board.tags as {
      id: string;
      name: string;
      color: string;
    }[];
  const SET_TAGS = `mutation ($id: ID!, $t: [ID!]) {
    updateCard(id: $id, tagIds: $t) { tags { name } }
  }`;
  const CREATE = `mutation ($b: ID!, $n: String!, $c: String!) {
    createTag(boardId: $b, name: $n, color: $c) { tags { name color } }
  }`;
  const UPDATE = `mutation ($b: ID!, $t: ID!, $n: String, $c: String) {
    updateTag(boardId: $b, tagId: $t, name: $n, color: $c) { tags { name color } }
  }`;
  const DELETE = `mutation ($b: ID!, $t: ID!) { deleteTag(boardId: $b, tagId: $t) { tags { name } } }`;

  it("gives new boards the default software tags", async () => {
    const board = await newBoard();
    expect((await tagsOf(board.id)).map((t) => t.name)).toEqual([
      "New Feature",
      "Bug",
      "UX/UI",
      "Improvement",
      "Tech Debt",
      "Documentation",
      "Testing",
      "Performance",
    ]);
  });

  it("gives boards from before tags the defaults once, without touching updatedAt", async () => {
    const board = await newBoard();
    await BoardModel.updateOne({ _id: board.id }, { $unset: { tags: 1 } }, { timestamps: false });
    const before = (await BoardModel.findById(board.id).lean())!.updatedAt;
    const first = await tagsOf(board.id);
    expect(first).toHaveLength(8);
    // Same ids the second time: they were stored, not made up per request.
    expect(await tagsOf(board.id)).toEqual(first);
    expect((await BoardModel.findById(board.id).lean())!.updatedAt).toEqual(before);
  });

  it("tags cards with the board's tags, in board order", async () => {
    const board = await newBoard();
    await addCards(ann, board.lists[0].id, ["Task"]);
    const id = await cardId(board.id, "Task");
    const [feature, bug] = await tagsOf(board.id);

    const set = await run(ann, SET_TAGS, { id, t: [bug.id, feature.id, bug.id] });
    expect(set.updateCard.tags).toEqual([{ name: "New Feature" }, { name: "Bug" }]);
    expect((await run(ann, SET_TAGS, { id, t: [] })).updateCard.tags).toEqual([]);

    // A tag from another board, or not a tag at all, is rejected.
    const other = await tagsOf((await newBoard()).id);
    expect(await errorCode(run(ann, SET_TAGS, { id, t: [other[0].id] }))).toBe("BAD_USER_INPUT");
    expect(await errorCode(run(ann, SET_TAGS, { id, t: ["nope"] }))).toBe("BAD_USER_INPUT");
  });

  it("creates, renames and recolors tags, with unique names", async () => {
    const board = await newBoard();
    const created = await run(ann, CREATE, { b: board.id, n: " Security ", c: "#283593" });
    expect(created.createTag.tags.at(-1)).toEqual({ name: "Security", color: "#283593" });

    expect(await errorCode(run(ann, CREATE, { b: board.id, n: "bug", c: "#283593" }))).toBe(
      "BAD_USER_INPUT",
    );
    expect(await errorCode(run(ann, CREATE, { b: board.id, n: "  ", c: "#283593" }))).toBe(
      "BAD_USER_INPUT",
    );
    expect(await errorCode(run(ann, CREATE, { b: board.id, n: "X", c: "red" }))).toBe(
      "BAD_USER_INPUT",
    );

    const bug = (await tagsOf(board.id))[1];
    const renamed = await run(ann, UPDATE, { b: board.id, t: bug.id, n: "Defect", c: "#4e342e" });
    expect(renamed.updateTag.tags[1]).toEqual({ name: "Defect", color: "#4e342e" });
    // Renaming to its own name in other case is fine; to another tag's name is not.
    await run(ann, UPDATE, { b: board.id, t: bug.id, n: "DEFECT" });
    expect(await errorCode(run(ann, UPDATE, { b: board.id, t: bug.id, n: "testing" }))).toBe(
      "BAD_USER_INPUT",
    );
  });

  it("deletes a tag from the board and from its cards", async () => {
    const board = await newBoard();
    await addCards(ann, board.lists[0].id, ["Task"]);
    const id = await cardId(board.id, "Task");
    const [feature, bug] = await tagsOf(board.id);
    await run(ann, SET_TAGS, { id, t: [feature.id, bug.id] });

    const after = await run(ann, DELETE, { b: board.id, t: bug.id });
    expect(after.deleteTag.tags.map((t: { name: string }) => t.name)).not.toContain("Bug");
    const card = await CardModel.findById(id).lean();
    expect(card!.tagIds.map(String)).toEqual([feature.id]);
    expect(await errorCode(run(ann, DELETE, { b: board.id, t: bug.id }))).toBe("NOT_FOUND");
  });

  it("only lets people who can open the board see or change its tags", async () => {
    const board = await newBoard();
    const [tag] = await tagsOf(board.id);
    expect((await run(bob, TAGS, { id: board.id })).board).toBeNull();
    const ops = [
      () => run(bob, CREATE, { b: board.id, n: "Mine", c: "#283593" }),
      () => run(bob, UPDATE, { b: board.id, t: tag.id, n: "Mine" }),
      () => run(bob, DELETE, { b: board.id, t: tag.id }),
    ];
    for (const op of ops) expect(await errorCode(op())).toBe("NOT_FOUND");
  });
});

describe("ordering", () => {
  it("moves cards between lists and within a list", async () => {
    const board = await newBoard();
    const [todo, doing] = board.lists;
    await addCards(ann, todo.id, ["A", "B", "C"]);
    await addCards(ann, doing.id, ["D"]);

    const MOVE = `mutation ($id: ID!, $to: ID!, $before: ID, $after: ID) {
      moveCard(id: $id, toListId: $to, beforeId: $before, afterId: $after) {
        fromList { cards { title } } toList { cards { title } }
      }
    }`;

    // B to the top of Doing, above D.
    const moved = await run(ann, MOVE, {
      id: await cardId(board.id, "B"),
      to: doing.id,
      after: await cardId(board.id, "D"),
    });
    expect(moved.moveCard.fromList.cards.map((c: { title: string }) => c.title)).toEqual([
      "A",
      "C",
    ]);
    expect(moved.moveCard.toList.cards.map((c: { title: string }) => c.title)).toEqual(["B", "D"]);

    // C to the top of To do, above A.
    await run(ann, MOVE, {
      id: await cardId(board.id, "C"),
      to: todo.id,
      after: await cardId(board.id, "A"),
    });
    // A into the empty Done list.
    await run(ann, MOVE, { id: await cardId(board.id, "A"), to: board.lists[2].id });

    expect(await cardTitles(board.id)).toEqual({ "To do": ["C"], Doing: ["B", "D"], Done: ["A"] });
  });

  it("rejects neighbors from another list", async () => {
    const board = await newBoard();
    const [todo, doing] = board.lists;
    await addCards(ann, todo.id, ["A", "B"]);
    const code = await errorCode(
      run(
        ann,
        `mutation ($id: ID!, $to: ID!, $b: ID) { moveCard(id: $id, toListId: $to, beforeId: $b) { card { id } } }`,
        {
          id: await cardId(board.id, "A"),
          to: doing.id,
          b: await cardId(board.id, "B"),
        },
      ),
    );
    expect(code).toBe("BAD_USER_INPUT");
  });

  it("reorders lists", async () => {
    const board = await newBoard();
    const [todo, , done] = board.lists;
    const data = await run(
      ann,
      `mutation ($id: ID!, $after: ID) { moveList(id: $id, afterId: $after) { lists { title } } }`,
      { id: done.id, after: todo.id },
    );
    expect(data.moveList.lists.map((l: { title: string }) => l.title)).toEqual([
      "Done",
      "To do",
      "Doing",
    ]);
  });

  it("recovers from duplicate positions by rebalancing", async () => {
    const board = await newBoard();
    const [todo] = board.lists;
    await addCards(ann, todo.id, ["A", "B", "C"]);
    // Simulate two concurrent inserts that picked the same key.
    await CardModel.updateMany({ title: { $in: ["B", "C"] } }, { $set: { position: "a1" } });
    const [b, c] = [await cardId(board.id, "B"), await cardId(board.id, "C")];
    const ordered = (await cardTitles(board.id))["To do"] as string[];
    const [first, second] = ordered.slice(1);
    await run(
      ann,
      `mutation ($id: ID!, $to: ID!, $before: ID, $after: ID) { moveCard(id: $id, toListId: $to, beforeId: $before, afterId: $after) { card { id } } }`,
      {
        id: await cardId(board.id, "A"),
        to: todo.id,
        before: first === "B" ? b : c,
        after: second === "B" ? b : c,
      },
    );
    const cards = await CardModel.find({ listId: todo.id }).lean();
    expect(new Set(cards.map((x) => x.position)).size).toBe(3);
    expect((await cardTitles(board.id))["To do"]).toEqual([first, "A", second]);
  });
});

describe("sharing and cards", () => {
  it("adds and removes members", async () => {
    const board = await newBoard();
    const ADD = `mutation ($b: ID!, $e: String!) { addBoardMember(boardId: $b, email: $e) { members { id } } }`;

    expect(await errorCode(run(ann, ADD, { b: board.id, e: "nobody@example.com" }))).toBe(
      "BAD_USER_INPUT",
    );
    const added = await run(ann, ADD, { b: board.id, e: "BOB@example.com" });
    expect(added.addBoardMember.members).toHaveLength(2);
    expect((await run(bob, BOARD, { id: board.id })).board.title).toBe("Launch");

    const REMOVE = `mutation ($b: ID!, $u: ID!) { removeBoardMember(boardId: $b, userId: $u) { members { id } } }`;
    expect(await errorCode(run(bob, REMOVE, { b: board.id, u: ann }))).toBe("FORBIDDEN");
    expect(await errorCode(run(ann, REMOVE, { b: board.id, u: ann }))).toBe("FORBIDDEN");

    await addCards(ann, board.lists[0].id, ["Task"]);
    const task = await cardId(board.id, "Task");
    await run(
      ann,
      `mutation ($id: ID!, $a: [ID!]) { updateCard(id: $id, assigneeIds: $a) { id } }`,
      {
        id: task,
        a: [bob],
      },
    );
    await run(ann, REMOVE, { b: board.id, u: bob });
    expect((await run(bob, BOARD, { id: board.id })).board).toBeNull();
    const { board: after } = await run(ann, BOARD, { id: board.id });
    expect(after.lists[0].cards[0].assignees).toEqual([]);
  });

  it("creates a card with its details in one go, checked like updates", async () => {
    const board = await newBoard();
    const tags = (
      await run(ann, `query ($id: ID!) { board(id: $id) { tags { id } } }`, {
        id: board.id,
      })
    ).board.tags;
    const CREATE = `mutation ($l: ID!, $t: String!, $d: String, $tags: [ID!], $due: String, $a: [ID!]) {
      createCard(listId: $l, title: $t, description: $d, tagIds: $tags, dueDate: $due, assigneeIds: $a) {
        cards { title description tags { id } dueDate assignees { id } }
      }
    }`;
    const vars = {
      l: board.lists[0].id,
      t: "Full",
      d: "Notes",
      tags: [tags[1].id],
      due: "2026-12-24",
      a: [ann],
    };
    const { createCard } = await run(ann, CREATE, vars);
    expect(createCard.cards).toEqual([
      {
        title: "Full",
        description: "Notes",
        tags: [{ id: tags[1].id }],
        dueDate: "2026-12-24T00:00:00.000Z",
        assignees: [{ id: ann }],
      },
    ]);

    // Same rules as updateCard, and nothing is created when they fail.
    expect(await errorCode(run(ann, CREATE, { ...vars, a: [bob] }))).toBe("BAD_USER_INPUT");
    expect(await errorCode(run(ann, CREATE, { ...vars, tags: ["nope"] }))).toBe("BAD_USER_INPUT");
    expect(await errorCode(run(ann, CREATE, { ...vars, due: "soon" }))).toBe("BAD_USER_INPUT");
    expect(await CardModel.countDocuments({ boardId: board.id })).toBe(1);
  });

  it("sets, keeps and clears a card's priority", async () => {
    const board = await newBoard();
    const created = await run(
      ann,
      `mutation ($l: ID!) { createCard(listId: $l, title: "Urgent", priority: HIGHEST) { cards { id priority } } }`,
      { l: board.lists[0].id },
    );
    const { id, priority } = created.createCard.cards[0];
    expect(priority).toBe("HIGHEST");

    const SET = `mutation ($id: ID!, $p: Priority, $t: String) {
      updateCard(id: $id, priority: $p, title: $t) { priority }
    }`;
    expect((await run(ann, SET, { id, p: "LOW" })).updateCard.priority).toBe("LOW");
    // Leaving priority out keeps it; passing null clears it.
    expect((await run(ann, SET, { id, t: "Renamed" })).updateCard.priority).toBe("LOW");
    expect((await run(ann, SET, { id, p: null })).updateCard.priority).toBeNull();
    // Not one of the five values: rejected by the GraphQL enum itself.
    await expect(run(ann, SET, { id, p: "URGENT" })).rejects.toThrow();

    // Cards from before priorities have none.
    await CardModel.updateOne({ _id: id }, { $unset: { priority: 1 } });
    expect((await run(ann, SET, { id, t: "Old" })).updateCard.priority).toBeNull();
  });

  it("updates card details", async () => {
    const board = await newBoard();
    await addCards(ann, board.lists[0].id, ["Task"]);
    const id = await cardId(board.id, "Task");
    const UPDATE = `mutation ($id: ID!, $due: String, $a: [ID!]) {
      updateCard(id: $id, dueDate: $due, assigneeIds: $a) { dueDate assignees { id } }
    }`;

    const set = await run(ann, UPDATE, { id, due: "2026-12-24" });
    expect(set.updateCard.dueDate).toBe("2026-12-24T00:00:00.000Z");

    // Leaving dueDate out keeps it; passing null clears it.
    const kept = await run(ann, UPDATE, { id, a: [] });
    expect(kept.updateCard.dueDate).toBe("2026-12-24T00:00:00.000Z");
    const cleared = await run(ann, UPDATE, { id, due: null });
    expect(cleared.updateCard.dueDate).toBeNull();

    expect(await errorCode(run(ann, UPDATE, { id, a: [bob] }))).toBe("BAD_USER_INPUT");
  });

  it("archives cards and lists", async () => {
    const board = await newBoard();
    await addCards(ann, board.lists[0].id, ["A", "B"]);
    await run(ann, `mutation ($id: ID!) { archiveCard(id: $id) { id } }`, {
      id: await cardId(board.id, "A"),
    });
    expect((await cardTitles(board.id))["To do"]).toEqual(["B"]);
    const data = await run(
      ann,
      `mutation ($id: ID!) { archiveList(id: $id) { lists { title } } }`,
      {
        id: board.lists[0].id,
      },
    );
    expect(data.archiveList.lists.map((l: { title: string }) => l.title)).toEqual([
      "Doing",
      "Done",
    ]);
  });

  it("only lets the board's creator or the org owner delete a board", async () => {
    const board = await newBoard();
    await run(
      ann,
      `mutation ($b: ID!) { addBoardMember(boardId: $b, email: "bob@example.com") { id } }`,
      {
        b: board.id,
      },
    );
    const DELETE = `mutation ($id: ID!) { deleteBoard(id: $id) }`;
    expect(await errorCode(run(bob, DELETE, { id: board.id }))).toBe("FORBIDDEN");
    await run(ann, DELETE, { id: board.id });
    const p = await projectOf(ann);
    expect((await run(ann, PROJECT_BOARDS, { p })).project.boards).toHaveLength(0);
  });
});

describe("archived cards", () => {
  const ARCHIVE = `mutation ($id: ID!) { archiveCard(id: $id) { id } }`;
  const ARCHIVED = `query ($id: ID!) {
    board(id: $id) { archivedCards { id title list { title archived } } }
  }`;
  const RESTORE = `mutation ($id: ID!, $listId: ID) {
    restoreCard(id: $id, listId: $listId) {
      card { title listId }
      list { title cards { title } }
      board { archivedCards { id } }
    }
  }`;

  it("lists archived cards, newest first, with their original list", async () => {
    const board = await newBoard();
    await addCards(ann, board.lists[0].id, ["A", "B", "C"]);
    const [a, b] = [await cardId(board.id, "A"), await cardId(board.id, "B")];
    await run(ann, ARCHIVE, { id: a });
    await new Promise((r) => setTimeout(r, 5)); // distinct updatedAt
    await run(ann, ARCHIVE, { id: b });

    const { board: data } = await run(ann, ARCHIVED, { id: board.id });
    expect(data.archivedCards.map((c: { title: string }) => c.title)).toEqual(["B", "A"]);
    expect(data.archivedCards[0].list).toEqual({ title: "To do", archived: false });
  });

  it("restores a card to the bottom of its original list", async () => {
    const board = await newBoard();
    await addCards(ann, board.lists[0].id, ["A", "B", "C"]);
    const a = await cardId(board.id, "A");
    await run(ann, ARCHIVE, { id: a });
    expect((await cardTitles(board.id))["To do"]).toEqual(["B", "C"]);

    const { restoreCard } = await run(ann, RESTORE, { id: a });
    expect(restoreCard.list.title).toBe("To do");
    expect(restoreCard.list.cards.map((c: { title: string }) => c.title)).toEqual(["B", "C", "A"]);
    expect(restoreCard.board.archivedCards).toEqual([]);
    expect((await cardTitles(board.id))["To do"]).toEqual(["B", "C", "A"]);
  });

  it("restores into another list when asked", async () => {
    const board = await newBoard();
    await addCards(ann, board.lists[0].id, ["A"]);
    await addCards(ann, board.lists[2].id, ["Z"]);
    const a = await cardId(board.id, "A");
    await run(ann, ARCHIVE, { id: a });
    await run(ann, RESTORE, { id: a, listId: board.lists[2].id });
    expect(await cardTitles(board.id)).toEqual({ "To do": [], Doing: [], Done: ["Z", "A"] });
  });

  it("needs a target list when the original list is archived", async () => {
    const board = await newBoard();
    await addCards(ann, board.lists[0].id, ["A"]);
    const a = await cardId(board.id, "A");
    await run(ann, ARCHIVE, { id: a });
    await run(ann, `mutation ($id: ID!) { archiveList(id: $id) { id } }`, {
      id: board.lists[0].id,
    });

    const { board: data } = await run(ann, ARCHIVED, { id: board.id });
    expect(data.archivedCards[0].list).toEqual({ title: "To do", archived: true });
    expect(await errorCode(run(ann, RESTORE, { id: a }))).toBe("BAD_USER_INPUT");
    // An archived list isn't a valid target either.
    expect(await errorCode(run(ann, RESTORE, { id: a, listId: board.lists[0].id }))).toBe(
      "NOT_FOUND",
    );

    await run(ann, RESTORE, { id: a, listId: board.lists[1].id });
    expect((await cardTitles(board.id)).Doing).toEqual(["A"]);
  });

  it("only restores archived cards, for board members, within the same board", async () => {
    const board = await newBoard();
    const other = await newBoard();
    await addCards(ann, board.lists[0].id, ["A"]);
    const a = await cardId(board.id, "A");

    // Not archived yet.
    expect(await errorCode(run(ann, RESTORE, { id: a }))).toBe("NOT_FOUND");
    await run(ann, ARCHIVE, { id: a });
    expect(await errorCode(run(bob, RESTORE, { id: a }))).toBe("NOT_FOUND");
    expect((await run(bob, ARCHIVED, { id: board.id })).board).toBeNull();
    expect(await errorCode(run(ann, RESTORE, { id: a, listId: other.lists[0].id }))).toBe(
      "BAD_USER_INPUT",
    );
  });
});

describe("archived lists", () => {
  const ARCHIVE_LIST = `mutation ($id: ID!) { archiveList(id: $id) { id } }`;
  const ARCHIVED_LISTS = `query ($id: ID!) {
    board(id: $id) { archivedLists { title archived cards { title } } }
  }`;
  const RESTORE_LIST = `mutation ($id: ID!) {
    restoreList(id: $id) {
      list { title archived }
      board { lists { title } archivedLists { id } }
    }
  }`;

  it("lists archived lists, newest first, with the cards they hold", async () => {
    const board = await newBoard();
    const [todo, , done] = board.lists;
    await addCards(ann, todo.id, ["A", "B"]);
    await run(ann, ARCHIVE_LIST, { id: done.id });
    await new Promise((r) => setTimeout(r, 5)); // distinct updatedAt
    await run(ann, ARCHIVE_LIST, { id: todo.id });

    const { board: data } = await run(ann, ARCHIVED_LISTS, { id: board.id });
    expect(data.archivedLists).toEqual([
      { title: "To do", archived: true, cards: [{ title: "A" }, { title: "B" }] },
      { title: "Done", archived: true, cards: [] },
    ]);
  });

  it("restores a list, with its cards, at the end of the board", async () => {
    const board = await newBoard();
    const [todo] = board.lists;
    await addCards(ann, todo.id, ["A", "B"]);
    await run(ann, ARCHIVE_LIST, { id: todo.id });
    expect(await cardTitles(board.id)).toEqual({ Doing: [], Done: [] });

    const { restoreList } = await run(ann, RESTORE_LIST, { id: todo.id });
    expect(restoreList.list).toEqual({ title: "To do", archived: false });
    expect(restoreList.board.lists.map((l: { title: string }) => l.title)).toEqual([
      "Doing",
      "Done",
      "To do",
    ]);
    expect(restoreList.board.archivedLists).toEqual([]);
    expect((await cardTitles(board.id))["To do"]).toEqual(["A", "B"]);
  });

  it("leaves separately archived cards archived, but restorable to the list again", async () => {
    const board = await newBoard();
    const [todo] = board.lists;
    await addCards(ann, todo.id, ["A", "B"]);
    const a = await cardId(board.id, "A");
    await run(ann, `mutation ($id: ID!) { archiveCard(id: $id) { id } }`, { id: a });
    await run(ann, ARCHIVE_LIST, { id: todo.id });
    await run(ann, RESTORE_LIST, { id: todo.id });

    expect((await cardTitles(board.id))["To do"]).toEqual(["B"]);
    // With its list back, the card no longer needs a target list.
    await run(ann, `mutation ($id: ID!) { restoreCard(id: $id) { card { id } } }`, { id: a });
    expect((await cardTitles(board.id))["To do"]).toEqual(["B", "A"]);
  });

  it("only restores archived lists, for board members", async () => {
    const board = await newBoard();
    const [todo] = board.lists;
    expect(await errorCode(run(ann, RESTORE_LIST, { id: todo.id }))).toBe("NOT_FOUND");
    await run(ann, ARCHIVE_LIST, { id: todo.id });
    expect(await errorCode(run(bob, RESTORE_LIST, { id: todo.id }))).toBe("NOT_FOUND");
    expect((await run(bob, ARCHIVED_LISTS, { id: board.id })).board).toBeNull();
  });
});

describe("permanent delete", () => {
  const DELETE_CARD = `mutation ($id: ID!) {
    deleteCard(id: $id) { deletedId list { title cards { title } } board { archivedCards { id } } }
  }`;
  const DELETE_LIST = `mutation ($id: ID!) {
    deleteList(id: $id) { deletedId board { lists { title } archivedLists { id } archivedCards { id } } }
  }`;
  const ARCHIVE_CARD = `mutation ($id: ID!) { archiveCard(id: $id) { id } }`;

  it("deletes an active card", async () => {
    const board = await newBoard();
    await addCards(ann, board.lists[0].id, ["A", "B"]);
    const a = await cardId(board.id, "A");
    const { deleteCard } = await run(ann, DELETE_CARD, { id: a });
    expect(deleteCard.deletedId).toBe(a);
    expect(deleteCard.list.cards.map((c: { title: string }) => c.title)).toEqual(["B"]);
    expect(await CardModel.countDocuments({ _id: a })).toBe(0);
  });

  it("deletes an archived card", async () => {
    const board = await newBoard();
    await addCards(ann, board.lists[0].id, ["A"]);
    const a = await cardId(board.id, "A");
    await run(ann, ARCHIVE_CARD, { id: a });
    const { deleteCard } = await run(ann, DELETE_CARD, { id: a });
    expect(deleteCard.board.archivedCards).toEqual([]);
    // Gone for good: it can't be restored.
    expect(
      await errorCode(
        run(ann, `mutation ($id: ID!) { restoreCard(id: $id) { card { id } } }`, { id: a }),
      ),
    ).toBe("NOT_FOUND");
  });

  it("deletes a list with all its cards, including archived ones", async () => {
    const board = await newBoard();
    const [todo, doing] = board.lists;
    await addCards(ann, todo.id, ["A", "B"]);
    await addCards(ann, doing.id, ["Keep"]);
    await run(ann, ARCHIVE_CARD, { id: await cardId(board.id, "A") });

    const { deleteList } = await run(ann, DELETE_LIST, { id: todo.id });
    expect(deleteList.deletedId).toBe(todo.id);
    expect(deleteList.board.lists.map((l: { title: string }) => l.title)).toEqual([
      "Doing",
      "Done",
    ]);
    expect(deleteList.board.archivedCards).toEqual([]);
    expect(await CardModel.countDocuments({ listId: todo.id })).toBe(0);
    expect((await cardTitles(board.id)).Doing).toEqual(["Keep"]);
  });

  it("deletes an archived list", async () => {
    const board = await newBoard();
    const [todo] = board.lists;
    await run(ann, `mutation ($id: ID!) { archiveList(id: $id) { id } }`, { id: todo.id });
    const { deleteList } = await run(ann, DELETE_LIST, { id: todo.id });
    expect(deleteList.board.archivedLists).toEqual([]);
  });

  it("only lets board members delete", async () => {
    const board = await newBoard();
    await addCards(ann, board.lists[0].id, ["A"]);
    const a = await cardId(board.id, "A");
    expect(await errorCode(run(bob, DELETE_CARD, { id: a }))).toBe("NOT_FOUND");
    expect(await errorCode(run(bob, DELETE_LIST, { id: board.lists[0].id }))).toBe("NOT_FOUND");
    expect((await cardTitles(board.id))["To do"]).toEqual(["A"]);
  });
});

describe("workspaces and projects", () => {
  const ADD_MEMBER = `mutation ($o: ID!, $e: String!) {
    addWorkspaceMember(workspaceId: $o, email: $e) { members { email } }
  }`;
  const REMOVE_MEMBER = `mutation ($o: ID!, $u: ID!) {
    removeWorkspaceMember(workspaceId: $o, userId: $u) { members { email } }
  }`;
  const ORGS = `{ workspaces { id name viewerIsOwner projects { name } } }`;
  const ASSIGN = `mutation ($id: ID!, $a: [ID!]) { updateCard(id: $id, assigneeIds: $a) { id } }`;

  it("gives every user a personal workspace, once", async () => {
    await ensureWorkspace(ann);
    await ensureWorkspace(ann);
    const { workspaces } = await run(ann, ORGS);
    expect(workspaces).toEqual([
      expect.objectContaining({
        name: "Personal",
        viewerIsOwner: true,
        projects: [{ name: "General" }],
      }),
    ]);
  });

  it("moves boards from before projects into the owner's workspace, keeping guests", async () => {
    // A board as it was stored before workspaces existed.
    const legacy = await BoardModel.create({
      title: "Old board",
      ownerId: ann,
      memberIds: [ann, bob],
    });
    await ListModel.create({ boardId: legacy._id, title: "To do", position: "a0" });

    await ensureWorkspace(ann);
    const moved = await BoardModel.findById(legacy._id).lean();
    expect(moved!.projectId?.toString()).toBe(await projectOf(ann));

    // Bob was shared on it and still is, as a guest.
    expect((await run(bob, BOARD, { id: legacy.id })).board.title).toBe("Old board");
    const shared = await run(bob, `{ sharedBoards { title } }`);
    expect(shared.sharedBoards).toEqual([{ title: "Old board" }]);
  });

  it("lets workspace members open every board in it", async () => {
    const board = await newBoard();
    const org = await orgOf(ann);
    expect((await run(bob, BOARD, { id: board.id })).board).toBeNull();

    await run(ann, ADD_MEMBER, { o: org, e: "bob@example.com" });
    expect((await run(bob, BOARD, { id: board.id })).board.title).toBe("Launch");
    expect((await run(bob, `{ sharedBoards { id } }`)).sharedBoards).toEqual([]);
    const { workspaces } = await run(bob, ORGS);
    // Bob's list includes Ann's workspace (both are called "Personal", so compare ids).
    expect(workspaces.map((o: { id: string }) => o.id)).toContain(org);

    // Already in the org, so they can't also be added as a guest.
    const SHARE = `mutation ($b: ID!) { addBoardMember(boardId: $b, email: "bob@example.com") { id } }`;
    expect(await errorCode(run(ann, SHARE, { b: board.id }))).toBe("BAD_USER_INPUT");
  });

  it("lets any member add people and projects, but only the owner manage the org", async () => {
    const org = await orgOf(ann);
    await run(ann, ADD_MEMBER, { o: org, e: "bob@example.com" });
    const cat = (await UserModel.create({ email: "cat@example.com", name: "Cat" }))._id.toString();

    // Bob (a member) can add Cat and create and rename a project.
    await run(bob, ADD_MEMBER, { o: org, e: "cat@example.com" });
    expect(await errorCode(run(bob, ADD_MEMBER, { o: org, e: "cat@example.com" }))).toBe(
      "BAD_USER_INPUT",
    );
    const created = await run(
      bob,
      `mutation ($o: ID!) {
        createProject(workspaceId: $o, name: "Marketing") { project { id } workspace { projects { name } } }
      }`,
      { o: org },
    );
    const names = created.createProject.workspace.projects.map((p: { name: string }) => p.name);
    expect(names).toEqual(["General", "Marketing"]);
    const marketing = created.createProject.project.id;
    await run(bob, `mutation ($id: ID!) { renameProject(id: $id, name: "Growth") { name } }`, {
      id: marketing,
    });

    // Only Ann can rename or delete the org, delete projects, or remove other members.
    const RENAME = `mutation ($o: ID!) { renameWorkspace(id: $o, name: "Acme") { name } }`;
    const DELETE_PROJECT = `mutation ($id: ID!) { deleteProject(id: $id) { id } }`;
    const DELETE_ORG = `mutation ($o: ID!) { deleteWorkspace(id: $o) }`;
    expect(await errorCode(run(bob, RENAME, { o: org }))).toBe("FORBIDDEN");
    expect(await errorCode(run(bob, DELETE_PROJECT, { id: marketing }))).toBe("FORBIDDEN");
    expect(await errorCode(run(bob, REMOVE_MEMBER, { o: org, u: cat }))).toBe("FORBIDDEN");
    expect(await errorCode(run(bob, DELETE_ORG, { o: org }))).toBe("FORBIDDEN");
    expect((await run(ann, RENAME, { o: org })).renameWorkspace.name).toBe("Acme");

    // Members can leave; the owner can't.
    const left = await run(cat, REMOVE_MEMBER, { o: org, u: cat });
    expect(left.removeWorkspaceMember.members.map((m: { email: string }) => m.email)).toEqual([
      "ann@example.com",
      "bob@example.com",
    ]);
    expect(await errorCode(run(ann, REMOVE_MEMBER, { o: org, u: ann }))).toBe("FORBIDDEN");
  });

  it("removes access and assignments when someone leaves, unless they're a guest", async () => {
    const org = await orgOf(ann);
    await run(ann, ADD_MEMBER, { o: org, e: "bob@example.com" });
    const plain = await newBoard();
    const guested = await newBoard();
    for (const board of [plain, guested]) {
      await addCards(ann, board.lists[0].id, ["Task"]);
      await run(ann, ASSIGN, { id: await cardId(board.id, "Task"), a: [bob] });
    }
    // Bob is also a guest on one board directly.
    await BoardModel.updateOne({ _id: guested.id }, { $addToSet: { memberIds: bob } });

    await run(ann, REMOVE_MEMBER, { o: org, u: bob });
    expect((await run(bob, BOARD, { id: plain.id })).board).toBeNull();
    const plainAfter = await run(ann, BOARD, { id: plain.id });
    expect(plainAfter.board.lists[0].cards[0].assignees).toEqual([]);
    expect((await run(bob, BOARD, { id: guested.id })).board.title).toBe("Launch");
    const guestedAfter = await run(ann, BOARD, { id: guested.id });
    expect(guestedAfter.board.lists[0].cards[0].assignees).toEqual([{ id: bob }]);
  });

  it("lets the board's creator or the org owner manage a board", async () => {
    const org = await orgOf(ann);
    await run(ann, ADD_MEMBER, { o: org, e: "bob@example.com" });
    const bobs = await newBoard(bob, await projectOf(ann));
    const anns = await newBoard(ann);
    const CAN = `query ($id: ID!) { board(id: $id) { viewerCanManage } }`;
    expect((await run(bob, CAN, { id: bobs.id })).board.viewerCanManage).toBe(true);
    expect((await run(ann, CAN, { id: bobs.id })).board.viewerCanManage).toBe(true);
    expect((await run(bob, CAN, { id: anns.id })).board.viewerCanManage).toBe(false);
  });

  it("only creates boards in projects the caller belongs to", async () => {
    const CREATE = `mutation ($p: ID!) { createBoard(projectId: $p, title: "Sneaky") { id } }`;
    expect(await errorCode(run(bob, CREATE, { p: await projectOf(ann) }))).toBe("NOT_FOUND");
  });

  it("deletes a project or an workspace with everything in it", async () => {
    const org = await orgOf(ann);
    const board = await newBoard();
    await addCards(ann, board.lists[0].id, ["A"]);

    const DELETE_PROJECT = `mutation ($id: ID!) { deleteProject(id: $id) { projects { id } } }`;
    const after = await run(ann, DELETE_PROJECT, { id: await projectOf(ann) });
    expect(after.deleteProject.projects).toEqual([]);
    expect(await BoardModel.countDocuments({ _id: board.id })).toBe(0);
    expect(await ListModel.countDocuments({ boardId: board.id })).toBe(0);
    expect(await CardModel.countDocuments({ boardId: board.id })).toBe(0);

    const CREATE_PROJECT = `mutation ($o: ID!) { createProject(workspaceId: $o, name: "X") { project { id } } }`;
    const second = await run(ann, CREATE_PROJECT, { o: org });
    await newBoard(ann, second.createProject.project.id);
    await run(ann, `mutation ($o: ID!) { deleteWorkspace(id: $o) }`, { o: org });
    expect((await run(ann, ORGS)).workspaces).toEqual([]);
    expect(await BoardModel.countDocuments({})).toBe(0);
  });
});

describe("comments and activity", () => {
  const FEED = `query ($id: ID!) {
    card(id: $id) {
      comments { id text editedAt viewerIsAuthor author { name } }
      activity {
        createdAt kind from to added removed actor { name } addedUsers { name } removedUsers { name }
      }
    }
  }`;
  const feed = async (id: string, userId = ann) => (await run(userId, FEED, { id })).card;
  const ADD = `mutation ($c: ID!, $t: String!) { addComment(cardId: $c, text: $t) { comments { id text } } }`;
  const EDIT = `mutation ($id: ID!, $t: String!) { updateComment(id: $id, text: $t) { text editedAt } }`;
  const DELETE = `mutation ($id: ID!) { deleteComment(id: $id) { comments { id } } }`;
  const MOVE = `mutation ($id: ID!, $to: ID!, $after: ID) {
    moveCard(id: $id, toListId: $to, afterId: $after) { card { id } }
  }`;

  async function setup() {
    const board = await newBoard();
    await run(
      ann,
      `mutation ($o: ID!) { addWorkspaceMember(workspaceId: $o, email: "bob@example.com") { id } }`,
      {
        o: await orgOf(ann),
      },
    );
    await addCards(ann, board.lists[0].id, ["A", "B"]);
    return { board, a: await cardId(board.id, "A"), b: await cardId(board.id, "B") };
  }

  it("adds comments, which only their author can edit or delete", async () => {
    const { a } = await setup();
    await run(ann, ADD, { c: a, t: "  First  " });
    const added = await run(bob, ADD, { c: a, t: "Second" });
    expect(added.addComment.comments.map((c: { text: string }) => c.text)).toEqual([
      "First",
      "Second",
    ]);
    const [first] = (await feed(a, bob)).comments;
    expect(first).toMatchObject({ author: { name: "Ann" }, viewerIsAuthor: false, editedAt: null });

    expect(await errorCode(run(bob, EDIT, { id: first.id, t: "Hacked" }))).toBe("FORBIDDEN");
    expect(await errorCode(run(bob, DELETE, { id: first.id }))).toBe("FORBIDDEN");
    expect(await errorCode(run(ann, ADD, { c: a, t: "   " }))).toBe("BAD_USER_INPUT");

    const edited = await run(ann, EDIT, { id: first.id, t: "First, edited" });
    expect(edited.updateComment.text).toBe("First, edited");
    expect(edited.updateComment.editedAt).not.toBeNull();

    const after = await run(ann, DELETE, { id: first.id });
    expect(after.deleteComment.comments).toHaveLength(1);
  });

  it("hides comments from people who can't open the board", async () => {
    const board = await newBoard();
    await addCards(ann, board.lists[0].id, ["A"]);
    const a = await cardId(board.id, "A");
    const { addComment } = await run(ann, ADD, { c: a, t: "Secret" });
    expect((await run(bob, FEED, { id: a })).card).toBeNull();
    expect(await errorCode(run(bob, ADD, { c: a, t: "Hi" }))).toBe("NOT_FOUND");
    expect(await errorCode(run(bob, DELETE, { id: addComment.comments[0].id }))).toBe("NOT_FOUND");
  });

  it("logs card changes, moves between lists, archiving and restoring", async () => {
    const { board, a, b } = await setup();
    const [todo, doing] = board.lists;
    const tags = (
      await run(ann, `query ($id: ID!) { board(id: $id) { tags { id name color } } }`, {
        id: board.id,
      })
    ).board.tags as { id: string; name: string; color: string }[];

    await run(
      ann,
      `mutation ($id: ID!, $t: [ID!], $a: [ID!]) {
        updateCard(id: $id, title: "A2", description: "Notes", tagIds: $t, dueDate: "2026-12-03",
          priority: HIGH, assigneeIds: $a) { id }
      }`,
      { id: a, t: [tags[0].id, tags[1].id], a: [bob] },
    );
    // Saving the same values again logs nothing.
    await run(
      ann,
      `mutation ($id: ID!, $t: [ID!]) {
        updateCard(id: $id, title: "A2", description: "Notes", tagIds: $t, priority: HIGH) { id }
      }`,
      { id: a, t: [tags[1].id, tags[0].id] },
    );
    await run(
      bob,
      `mutation ($id: ID!, $t: [ID!]) {
        updateCard(id: $id, tagIds: $t, dueDate: null, priority: null, assigneeIds: []) { id }
      }`,
      { id: a, t: [tags[1].id, tags[2].id] },
    );
    // Reordering within a list isn't logged; moving to another list is.
    await run(ann, MOVE, { id: a, to: todo.id, after: b });
    await run(bob, MOVE, { id: a, to: doing.id });
    await run(ann, `mutation ($id: ID!) { archiveCard(id: $id) { id } }`, { id: a });
    await run(
      ann,
      `mutation ($id: ID!, $l: ID) { restoreCard(id: $id, listId: $l) { card { id } } }`,
      {
        id: a,
        l: todo.id,
      },
    );

    const activity = (await feed(a)).activity;
    // One save's changes share a time, so the feed can show them as one entry.
    const firstSave = activity.slice(1, 7).map((e: { createdAt: string }) => e.createdAt);
    expect(new Set(firstSave).size).toBe(1);
    expect(activity).toEqual([
      expect.objectContaining({ kind: "CREATED", to: "To do", actor: { name: "Ann" } }),
      expect.objectContaining({ kind: "RENAMED", from: "A", to: "A2" }),
      expect.objectContaining({ kind: "DESCRIPTION" }),
      expect.objectContaining({ kind: "TAGS", added: [tags[0].name, tags[1].name], removed: [] }),
      expect.objectContaining({ kind: "DUE_DATE", from: null, to: "2026-12-03" }),
      expect.objectContaining({ kind: "PRIORITY", from: null, to: "HIGH" }),
      expect.objectContaining({
        kind: "ASSIGNEES",
        addedUsers: [{ name: "Bob" }],
        removedUsers: [],
      }),
      expect.objectContaining({
        kind: "TAGS",
        added: [tags[2].name],
        removed: [tags[0].name],
        actor: { name: "Bob" },
      }),
      expect.objectContaining({ kind: "DUE_DATE", from: "2026-12-03", to: null }),
      expect.objectContaining({ kind: "PRIORITY", from: "HIGH", to: null }),
      expect.objectContaining({
        kind: "ASSIGNEES",
        addedUsers: [],
        removedUsers: [{ name: "Bob" }],
      }),
      expect.objectContaining({
        kind: "MOVED",
        from: "To do",
        to: "Doing",
        actor: { name: "Bob" },
      }),
      expect.objectContaining({ kind: "ARCHIVED" }),
      expect.objectContaining({ kind: "RESTORED", to: "To do" }),
    ]);
    // Tag names stay readable after the tag is renamed or deleted.
    await run(ann, `mutation ($b: ID!, $t: ID!) { deleteTag(boardId: $b, tagId: $t) { id } }`, {
      b: board.id,
      t: tags[0].id,
    });
    expect((await feed(a)).activity[3].added).toEqual([tags[0].name, tags[1].name]);
    // The deleted tag keeps the chip color it had.
    const TAG_FEED = `query ($id: ID!) { card(id: $id) { activity { addedTags { name color } } } }`;
    const colors = (await run(ann, TAG_FEED, { id: a })).card.activity[3].addedTags;
    expect(colors).toEqual([
      { name: tags[0].name, color: tags[0].color },
      { name: tags[1].name, color: tags[1].color },
    ]);
  });

  it("logs a new card's starting details with its creation, at the same time", async () => {
    const board = await newBoard();
    const tags = (
      await run(ann, `query ($id: ID!) { board(id: $id) { tags { id name } } }`, { id: board.id })
    ).board.tags as { id: string; name: string }[];
    await run(
      ann,
      `mutation ($l: ID!, $t: [ID!], $a: [ID!]) {
        createCard(listId: $l, title: "New", description: "Notes", tagIds: $t, priority: LOW,
          dueDate: "2026-12-03", assigneeIds: $a) { id }
      }`,
      { l: board.lists[0].id, t: [tags[1].id], a: [ann] },
    );
    const activity = (await feed(await cardId(board.id, "New"))).activity;
    expect(activity.map((e: { kind: string }) => e.kind)).toEqual([
      "CREATED",
      "DESCRIPTION",
      "TAGS",
      "DUE_DATE",
      "PRIORITY",
      "ASSIGNEES",
    ]);
    expect(activity[2].added).toEqual([tags[1].name]);
    expect(new Set(activity.map((e: { createdAt: string }) => e.createdAt)).size).toBe(1);

    // A card created with just a title logs only that it was created.
    await addCards(ann, board.lists[0].id, ["Plain"]);
    const plain = (await feed(await cardId(board.id, "Plain"))).activity;
    expect(plain.map((e: { kind: string }) => e.kind)).toEqual(["CREATED"]);
  });

  it("colors tags in entries from before colors were recorded by the board's tags", async () => {
    const { board, a } = await setup();
    const card = (await CardModel.findById(a).lean())!;
    await ActivityModel.create({
      cardId: card._id,
      boardId: card.boardId,
      actorId: ann,
      kind: "TAGS",
      added: ["bug", "Gone"],
    });
    const TAG_FEED = `query ($id: ID!) { card(id: $id) { activity { addedTags { name color } } } }`;
    const bug = (await BoardModel.findById(board.id).lean())!.tags!.find((t) => t.name === "Bug")!;
    expect((await run(ann, TAG_FEED, { id: a })).card.activity.at(-1).addedTags).toEqual([
      { name: "bug", color: bug.color },
      { name: "Gone", color: "#9e9e9e" },
    ]);
  });

  it("deletes comments and activity with their card, list or board", async () => {
    const { board, a, b } = await setup();
    await run(ann, ADD, { c: a, t: "On A" });
    await run(ann, ADD, { c: b, t: "On B" });
    await run(ann, `mutation ($id: ID!) { deleteCard(id: $id) { deletedId } }`, { id: a });
    expect(await CommentModel.countDocuments({ cardId: a })).toBe(0);
    expect(await ActivityModel.countDocuments({ cardId: a })).toBe(0);
    expect(await CommentModel.countDocuments({ cardId: b })).toBe(1);

    await run(ann, `mutation ($id: ID!) { deleteList(id: $id) { deletedId } }`, {
      id: board.lists[0].id,
    });
    expect(await CommentModel.countDocuments({})).toBe(0);
    expect(await ActivityModel.countDocuments({})).toBe(0);

    await addCards(ann, board.lists[1].id, ["C"]);
    await run(ann, `mutation ($id: ID!) { deleteBoard(id: $id) }`, { id: board.id });
    expect(await ActivityModel.countDocuments({})).toBe(0);
  });
});

describe("sorting a list", () => {
  const SORT = `mutation ($id: ID!, $by: CardSort!) {
    sortList(id: $id, by: $by) { cards { title } }
  }`;
  const sortedTitles = async (listId: string, by: string, userId = ann) =>
    (await run(userId, SORT, { id: listId, by })).sortList.cards.map(
      (c: { title: string }) => c.title,
    );

  it("reorders the cards once by priority, then creation date", async () => {
    const board = await newBoard();
    const todo = board.lists[0].id;
    await addCards(ann, todo, ["None", "Low", "High 1", "High 2"]);
    const set = (title: string, priority: string) =>
      cardId(board.id, title).then((id) =>
        run(ann, `mutation ($id: ID!, $p: Priority) { updateCard(id: $id, priority: $p) { id } }`, {
          id,
          p: priority,
        }),
      );
    await set("Low", "LOW");
    await set("High 1", "HIGH");
    await set("High 2", "HIGH");

    expect(await sortedTitles(todo, "PRIORITY")).toEqual(["High 1", "High 2", "Low", "None"]);
    // Saved for everyone, and new cards still go to the bottom.
    await addCards(ann, todo, ["Newest"]);
    expect((await cardTitles(board.id))["To do"]).toEqual([
      "High 1",
      "High 2",
      "Low",
      "None",
      "Newest",
    ]);
    expect(await sortedTitles(todo, "CREATED_NEWEST")).toEqual([
      "Newest",
      "High 2",
      "High 1",
      "Low",
      "None",
    ]);
  });

  it("sorts by latest activity or comment, and by comment count", async () => {
    const board = await newBoard();
    const todo = board.lists[0].id;
    await addCards(ann, todo, ["A", "B", "C"]);
    const comment = async (title: string) =>
      run(ann, `mutation ($c: ID!) { addComment(cardId: $c, text: "Hi") { id } }`, {
        c: await cardId(board.id, title),
      });
    await comment("A");
    await comment("A");
    await comment("B");
    expect(await sortedTitles(todo, "UPDATED_NEWEST")).toEqual(["B", "A", "C"]);
    expect(await sortedTitles(todo, "UPDATED_OLDEST")).toEqual(["C", "A", "B"]);
    expect(await sortedTitles(todo, "MOST_COMMENTS")).toEqual(["A", "B", "C"]);
  });

  it("sorts by when cards arrived in the list, by moves as well as creation", async () => {
    const board = await newBoard();
    const [todo, doing] = board.lists;
    await addCards(ann, todo.id, ["Old here"]);
    await addCards(ann, doing.id, ["Moved in"]);
    await addCards(ann, todo.id, ["New here"]);
    // Created first of all, but arrives in To do last.
    await run(
      ann,
      `mutation ($id: ID!, $to: ID!) { moveCard(id: $id, toListId: $to) { card { id } } }`,
      {
        id: await cardId(board.id, "Moved in"),
        to: todo.id,
      },
    );
    expect(await sortedTitles(todo.id, "ADDED_NEWEST")).toEqual([
      "Moved in",
      "New here",
      "Old here",
    ]);
    expect(await sortedTitles(todo.id, "ADDED_OLDEST")).toEqual([
      "Old here",
      "New here",
      "Moved in",
    ]);
  });

  it("counts only the latest arrival for a card that left the list and came back", async () => {
    const board = await newBoard();
    const [todo, doing] = board.lists;
    await addCards(ann, todo.id, ["Round trip", "Second"]);
    const MOVE = `mutation ($id: ID!, $to: ID!) { moveCard(id: $id, toListId: $to) { card { id } } }`;
    const id = await cardId(board.id, "Round trip");
    await run(ann, MOVE, { id, to: doing.id });
    await run(ann, MOVE, { id, to: todo.id });
    expect(await sortedTitles(todo.id, "ADDED_NEWEST")).toEqual(["Round trip", "Second"]);
  });

  it("only lets board members sort, and ignores archived cards", async () => {
    const board = await newBoard();
    const todo = board.lists[0].id;
    await addCards(ann, todo, ["b", "a", "c"]);
    await run(ann, `mutation ($id: ID!) { archiveCard(id: $id) { id } }`, {
      id: await cardId(board.id, "c"),
    });
    expect(await sortedTitles(todo, "TITLE")).toEqual(["a", "b"]);
    expect(await errorCode(run(bob, SORT, { id: todo, by: "TITLE" }))).toBe("NOT_FOUND");
  });
});

describe("workspace join dates", () => {
  const MEMBERS = `query ($id: ID!) {
    workspace(id: $id) { memberships { joinedAt user { name } } }
  }`;
  const ADD = `mutation ($o: ID!, $e: String!) {
    addWorkspaceMember(workspaceId: $o, email: $e) { id }
  }`;
  const memberships = async (orgId: string, userId = ann) =>
    (await run(userId, MEMBERS, { id: orgId })).workspace.memberships as {
      joinedAt: string;
      user: { name: string };
    }[];

  it("records when people join, and forgets it when they leave", async () => {
    const org = await orgOf(ann);
    const before = Date.now();
    await run(ann, ADD, { o: org, e: "bob@example.com" });
    const [owner, member] = await memberships(org);
    expect(owner.user.name).toBe("Ann");
    expect(member.user.name).toBe("Bob");
    expect(Date.parse(member.joinedAt)).toBeGreaterThanOrEqual(before - 1000);
    expect(Date.parse(owner.joinedAt)).toBeLessThanOrEqual(Date.parse(member.joinedAt));

    await run(
      ann,
      `mutation ($o: ID!, $u: ID!) { removeWorkspaceMember(workspaceId: $o, userId: $u) { id } }`,
      {
        o: org,
        u: bob,
      },
    );
    const doc = (await OrganizationModel.findById(org).lean())!;
    expect(doc.memberSince!.map((m) => m.userId.toString())).toEqual([ann]);
  });

  it("backfills workspaces from before join dates: the owner's creation date, others now", async () => {
    const org = await orgOf(ann);
    await run(ann, ADD, { o: org, e: "bob@example.com" });
    const created = new Date("2025-03-01T12:00:00Z");
    await OrganizationModel.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(org) },
      { $unset: { memberSince: "" }, $set: { createdAt: created } },
    );
    const before = Date.now();
    const [owner, member] = await memberships(org);
    expect(owner.joinedAt).toBe(created.toISOString());
    expect(Date.parse(member.joinedAt)).toBeGreaterThanOrEqual(before - 1000);
    // Saved, so it doesn't change on the next read.
    expect(await memberships(org)).toEqual([owner, member]);
    const doc = (await OrganizationModel.findById(org).lean())!;
    expect(doc.memberSince).toHaveLength(2);
  });
});

describe("moving all cards", () => {
  const MOVE_ALL = `mutation ($from: ID!, $to: ID!) {
    moveAllCards(fromListId: $from, toListId: $to) {
      moved fromList { cards { title } } toList { cards { title } }
    }
  }`;

  it("moves a list's active cards to the bottom of another, in order, logging each move", async () => {
    const board = await newBoard();
    const [todo, doing] = board.lists;
    await addCards(ann, todo.id, ["A", "B", "C"]);
    await addCards(ann, doing.id, ["D"]);
    await run(ann, `mutation ($id: ID!) { archiveCard(id: $id) { id } }`, {
      id: await cardId(board.id, "C"),
    });

    const { moveAllCards } = await run(ann, MOVE_ALL, { from: todo.id, to: doing.id });
    expect(moveAllCards.moved).toBe(2);
    expect(moveAllCards.fromList.cards).toEqual([]);
    expect(moveAllCards.toList.cards.map((c: { title: string }) => c.title)).toEqual([
      "D",
      "A",
      "B",
    ]);
    // The archived card stays with its list.
    expect((await CardModel.findOne({ title: "C" }).lean())!.listId.toString()).toBe(todo.id);

    const FEED = `query ($id: ID!) { card(id: $id) { activity { kind from to } } }`;
    const activity = (await run(ann, FEED, { id: await cardId(board.id, "A") })).card.activity;
    expect(activity.at(-1)).toEqual({ kind: "MOVED", from: "To do", to: "Doing" });
  });

  it("rejects the same list, lists on other boards, and people who can't open the board", async () => {
    const board = await newBoard();
    const other = await newBoard();
    const [todo] = board.lists;
    expect(await errorCode(run(ann, MOVE_ALL, { from: todo.id, to: todo.id }))).toBe(
      "BAD_USER_INPUT",
    );
    expect(await errorCode(run(ann, MOVE_ALL, { from: todo.id, to: other.lists[0].id }))).toBe(
      "BAD_USER_INPUT",
    );
    expect(await errorCode(run(bob, MOVE_ALL, { from: todo.id, to: board.lists[1].id }))).toBe(
      "NOT_FOUND",
    );
  });
});

describe("importing cards", () => {
  const IMPORT = `mutation ($l: ID!, $cards: [ImportCardInput!]!) {
    importCards(listId: $l, cards: $cards) {
      list { cards { title description priority dueDate tags { name color } } }
      board { tags { name color } }
    }
  }`;

  it("adds the file's cards to the bottom of the list, matching tags by name", async () => {
    const board = await newBoard();
    const [todo] = board.lists;
    await addCards(ann, todo.id, ["Already here"]);
    const { importCards } = await run(ann, IMPORT, {
      l: todo.id,
      cards: [
        {
          title: "  Fix login ",
          description: "Steps…",
          tags: [{ name: "bug", color: "#000000" }, { name: "BUG" }],
          priority: "HIGH",
          dueDate: "2026-12-01",
        },
        { title: "Plain card" },
      ],
    });
    expect(importCards.list.cards).toEqual([
      { title: "Already here", description: "", priority: null, dueDate: null, tags: [] },
      {
        title: "Fix login",
        description: "Steps…",
        priority: "HIGH",
        dueDate: "2026-12-01T00:00:00.000Z",
        // The board's Bug keeps its own color.
        tags: [{ name: "Bug", color: "#c62828" }],
      },
      { title: "Plain card", description: "", priority: null, dueDate: null, tags: [] },
    ]);
    expect(importCards.board.tags).toHaveLength(DEFAULT_TAGS.length);

    const FEED = `query ($id: ID!) { card(id: $id) { activity { kind to } } }`;
    const activity = (await run(ann, FEED, { id: await cardId(board.id, "Fix login") })).card
      .activity;
    expect(activity[0]).toEqual({ kind: "CREATED", to: "To do" });
  });

  it("adds the tags the board doesn't have, in the file's color or the next unused one", async () => {
    const board = await newBoard();
    const [todo] = board.lists;
    const { importCards } = await run(ann, IMPORT, {
      l: todo.id,
      cards: [
        { title: "A", tags: [{ name: "Urgent" }, { name: "Bug" }] },
        { title: "B", tags: [{ name: "urgent" }, { name: "Idea", color: "#1565C0" }] },
      ],
    });
    // A new board's default tags use every palette color but black.
    const added = [
      { name: "Urgent", color: "#000000" },
      { name: "Idea", color: "#1565c0" },
    ];
    expect(importCards.board.tags.slice(DEFAULT_TAGS.length)).toEqual(added);
    expect(importCards.list.cards.map((c: { tags: unknown[] }) => c.tags)).toEqual([
      [{ name: "Bug", color: "#c62828" }, added[0]],
      added,
    ]);
    const stored = (await BoardModel.findById(board.id).lean())!.tags!;
    expect(stored.map((t) => t.name)).toEqual([
      ...DEFAULT_TAGS.map((t) => t.name),
      "Urgent",
      "Idea",
    ]);

    // The activity log names the new tags too.
    const FEED = `query ($id: ID!) { card(id: $id) { activity { kind added } } }`;
    const activity = (await run(ann, FEED, { id: await cardId(board.id, "B") })).card.activity;
    expect(activity).toContainEqual({ kind: "TAGS", added: ["Urgent", "Idea"] });

    // Importing again finds them instead of adding them twice.
    const again = await run(ann, IMPORT, {
      l: todo.id,
      cards: [{ title: "C", tags: [{ name: "IDEA", color: "#ff9800" }] }],
    });
    expect(again.importCards.board.tags).toHaveLength(DEFAULT_TAGS.length + 2);
    expect(again.importCards.list.cards[2].tags).toEqual([added[1]]);
  });

  it("skips new tags once the board has as many as it can", async () => {
    const board = await newBoard();
    const [todo] = board.lists;
    const filler = Array.from({ length: MAX_TAGS - DEFAULT_TAGS.length - 1 }, (_, i) => ({
      _id: new mongoose.Types.ObjectId(),
      name: `Tag ${i}`,
      color: "#9e9e9e",
    }));
    await BoardModel.updateOne({ _id: board.id }, { $push: { tags: { $each: filler } } });
    const { importCards } = await run(ann, IMPORT, {
      l: todo.id,
      cards: [{ title: "A", tags: [{ name: "One" }, { name: "Two" }] }],
    });
    expect(importCards.board.tags).toHaveLength(MAX_TAGS);
    expect(importCards.list.cards[0].tags.map((t: { name: string }) => t.name)).toEqual(["One"]);
  });

  it("rejects bad files and people who can't open the board", async () => {
    const board = await newBoard();
    const [todo] = board.lists;
    const bad = (cards: unknown[]) => errorCode(run(ann, IMPORT, { l: todo.id, cards }));
    expect(await bad([])).toBe("BAD_USER_INPUT");
    expect(await bad([{ title: "   " }])).toBe("BAD_USER_INPUT");
    expect(await bad([{ title: "A", dueDate: "next week" }])).toBe("BAD_USER_INPUT");
    expect(await bad(Array.from({ length: 201 }, (_, i) => ({ title: `Card ${i}` })))).toBe(
      "BAD_USER_INPUT",
    );
    expect(await errorCode(run(bob, IMPORT, { l: todo.id, cards: [{ title: "A" }] }))).toBe(
      "NOT_FOUND",
    );
    expect(await CardModel.countDocuments({ listId: todo.id })).toBe(0);
  });
});

describe("home page", () => {
  const RECENT = `{ recentBoards { title lastActivityAt } }`;
  const ASSIGNED = `{ assignedCards { title dueDate board { title } list { title } } }`;
  const addMember = async (org: string, email = "bob@example.com") =>
    run(
      ann,
      `mutation ($o: ID!, $e: String!) { addWorkspaceMember(workspaceId: $o, email: $e) { id } }`,
      {
        o: org,
        e: email,
      },
    );
  const newBoardTitled = async (title: string, userId = ann) => {
    const { createBoard } = await run(
      userId,
      `mutation ($p: ID!, $t: String!) { createBoard(projectId: $p, title: $t) { id lists { id } } }`,
      { p: await projectOf(userId), t: title },
    );
    return createBoard as { id: string; lists: { id: string }[] };
  };

  it("lists boards the viewer can open, most recent card activity first", async () => {
    const older = await newBoardTitled("Older");
    await newBoardTitled("Newer");
    // Card work on the older board makes it the most recent.
    await addCards(ann, older.lists[0].id, ["Work"]);
    const titles = (await run(ann, RECENT)).recentBoards.map((b: { title: string }) => b.title);
    expect(titles).toEqual(["Older", "Newer"]);
    // Bob isn't in Ann's workspace or a guest, so he sees only his own (none yet).
    await projectOf(bob);
    expect((await run(bob, RECENT)).recentBoards).toEqual([]);
  });

  it("includes boards the viewer is a guest on", async () => {
    const board = await newBoardTitled("Guest board");
    await projectOf(bob);
    await run(
      ann,
      `mutation ($b: ID!) { addBoardMember(boardId: $b, email: "bob@example.com") { id } }`,
      {
        b: board.id,
      },
    );
    const titles = (await run(bob, RECENT)).recentBoards.map((b: { title: string }) => b.title);
    expect(titles).toEqual(["Guest board"]);
  });

  it("lists active cards assigned to the viewer, due soonest first", async () => {
    const org = await orgOf(ann);
    await addMember(org);
    const board = await newBoardTitled("Launch");
    const [todo, doing, done] = board.lists;
    await addCards(ann, todo.id, [
      "Later",
      "Soon",
      "No date",
      "Not mine",
      "Archived",
      "In archived list",
    ]);
    await addCards(ann, done.id, ["Done list card"]);
    const assign = async (title: string, dueDate: string | null, who = [bob]) =>
      run(
        ann,
        `mutation ($id: ID!, $a: [ID!], $d: String) { updateCard(id: $id, assigneeIds: $a, dueDate: $d) { id } }`,
        {
          id: await cardId(board.id, title),
          a: who,
          d: dueDate,
        },
      );
    await assign("Later", "2026-12-20");
    await assign("Soon", "2026-12-01");
    await assign("No date", null);
    await assign("Not mine", "2026-12-02", [ann]);
    await assign("Archived", "2026-12-01");
    await assign("Done list card", "2026-12-03");
    await run(ann, `mutation ($id: ID!) { archiveCard(id: $id) { id } }`, {
      id: await cardId(board.id, "Archived"),
    });
    await assign("In archived list", "2026-12-01");
    await run(
      ann,
      `mutation ($id: ID!, $to: ID!) { moveCard(id: $id, toListId: $to) { card { id } } }`,
      {
        id: await cardId(board.id, "In archived list"),
        to: doing.id,
      },
    );
    await run(ann, `mutation ($id: ID!) { archiveList(id: $id) { id } }`, { id: doing.id });

    const cards = (await run(bob, ASSIGNED)).assignedCards;
    expect(cards.map((c: { title: string }) => c.title)).toEqual([
      "Soon",
      "Done list card",
      "Later",
      "No date",
    ]);
    expect(cards[0]).toMatchObject({ board: { title: "Launch" }, list: { title: "To do" } });

    // After leaving the workspace, Bob loses the board and its cards.
    await run(
      ann,
      `mutation ($o: ID!, $u: ID!) { removeWorkspaceMember(workspaceId: $o, userId: $u) { id } }`,
      {
        o: org,
        u: bob,
      },
    );
    expect((await run(bob, ASSIGNED)).assignedCards).toEqual([]);
  });

  it("stores the start page preference, home by default", async () => {
    expect((await run(ann, `{ me { startPage } }`)).me.startPage).toBe("HOME");
    const set = await run(ann, `mutation { setStartPage(page: LAST_WORKSPACE) { startPage } }`);
    expect(set.setStartPage.startPage).toBe("LAST_WORKSPACE");
    expect((await run(ann, `{ me { startPage } }`)).me.startPage).toBe("LAST_WORKSPACE");
  });

  it("sends people to their start page, making sure they have a workspace", async () => {
    // A brand-new user gets "Personal" and lands on home.
    expect(await startPath(bob)).toBe("/home");
    const [personal] = await OrganizationModel.find({ memberIds: bob }).lean();
    expect(personal.name).toBe("Personal");

    await UserModel.updateOne({ _id: bob }, { $set: { startPage: "LAST_WORKSPACE" } });
    const second = (await run(bob, `mutation { createWorkspace(name: "Second") { id } }`))
      .createWorkspace.id as string;
    expect(await startPath(bob, second)).toBe(`/w/${second}`);
    // No cookie, or one for a workspace they've left: their first workspace.
    expect(await startPath(bob)).toBe(`/w/${personal._id.toString()}`);
    expect(await startPath(bob, new mongoose.Types.ObjectId().toString())).toBe(
      `/w/${personal._id.toString()}`,
    );
  });
});

describe("home page at a glance", () => {
  const ACTIVITY = `query ($tz: String!, $days: Int) { myActivity(timeZone: $tz, days: $days) { date count } }`;

  it("counts every assigned card, not just the first 50", async () => {
    const board = await newBoard();
    const titles = Array.from({ length: 55 }, (_, i) => `Card ${i}`);
    await addCards(ann, board.lists[0].id, titles);
    const ids = (await CardModel.find({ boardId: board.id }).lean()).map((c) => c._id);
    await CardModel.updateMany(
      { _id: { $in: ids.slice(0, 52) } },
      { $set: { assigneeIds: [ann] } },
    );
    const data = await run(ann, `{ assignedCardCount assignedCards { id } }`);
    expect(data.assignedCardCount).toBe(52);
    expect(data.assignedCards).toHaveLength(50);
    await projectOf(bob);
    expect((await run(bob, `{ assignedCardCount }`)).assignedCardCount).toBe(0);
  });

  it("counts the viewer's own activity and comments per day in their time zone", async () => {
    const board = await newBoard();
    await addCards(ann, board.lists[0].id, ["A"]);
    const a = await cardId(board.id, "A");
    await run(ann, `mutation ($c: ID!) { addComment(cardId: $c, text: "Hi") { id } }`, { c: a });
    // Another user's action on the same card doesn't count for Ann.
    await ActivityModel.create({
      cardId: a,
      boardId: board.id,
      actorId: bob,
      kind: "DESCRIPTION",
    });

    const days = (await run(ann, ACTIVITY, { tz: "America/Toronto" })).myActivity as {
      date: string;
      count: number;
    }[];
    expect(days).toHaveLength(14);
    // Created the card and commented.
    expect(days.at(-1)!.count).toBe(2);
    expect(days.slice(0, -1).every((d) => d.count === 0)).toBe(true);
    expect(days.at(-1)!.date).toBe(
      new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto" }).format(new Date()),
    );
  });

  it("counts one save that logs several entries as one action", async () => {
    const board = await newBoard();
    await run(
      ann,
      `mutation ($l: ID!, $a: [ID!]) {
        createCard(listId: $l, title: "Detailed", dueDate: "2026-12-03", priority: HIGH, assigneeIds: $a) { id }
      }`,
      { l: board.lists[0].id, a: [ann] },
    );
    expect(await ActivityModel.countDocuments({})).toBe(4);
    const days = (await run(ann, ACTIVITY, { tz: "UTC" })).myActivity as { count: number }[];
    expect(days.at(-1)!.count).toBe(1);
  });

  it("puts an action on the viewer's local day", async () => {
    const board = await newBoard();
    await addCards(ann, board.lists[0].id, ["A"]);
    // Move Ann's only activity entry to 20:00 UTC yesterday: still "yesterday" in Toronto
    // (15:00), but already "today" in Tokyo (05:00 the next day).
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
    yesterday.setUTCHours(20, 0, 0, 0);
    await ActivityModel.collection.updateMany({}, { $set: { createdAt: yesterday } });
    const dayOf = async (tz: string) => {
      const days = (await run(ann, ACTIVITY, { tz, days: 3 })).myActivity as {
        date: string;
        count: number;
      }[];
      return days.find((d) => d.count > 0)?.date;
    };
    const local = (tz: string) =>
      new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(yesterday);
    expect(await dayOf("America/Toronto")).toBe(local("America/Toronto"));
    expect(await dayOf("Asia/Tokyo")).toBe(local("Asia/Tokyo"));
    expect(local("America/Toronto")).not.toBe(local("Asia/Tokyo"));
  });

  it("rejects unknown time zones", async () => {
    await projectOf(ann);
    expect(await errorCode(run(ann, ACTIVITY, { tz: "Mars/Olympus" }))).toBe("BAD_USER_INPUT");
  });
});

describe("favorites", () => {
  const STAR_BOARD = `mutation ($b: ID!, $f: Boolean!) {
    setBoardFavorite(boardId: $b, favorite: $f) {
      board { title viewerFavorite }
      me { favoriteBoards { title } favoriteWorkspaces { name } }
    }
  }`;
  const STAR_ORG = `mutation ($o: ID!, $f: Boolean!) {
    setWorkspaceFavorite(workspaceId: $o, favorite: $f) {
      workspace { name viewerFavorite }
      me { favoriteWorkspaces { name } }
    }
  }`;
  const MINE = `{ me { favoriteBoards { title } favoriteWorkspaces { name } } }`;
  const titledBoard = async (title: string, userId = ann) =>
    (
      await run(
        userId,
        `mutation ($p: ID!, $t: String!) { createBoard(projectId: $p, title: $t) { id } }`,
        { p: await projectOf(userId), t: title },
      )
    ).createBoard.id as string;

  it("stars and unstars boards, keeping the order they were starred", async () => {
    const launch = await titledBoard("Launch");
    const website = await titledBoard("Website");
    await run(ann, STAR_BOARD, { b: website, f: true });
    const starred = await run(ann, STAR_BOARD, { b: launch, f: true });
    expect(starred.setBoardFavorite.board).toEqual({ title: "Launch", viewerFavorite: true });
    expect(starred.setBoardFavorite.me.favoriteBoards).toEqual([
      { title: "Website" },
      { title: "Launch" },
    ]);
    // Starring again changes nothing.
    await run(ann, STAR_BOARD, { b: launch, f: true });
    expect((await run(ann, MINE)).me.favoriteBoards).toHaveLength(2);

    const unstarred = await run(ann, STAR_BOARD, { b: website, f: false });
    expect(unstarred.setBoardFavorite.board.viewerFavorite).toBe(false);
    expect(unstarred.setBoardFavorite.me.favoriteBoards).toEqual([{ title: "Launch" }]);
  });

  it("stars and unstars workspaces", async () => {
    const org = await orgOf(ann);
    const on = await run(ann, STAR_ORG, { o: org, f: true });
    expect(on.setWorkspaceFavorite.workspace).toEqual({ name: "Personal", viewerFavorite: true });
    expect(on.setWorkspaceFavorite.me.favoriteWorkspaces).toEqual([{ name: "Personal" }]);
    const off = await run(ann, STAR_ORG, { o: org, f: false });
    expect(off.setWorkspaceFavorite.me.favoriteWorkspaces).toEqual([]);
  });

  it("only lets people star what they can open, and drops what they lose", async () => {
    const org = await orgOf(ann);
    const board = await titledBoard("Launch");
    await projectOf(bob);
    expect(await errorCode(run(bob, STAR_BOARD, { b: board, f: true }))).toBe("NOT_FOUND");
    expect(await errorCode(run(bob, STAR_ORG, { o: org, f: true }))).toBe("NOT_FOUND");

    await run(
      ann,
      `mutation ($o: ID!) { addWorkspaceMember(workspaceId: $o, email: "bob@example.com") { id } }`,
      { o: org },
    );
    await run(bob, STAR_BOARD, { b: board, f: true });
    await run(bob, STAR_ORG, { o: org, f: true });
    expect((await run(bob, MINE)).me).toEqual({
      favoriteBoards: [{ title: "Launch" }],
      favoriteWorkspaces: [{ name: "Personal" }],
    });

    // Removed from the workspace: its board and the workspace drop out of Bob's favorites.
    await run(
      ann,
      `mutation ($o: ID!, $u: ID!) { removeWorkspaceMember(workspaceId: $o, userId: $u) { id } }`,
      { o: org, u: bob },
    );
    expect((await run(bob, MINE)).me).toEqual({ favoriteBoards: [], favoriteWorkspaces: [] });
  });

  it("keeps someone's favorites to themselves", async () => {
    const org = await orgOf(ann);
    await run(
      ann,
      `mutation ($o: ID!) { addWorkspaceMember(workspaceId: $o, email: "bob@example.com") { id } }`,
      { o: org },
    );
    const members = (
      await run(
        bob,
        `query ($o: ID!) { workspace(id: $o) { members { email favoriteBoards { id } } } }`,
        {
          o: org,
        },
      )
    ).workspace.members as { email: string; favoriteBoards: unknown }[];
    expect(members.find((m) => m.email === "ann@example.com")!.favoriteBoards).toBeNull();
  });
});

describe("project dashboard", () => {
  const DASHBOARD = `query ($p: ID!) {
    project(id: $p) {
      openCardCount
      dueCards { title dueDate }
      priorityCounts { priority count }
      boards { title openCardCount }
      activity(timeZone: "UTC") { date count }
      topContributors { count user { name } }
      recentActivity {
        card { title }
        activity { kind }
        comment { text }
      }
    }
  }`;
  const UPDATE = `mutation ($id: ID!, $due: String, $p: Priority, $t: String) {
    updateCard(id: $id, dueDate: $due, priority: $p, title: $t) { id }
  }`;

  it("counts open cards, due cards and priorities on the project's boards only", async () => {
    const project = await projectOf(ann);
    const board = await newBoard(ann, project);
    const [todo, doing, done] = board.lists;
    await addCards(ann, todo.id, ["Due later", "Plain", "Archived"]);
    await addCards(ann, doing.id, ["Due soon"]);
    await addCards(ann, done.id, ["In archived list"]);
    await run(ann, UPDATE, { id: await cardId(board.id, "Due later"), due: "2030-05-02" });
    await run(ann, UPDATE, {
      id: await cardId(board.id, "Due soon"),
      due: "2030-05-01",
      p: "HIGH",
    });
    await run(ann, UPDATE, { id: await cardId(board.id, "In archived list"), due: "2030-01-01" });
    await run(ann, `mutation ($id: ID!) { archiveCard(id: $id) { id } }`, {
      id: await cardId(board.id, "Archived"),
    });
    await run(ann, `mutation ($id: ID!) { archiveList(id: $id) { id } }`, { id: done.id });

    // A board in another project doesn't count.
    const other = (
      await run(
        ann,
        `mutation ($o: ID!) { createProject(workspaceId: $o, name: "Other") { project { id } } }`,
        { o: await orgOf(ann) },
      )
    ).createProject.project.id;
    const elsewhere = await newBoard(ann, other);
    await addCards(ann, elsewhere.lists[0].id, ["Elsewhere"]);

    const { project: p } = await run(ann, DASHBOARD, { p: project });
    expect(p.openCardCount).toBe(3);
    expect(p.dueCards.map((c: { title: string }) => c.title)).toEqual(["Due soon", "Due later"]);
    expect(p.priorityCounts).toEqual([
      { priority: "HIGHEST", count: 0 },
      { priority: "HIGH", count: 1 },
      { priority: "MEDIUM", count: 0 },
      { priority: "LOW", count: 0 },
      { priority: "LOWEST", count: 0 },
      { priority: null, count: 2 },
    ]);
    expect(p.boards).toEqual([{ title: "Launch", openCardCount: 3 }]);
  });

  it("counts and lists everyone's actions, one save as one", async () => {
    const project = await projectOf(ann);
    await run(
      ann,
      `mutation ($o: ID!) { addWorkspaceMember(workspaceId: $o, email: "bob@example.com") { id } }`,
      { o: await orgOf(ann) },
    );
    const board = await newBoard(ann, project);
    await addCards(ann, board.lists[0].id, ["Fix login"]);
    const card = await cardId(board.id, "Fix login");
    // One save that changes two things.
    await run(ann, UPDATE, { id: card, p: "LOW", t: "Fix sign-in" });
    await run(bob, `mutation ($c: ID!) { addComment(cardId: $c, text: "On it") { id } }`, {
      c: card,
    });

    const { project: p } = await run(ann, DASHBOARD, { p: project });
    expect(p.activity).toHaveLength(14);
    expect(p.activity.at(-1).count).toBe(3);
    expect(p.activity.slice(0, -1).every((d: { count: number }) => d.count === 0)).toBe(true);
    expect(p.topContributors).toEqual([
      { count: 2, user: { name: "Ann" } },
      { count: 1, user: { name: "Bob" } },
    ]);
    expect(p.recentActivity).toEqual([
      { card: { title: "Fix sign-in" }, activity: null, comment: { text: "On it" } },
      {
        card: { title: "Fix sign-in" },
        activity: [{ kind: "RENAMED" }, { kind: "PRIORITY" }],
        comment: null,
      },
      { card: { title: "Fix sign-in" }, activity: [{ kind: "CREATED" }], comment: null },
    ]);
  });

  it("hides the project from people outside its workspace", async () => {
    const project = await projectOf(ann);
    await projectOf(bob);
    expect((await run(bob, DASHBOARD, { p: project })).project).toBeNull();
  });
});

describe("transferring workspace ownership", () => {
  const TRANSFER = `mutation ($o: ID!, $u: ID!) {
    transferWorkspaceOwnership(workspaceId: $o, userId: $u) {
      viewerIsOwner
      owner { name }
      members { name }
      memberships { joinedAt user { name } }
    }
  }`;
  const ADD_BOB = `mutation ($o: ID!) { addWorkspaceMember(workspaceId: $o, email: "bob@example.com") { id } }`;

  it("makes another member the owner and keeps the old owner as a member", async () => {
    const org = await orgOf(ann);
    await run(ann, ADD_BOB, { o: org });
    const MEMBERSHIPS = `query ($o: ID!) { workspace(id: $o) { memberships { joinedAt user { name } } } }`;
    const before = (await run(ann, MEMBERSHIPS, { o: org })).workspace.memberships;

    const { transferWorkspaceOwnership: w } = await run(ann, TRANSFER, { o: org, u: bob });
    expect(w.viewerIsOwner).toBe(false);
    expect(w.owner).toEqual({ name: "Bob" });
    expect(w.members.map((m: { name: string }) => m.name)).toEqual(["Ann", "Bob"]);
    // Join dates stay as they were.
    expect(w.memberships).toEqual(before);

    // Now Bob has the owner's rights and Ann doesn't.
    const RENAME = `mutation ($o: ID!) { renameWorkspace(id: $o, name: "Team") { name } }`;
    expect(await errorCode(run(ann, RENAME, { o: org }))).toBe("FORBIDDEN");
    expect((await run(bob, RENAME, { o: org })).renameWorkspace.name).toBe("Team");
    // Ann can leave now; the new owner can't.
    expect(
      await errorCode(
        run(
          bob,
          `mutation ($o: ID!, $u: ID!) { removeWorkspaceMember(workspaceId: $o, userId: $u) { id } }`,
          {
            o: org,
            u: bob,
          },
        ),
      ),
    ).toBe("FORBIDDEN");
    await run(
      ann,
      `mutation ($o: ID!, $u: ID!) { removeWorkspaceMember(workspaceId: $o, userId: $u) { id } }`,
      {
        o: org,
        u: ann,
      },
    );
  });

  it("keeps the old owner's join date on workspaces from before join dates", async () => {
    const org = await orgOf(ann);
    await run(ann, ADD_BOB, { o: org });
    await OrganizationModel.updateOne({ _id: org }, { $unset: { memberSince: 1 } });
    const { createdAt } = await OrganizationModel.findById(org)
      .lean<{ createdAt: Date }>()
      .orFail();

    const { transferWorkspaceOwnership: w } = await run(ann, TRANSFER, { o: org, u: bob });
    const joined = Object.fromEntries(
      w.memberships.map((m: { joinedAt: string; user: { name: string } }) => [
        m.user.name,
        m.joinedAt,
      ]),
    );
    expect(joined.Ann).toBe(createdAt.toISOString());
    expect(joined.Bob).not.toBe(createdAt.toISOString());
  });

  it("is for the owner only, to a current member other than themselves", async () => {
    const org = await orgOf(ann);
    expect(await errorCode(run(ann, TRANSFER, { o: org, u: bob }))).toBe("NOT_FOUND");
    expect(await errorCode(run(ann, TRANSFER, { o: org, u: ann }))).toBe("BAD_USER_INPUT");
    await run(ann, ADD_BOB, { o: org });
    expect(await errorCode(run(bob, TRANSFER, { o: org, u: bob }))).toBe("FORBIDDEN");
    expect(
      (await run(ann, `query ($o: ID!) { workspace(id: $o) { owner { name } } }`, { o: org }))
        .workspace.owner,
    ).toEqual({ name: "Ann" });
  });
});

describe("moving a project to another workspace", () => {
  const MOVE = `mutation ($p: ID!, $w: ID!) {
    moveProject(id: $p, workspaceId: $w) {
      project { name workspace { name } }
      from { projects { name } }
      to { projects { name } }
    }
  }`;
  const ADD = `mutation ($o: ID!, $e: String!) { addWorkspaceMember(workspaceId: $o, email: $e) { id } }`;
  const newWorkspace = async (userId: string, name: string) =>
    (await run(userId, `mutation ($n: String!) { createWorkspace(name: $n) { id } }`, { n: name }))
      .createWorkspace.id as string;
  /** Ann's first project, renamed "Website" so it stands apart from new workspaces' "General". */
  const website = async () => {
    const p = await projectOf(ann);
    await run(ann, `mutation ($p: ID!) { renameProject(id: $p, name: "Website") { id } }`, { p });
    return p;
  };
  const canOpen = async (userId: string, boardId: string) =>
    !!(await run(userId, `query ($b: ID!) { board(id: $b) { id } }`, { b: boardId })).board;

  it("moves the project and its boards, keeping assignees as board guests", async () => {
    const cid = (await UserModel.create({ email: "cid@example.com", name: "Cid" }))._id.toString();
    const personal = await orgOf(ann);
    const project = await website();
    await run(ann, ADD, { o: personal, e: "bob@example.com" });
    await run(ann, ADD, { o: personal, e: "cid@example.com" });
    const board = await newBoard(ann, project);
    await addCards(ann, board.lists[0].id, ["Fix login"]);
    await run(
      ann,
      `mutation ($id: ID!, $a: [ID!]) { updateCard(id: $id, assigneeIds: $a) { id } }`,
      {
        id: await cardId(board.id, "Fix login"),
        a: [bob, ann],
      },
    );
    const team = await newWorkspace(ann, "Team");

    const { moveProject } = await run(ann, MOVE, { p: project, w: team });
    expect(moveProject).toEqual({
      project: { name: "Website", workspace: { name: "Team" } },
      from: { projects: [] },
      to: { projects: [{ name: "General" }, { name: "Website" }] },
    });

    // Ann is in Team; Bob was assigned, so he's now a guest on the board and keeps his card.
    expect(await canOpen(ann, board.id)).toBe(true);
    expect(await canOpen(bob, board.id)).toBe(true);
    const { board: b } = await run(bob, BOARD, { id: board.id });
    expect(b.lists[0].cards[0].assignees.map((a: { id: string }) => a.id).sort()).toEqual(
      [ann, bob].sort(),
    );
    // ...but not a member of the project's new workspace.
    expect(
      (await run(bob, `query ($p: ID!) { project(id: $p) { id } }`, { p: project })).project,
    ).toBeNull();
    // Cid wasn't assigned to anything, so he loses access.
    expect(await canOpen(cid, board.id)).toBe(false);
  });

  it("is only for the owner, into a workspace they belong to", async () => {
    const personal = await orgOf(ann);
    const project = await website();
    const team = await newWorkspace(ann, "Team");
    await run(ann, ADD, { o: personal, e: "bob@example.com" });
    await run(ann, ADD, { o: team, e: "bob@example.com" });
    const bobs = await newWorkspace(bob, "Bob's");

    expect(await errorCode(run(bob, MOVE, { p: project, w: team }))).toBe("FORBIDDEN");
    expect(await errorCode(run(ann, MOVE, { p: project, w: bobs }))).toBe("NOT_FOUND");
    expect(await errorCode(run(ann, MOVE, { p: project, w: personal }))).toBe("BAD_USER_INPUT");
    expect(
      (await run(ann, `query ($p: ID!) { project(id: $p) { workspace { name } } }`, { p: project }))
        .project.workspace.name,
    ).toBe("Personal");
  });
});

describe("weekly refresh", () => {
  const TZ = "America/Toronto";
  const MONDAY = 1;
  // Midday Wednesday Dec 16, 2026 in Toronto; the week started Monday Dec 14.
  const WEDNESDAY = "2026-12-16T17:00:00Z";
  // 1 AM Monday Dec 21 in Toronto: the next week has started.
  const NEXT_MONDAY = "2026-12-21T06:00:00Z";

  const WEEKLY = /* GraphQL */ `
    mutation ($b: ID!, $on: Boolean!, $d: Int, $tz: String) {
      setWeeklyRefresh(boardId: $b, enabled: $on, weekday: $d, timeZone: $tz) {
        weekOf
        weekly {
          weekday
          timeZone
          nextRefreshAt
        }
        lists {
          title
          done
        }
      }
    }
  `;
  const WEEK = /* GraphQL */ `
    query ($id: ID!) {
      board(id: $id) {
        id
        title
        background
        weekOf
        isPastWeek
        autoArchiveAt
        archivedAt
        weekly {
          nextRefreshAt
        }
        currentWeek {
          id
        }
        seriesWeeks {
          id
        }
        guests {
          id
        }
        tags {
          id
        }
        archivedCards {
          title
        }
        lists {
          id
          title
          done
          cards {
            id
            title
            position
            tags {
              id
            }
          }
        }
      }
    }
  `;
  const PROJECT_WEEKS = /* GraphQL */ `
    query ($p: ID!) {
      project(id: $p) {
        boards {
          id
          weekOf
        }
        pastWeekBoards {
          id
        }
        archivedBoards {
          id
          archivedAt
        }
        boardCount
      }
    }
  `;
  const NEXT_WEEK = `mutation ($b: ID!) { startNextWeek(boardId: $b) { id weekOf weekly { nextRefreshAt } } }`;

  const setTime = (iso: string) => vi.setSystemTime(new Date(iso));
  const week = async (id: string, userId = ann) => (await run(userId, WEEK, { id })).board;
  const listId = (board: { lists: { id: string; title: string }[] }, title: string) =>
    board.lists.find((l) => l.title === title)!.id;
  const titles = (board: { lists: { title: string; cards: { title: string }[] }[] }) =>
    Object.fromEntries(board.lists.map((l) => [l.title, l.cards.map((c) => c.title)]));

  /** A weekly board (refreshing Mondays in Toronto) in Ann's project. */
  async function weeklyBoard() {
    const project = await projectOf();
    const board = await newBoard(ann, project);
    await run(ann, WEEKLY, { b: board.id, on: true, d: MONDAY, tz: TZ });
    return { project, board };
  }

  beforeEach(() => {
    // Only Date: MongoDB's driver still needs real timers.
    vi.useFakeTimers({ toFake: ["Date"] });
    setTime(WEDNESDAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("dates the board, schedules the next week and keeps the Done list marked", async () => {
    const board = await newBoard();
    const on = (await run(ann, WEEKLY, { b: board.id, on: true, d: MONDAY, tz: TZ }))
      .setWeeklyRefresh;
    expect(on.weekOf).toBe("2026-12-14");
    expect(on.weekly).toEqual({
      weekday: MONDAY,
      timeZone: TZ,
      nextRefreshAt: "2026-12-21T05:00:00.000Z",
    });
    expect(on.lists).toEqual([
      { title: "To do", done: false },
      { title: "Doing", done: false },
      { title: "Done", done: true },
    ]);
    expect(
      await errorCode(run(ann, WEEKLY, { b: board.id, on: true, d: MONDAY, tz: "Mars/Base" })),
    ).toBe("BAD_USER_INPUT");
    expect(await errorCode(run(ann, WEEKLY, { b: board.id, on: true, d: 9, tz: TZ }))).toBe(
      "BAD_USER_INPUT",
    );
  });

  it("marks a list Done when turned on if none is: one named done, else the last", async () => {
    const board = await newBoard();
    const done = listId(board, "Done");
    const SET_DONE = `mutation ($id: ID!, $done: Boolean!) { setListDone(id: $id, done: $done) { id } }`;
    await run(ann, SET_DONE, { id: done, done: false });
    await run(ann, `mutation ($id: ID!) { renameList(id: $id, title: "Shipped") { id } }`, {
      id: done,
    });
    await run(ann, WEEKLY, { b: board.id, on: true, d: MONDAY, tz: TZ });
    expect((await week(board.id)).lists.map((l: { done: boolean }) => l.done)).toEqual([
      false,
      false,
      true,
    ]);
  });

  it("moves unfinished cards to a new board on the start day and leaves Done cards", async () => {
    const { project, board } = await weeklyBoard();
    const before = await week(board.id);
    const tag = before.tags[0].id;
    await addCards(ann, listId(board, "To do"), ["Write", "Dropped"]);
    await addCards(ann, listId(board, "Doing"), ["Review"]);
    await addCards(ann, listId(board, "Done"), ["Shipped"]);
    const write = await cardId(board.id, "Write");
    await run(ann, `mutation ($id: ID!, $t: [ID!]) { updateCard(id: $id, tagIds: $t) { id } }`, {
      id: write,
      t: [tag],
    });
    await run(ann, `mutation ($c: ID!) { addComment(cardId: $c, text: "Halfway") { id } }`, {
      c: write,
    });
    await run(ann, `mutation ($id: ID!) { archiveCard(id: $id) { id } }`, {
      id: await cardId(board.id, "Dropped"),
    });
    await run(
      ann,
      `mutation ($b: ID!) { setBoardFavorite(boardId: $b, favorite: true) { me { id } } }`,
      {
        b: board.id,
      },
    );
    await run(
      ann,
      `mutation ($b: ID!) { addBoardMember(boardId: $b, email: "bob@example.com") { id } }`,
      {
        b: board.id,
      },
    );
    const writePosition = (await week(board.id)).lists[0].cards[0].position;

    // Not yet: Sunday night in Toronto.
    setTime("2026-12-21T04:59:00Z");
    expect((await week(board.id)).isPastWeek).toBe(false);

    setTime(NEXT_MONDAY);
    const old = await week(board.id);
    expect(old.isPastWeek).toBe(true);
    expect(old.weekly).toBeNull();
    expect(old.autoArchiveAt).toBe("2027-01-20T05:00:00.000Z");
    expect(titles(old)).toEqual({ "To do": [], Doing: [], Done: ["Shipped"] });
    expect(old.archivedCards.map((c: { title: string }) => c.title)).toEqual(["Dropped"]);

    const next = await week(old.currentWeek.id);
    expect(next.id).not.toBe(board.id);
    expect(next).toMatchObject({
      title: before.title,
      background: before.background,
      weekOf: "2026-12-21",
      isPastWeek: false,
      weekly: { nextRefreshAt: "2026-12-28T05:00:00.000Z" },
      tags: before.tags,
      guests: [{ id: bob }],
    });
    expect(next.lists.map((l: { title: string; done: boolean }) => [l.title, l.done])).toEqual([
      ["To do", false],
      ["Doing", false],
      ["Done", true],
    ]);
    expect(titles(next)).toEqual({ "To do": ["Write"], Doing: ["Review"], Done: [] });
    expect(next.lists[0].cards[0]).toMatchObject({
      id: write,
      position: writePosition,
      tags: [{ id: tag }],
    });
    expect(next.seriesWeeks.map((w: { id: string }) => w.id)).toEqual([next.id, board.id]);

    // The card brings its comments and history, plus a note that it was carried over.
    const feed = (
      await run(
        ann,
        `query ($id: ID!) { card(id: $id) { boardId comments { text } activity { kind actor { id } from to } } }`,
        { id: write },
      )
    ).card;
    expect(feed.boardId).toBe(next.id);
    expect(feed.comments).toEqual([{ text: "Halfway" }]);
    expect(feed.activity.at(-1)).toEqual({
      kind: "CARRIED_OVER",
      actor: null,
      from: "2026-12-14",
      to: "2026-12-21",
    });

    // Stars follow the current week; the project lists it, with the old one under past weeks.
    const me = await run(ann, `{ me { favoriteBoards { id } } }`);
    expect(me.me.favoriteBoards).toEqual([{ id: next.id }]);
    const { project: p } = await run(ann, PROJECT_WEEKS, { p: project });
    expect(p.boards).toEqual([{ id: next.id, weekOf: "2026-12-21" }]);
    expect(p.pastWeekBoards).toEqual([{ id: board.id }]);
    expect(p.boardCount).toBe(2);

    // The weekly refresh isn't anyone's work on the dashboard.
    const dash = await run(
      ann,
      `query ($p: ID!) { project(id: $p) { topContributors { count user { id } } recentActivity { activity { kind } } } }`,
      { p: project },
    );
    expect(dash.project.topContributors).toEqual([
      { count: expect.any(Number), user: { id: ann } },
    ]);
    expect(
      dash.project.recentActivity.flatMap((i: { activity: { kind: string }[] | null }) =>
        (i.activity ?? []).map((a) => a.kind),
      ),
    ).not.toContain("CARRIED_OVER");

    // The past week is still editable.
    await addCards(ann, listId(old, "Done"), ["Late note"]);
    expect(titles(await week(board.id)).Done).toEqual(["Shipped", "Late note"]);
  });

  it("goes by the Done mark, not the name, and carries everything when there's none", async () => {
    const { board } = await weeklyBoard();
    const done = listId(board, "Done");
    await addCards(ann, listId(board, "To do"), ["Open"]);
    await addCards(ann, done, ["Finished"]);
    await run(ann, `mutation ($id: ID!) { renameList(id: $id, title: "Shipped ✓") { id } }`, {
      id: done,
    });
    setTime(NEXT_MONDAY);
    const second = (await week(board.id)).currentWeek.id;
    expect(titles(await week(second))).toEqual({ "To do": ["Open"], Doing: [], "Shipped ✓": [] });

    // Unmarked: next week takes every card.
    await addCards(ann, listId(await week(second), "Shipped ✓"), ["Also finished"]);
    await run(ann, `mutation ($id: ID!) { setListDone(id: $id, done: false) { id } }`, {
      id: listId(await week(second), "Shipped ✓"),
    });
    setTime("2026-12-28T06:00:00Z");
    const third = (await week(second)).currentWeek.id;
    expect(titles(await week(third))).toEqual({
      "To do": ["Open"],
      Doing: [],
      "Shipped ✓": ["Also finished"],
    });
  });

  it("starts the next week early, and that counts as its refresh", async () => {
    const { project, board } = await weeklyBoard();
    await addCards(ann, listId(board, "Doing"), ["Carry me"]);
    const next = (await run(ann, NEXT_WEEK, { b: board.id })).startNextWeek;
    expect(next.weekOf).toBe("2026-12-21");
    expect(next.weekly.nextRefreshAt).toBe("2026-12-28T05:00:00.000Z");
    expect(titles(await week(next.id)).Doing).toEqual(["Carry me"]);
    expect((await week(board.id)).autoArchiveAt).toBe("2027-01-15T17:00:00.000Z");

    // Monday comes and goes without another board.
    setTime(NEXT_MONDAY);
    const { project: p } = await run(ann, PROJECT_WEEKS, { p: project });
    expect(p.boards.map((b: { id: string }) => b.id)).toEqual([next.id]);
    expect(p.boardCount).toBe(2);

    expect(await errorCode(run(ann, NEXT_WEEK, { b: (await newBoard()).id }))).toBe(
      "BAD_USER_INPUT",
    );
  });

  it("keeps Show Viewers on for the next week", async () => {
    const { board } = await weeklyBoard();
    await run(ann, `mutation ($b: ID!) { updateBoard(id: $b, showViewers: true) { id } }`, {
      b: board.id,
    });
    const next = (await run(ann, NEXT_WEEK, { b: board.id })).startNextWeek;
    const SHOW = `query ($id: ID!) { board(id: $id) { showViewers } }`;
    expect((await run(ann, SHOW, { id: next.id })).board.showViewers).toBe(true);
  });

  it("catches up missed weeks with one board, even with two requests at once", async () => {
    const { project, board } = await weeklyBoard();
    setTime("2027-01-08T15:00:00Z");
    await Promise.all([
      run(ann, PROJECT_WEEKS, { p: project }),
      run(ann, PROJECT_WEEKS, { p: project }),
      run(ann, WEEK, { id: board.id }),
    ]);
    expect(await BoardModel.countDocuments()).toBe(2);
    const { project: p } = await run(ann, PROJECT_WEEKS, { p: project });
    // The week we're in, not one per missed week.
    expect(p.boards).toEqual([{ id: expect.any(String), weekOf: "2027-01-04" }]);
    expect((await week(p.boards[0].id)).weekly.nextRefreshAt).toBe("2027-01-11T05:00:00.000Z");
  });

  it("archives a past week 30 days after it ended, and a restored one stays", async () => {
    const { project, board } = await weeklyBoard();
    setTime(NEXT_MONDAY);
    await run(ann, PROJECT_WEEKS, { p: project });

    setTime("2027-01-20T05:01:00Z");
    const { project: p } = await run(ann, PROJECT_WEEKS, { p: project });
    // Weeks kept refreshing meanwhile; the first one is the one whose 30 days are up.
    expect(p.pastWeekBoards.map((b: { id: string }) => b.id)).not.toContain(board.id);
    expect(p.archivedBoards).toEqual([{ id: board.id, archivedAt: "2027-01-20T05:00:00.000Z" }]);
    // Hidden from Home, still openable from its link.
    const home = await run(ann, `{ recentBoards { id } me { favoriteBoards { id } } }`);
    expect(home.recentBoards.map((b: { id: string }) => b.id)).not.toContain(board.id);
    expect((await week(board.id)).archivedAt).toBe("2027-01-20T05:00:00.000Z");

    await run(ann, `mutation ($b: ID!) { restoreBoard(boardId: $b) { id } }`, { b: board.id });
    setTime("2027-04-01T12:00:00Z");
    const later = (await run(ann, PROJECT_WEEKS, { p: project })).project;
    expect(later.pastWeekBoards.map((b: { id: string }) => b.id)).toContain(board.id);
    expect(later.archivedBoards.map((b: { id: string }) => b.id)).not.toContain(board.id);
  });

  it("finishes a refresh that was cut off, with the board it had started", async () => {
    const { project, board } = await weeklyBoard();
    await addCards(ann, listId(board, "To do"), ["Pending"]);
    setTime(NEXT_MONDAY);
    // Another request claimed it a minute ago and stopped after picking the new board's id.
    const nextId = new mongoose.Types.ObjectId();
    await BoardModel.updateOne(
      { _id: board.id },
      {
        $set: {
          "weekly.refreshingAt": new Date("2026-12-21T05:59:00Z"),
          "weekly.nextBoardId": nextId,
        },
      },
    );
    expect((await run(ann, PROJECT_WEEKS, { p: project })).project.boardCount).toBe(1);

    // Two minutes on, the claim is stale and the refresh runs again.
    setTime("2026-12-21T06:02:00Z");
    const { project: p } = await run(ann, PROJECT_WEEKS, { p: project });
    expect(p.boards).toEqual([{ id: nextId.toString(), weekOf: "2026-12-21" }]);
    expect(titles(await week(nextId.toString()))["To do"]).toEqual(["Pending"]);
  });

  it("stops when turned off, and only this week's board can turn it on", async () => {
    const { project, board } = await weeklyBoard();
    const off = (await run(ann, WEEKLY, { b: board.id, on: false })).setWeeklyRefresh;
    expect(off).toMatchObject({ weekly: null, weekOf: null });
    setTime(NEXT_MONDAY);
    expect((await run(ann, PROJECT_WEEKS, { p: project })).project.boardCount).toBe(1);

    await run(ann, WEEKLY, { b: board.id, on: true, d: MONDAY, tz: TZ });
    setTime("2026-12-28T06:00:00Z");
    await week(board.id);
    expect(await errorCode(run(ann, WEEKLY, { b: board.id, on: true, d: 2, tz: TZ }))).toBe(
      "BAD_USER_INPUT",
    );
    // Someone outside the board can't change it.
    expect(await errorCode(run(bob, WEEKLY, { b: board.id, on: false }))).toBe("NOT_FOUND");
  });
});

describe("moving cards to another board", () => {
  const MOVE = /* GraphQL */ `
    mutation ($ids: [ID!]!, $to: ID!) {
      moveCardsToBoard(cardIds: $ids, toListId: $to) {
        moved
        fromBoard {
          id
        }
        toBoard {
          tags {
            id
            name
          }
        }
        toList {
          cards {
            title
          }
        }
      }
    }
  `;
  const CARD = /* GraphQL */ `
    query ($id: ID!) {
      card(id: $id) {
        boardId
        tags {
          id
          name
        }
        assignees {
          id
        }
        comments {
          text
        }
        activity {
          kind
          from
          to
        }
      }
    }
  `;
  const listOf = (board: { lists: { id: string; title: string }[] }, title: string) =>
    board.lists.find((l) => l.title === title)!.id;

  async function twoBoards() {
    const project = await projectOf();
    const from = await newBoard(ann, project);
    const to = await newBoard(ann, project);
    await run(ann, `mutation ($id: ID!) { updateBoard(id: $id, title: "Website") { id } }`, {
      id: to.id,
    });
    return { from, to };
  }

  it("moves cards with their history, matching tags by name and adding missing ones", async () => {
    const { from, to } = await twoBoards();
    await addCards(ann, listOf(from, "To do"), ["One", "Three"]);
    await addCards(ann, listOf(from, "Doing"), ["Two"]);
    await addCards(ann, listOf(to, "Doing"), ["Existing"]);
    const one = await cardId(from.id, "One");
    const tags = (
      await run(
        ann,
        `mutation ($b: ID!) { createTag(boardId: $b, name: "Urgent", color: "#c62828") { tags { id name } } }`,
        { b: from.id },
      )
    ).createTag.tags as { id: string; name: string }[];
    const tagId = (name: string) => tags.find((t) => t.name === name)!.id;
    // Bob is a guest on this board only.
    await run(
      ann,
      `mutation ($b: ID!) { addBoardMember(boardId: $b, email: "bob@example.com") { id } }`,
      { b: from.id },
    );
    await run(
      ann,
      `mutation ($id: ID!, $t: [ID!], $a: [ID!]) { updateCard(id: $id, tagIds: $t, assigneeIds: $a) { id } }`,
      { id: one, t: [tagId("Bug"), tagId("Urgent")], a: [ann, bob] },
    );
    await run(ann, `mutation ($c: ID!) { addComment(cardId: $c, text: "Context") { id } }`, {
      c: one,
    });

    const ids = [await cardId(from.id, "Two"), one, await cardId(from.id, "Three")];
    const moved = (await run(ann, MOVE, { ids, to: listOf(to, "Doing") })).moveCardsToBoard;
    expect(moved.moved).toBe(3);
    // At the bottom, in the order they had on their board: by list, then within the list.
    expect(moved.toList.cards.map((c: { title: string }) => c.title)).toEqual([
      "Existing",
      "One",
      "Three",
      "Two",
    ]);
    expect(await cardTitles(from.id)).toEqual({ "To do": [], Doing: [], Done: [] });

    const toTags = moved.toBoard.tags as { id: string; name: string }[];
    expect(toTags.filter((t) => t.name === "Urgent")).toHaveLength(1);
    const card = (await run(ann, CARD, { id: one })).card;
    expect(card.boardId).toBe(to.id);
    expect(card.tags.map((t: { id: string }) => t.id)).toEqual(
      ["Bug", "Urgent"].map((n) => toTags.find((t) => t.name === n)!.id),
    );
    expect(card.assignees).toEqual([{ id: ann }]);
    expect(card.comments).toEqual([{ text: "Context" }]);
    expect(card.activity.at(-1)).toEqual({
      kind: "MOVED",
      from: "Launch › To do",
      to: "Website › Doing",
    });
  });

  it("adds a new list with the old one's color and Done mark", async () => {
    const { from, to } = await twoBoards();
    await addCards(ann, listOf(from, "Done"), ["Shipped", "Closed"]);
    const ids = [await cardId(from.id, "Shipped"), await cardId(from.id, "Closed")];
    const NEW = /* GraphQL */ `
      mutation ($ids: [ID!]!, $b: ID, $t: String) {
        moveCardsToBoard(cardIds: $ids, toBoardId: $b, newListTitle: $t) {
          toBoard {
            lists {
              title
              color
              done
              cards {
                title
              }
            }
          }
        }
      }
    `;
    expect(await errorCode(run(ann, NEW, { ids, b: to.id, t: "  " }))).toBe("BAD_USER_INPUT");
    expect(await errorCode(run(ann, NEW, { ids, b: to.id }))).toBe("BAD_USER_INPUT");
    const lists = (await run(ann, NEW, { ids, b: to.id, t: "Finished" })).moveCardsToBoard.toBoard
      .lists;
    const fromLists = (
      await run(ann, `query ($id: ID!) { board(id: $id) { lists { title color } } }`, {
        id: from.id,
      })
    ).board.lists as { title: string; color: string }[];
    const done = fromLists.find((l) => l.title === "Done")!;
    expect(lists.at(-1)).toEqual({
      title: "Finished",
      color: done.color,
      done: true,
      cards: [{ title: "Shipped" }, { title: "Closed" }],
    });
    expect(lists).toHaveLength(4);
  });

  it("refuses the same board, mixed boards and boards the mover can't open", async () => {
    const { from, to } = await twoBoards();
    await addCards(ann, listOf(from, "To do"), ["Mine"]);
    await addCards(ann, listOf(to, "To do"), ["Other"]);
    const mine = await cardId(from.id, "Mine");
    const other = await cardId(to.id, "Other");
    const code = (userId: string, ids: string[], list: string) =>
      errorCode(run(userId, MOVE, { ids, to: list }));
    expect(await code(ann, [mine], listOf(from, "Done"))).toBe("BAD_USER_INPUT");
    expect(await code(ann, [mine, other], listOf(to, "Done"))).toBe("BAD_USER_INPUT");
    expect(await code(ann, [], listOf(to, "Done"))).toBe("BAD_USER_INPUT");
    // Bob can open neither board.
    expect(await code(bob, [mine], listOf(to, "Done"))).toBe("NOT_FOUND");
    // Nor can Ann send cards to Bob's board.
    const bobs = await newBoard(bob);
    expect(await code(ann, [mine], listOf(bobs, "To do"))).toBe("NOT_FOUND");
    // Archived cards stay put.
    await run(ann, `mutation ($id: ID!) { archiveCard(id: $id) { id } }`, { id: mine });
    expect(await code(ann, [mine], listOf(to, "Done"))).toBe("NOT_FOUND");
  });

  it("offers every board the viewer can open except past weeks", async () => {
    const { from, to } = await twoBoards();
    const bobs = await newBoard(bob);
    const targets = (await run(ann, `{ moveTargets { id } }`)).moveTargets.map(
      (b: { id: string }) => b.id,
    );
    expect(targets).toEqual(expect.arrayContaining([from.id, to.id]));
    expect(targets).not.toContain(bobs.id);
  });
});

describe("templates", () => {
  const SETUP = `query ($id: ID!) {
    board(id: $id) {
      background
      lists { title color done cards { id } }
      tags { name color }
    }
  }`;
  const CREATE = `mutation (
    $p: ID!, $t: String!, $bg: String, $built: String, $saved: ID, $copy: ID
  ) {
    createBoard(
      projectId: $p, title: $t, background: $bg,
      builtInTemplate: $built, savedTemplateId: $saved, copyFromBoardId: $copy
    ) { id }
  }`;
  const SAVE = `mutation ($b: ID!, $n: String!) {
    saveBoardTemplate(boardId: $b, name: $n) {
      id name background lists { title color done } tags { name color }
      createdBy { id } viewerCanManage
    }
  }`;
  const TEMPLATES = `query ($o: ID!) { workspace(id: $o) { boardTemplates { id name viewerCanManage } } }`;
  const RENAME = `mutation ($id: ID!, $n: String!) { renameBoardTemplate(id: $id, name: $n) { name } }`;
  const DELETE = `mutation ($id: ID!) { deleteBoardTemplate(id: $id) { boardTemplates { id } } }`;
  const ADD_MEMBER = `mutation ($o: ID!, $e: String!) {
    addWorkspaceMember(workspaceId: $o, email: $e) { id }
  }`;

  async function create(vars: Record<string, unknown>, userId = ann) {
    const p = vars.p ?? (await projectOf(userId));
    return (await run(userId, CREATE, { t: "New", ...vars, p })).createBoard.id as string;
  }
  const setupOf = async (id: string, userId = ann) => (await run(userId, SETUP, { id })).board;

  it("starts a board from a built-in template, Software by default", async () => {
    const software = await setupOf(await create({}));
    expect(software.background).toBe("#c62828");
    expect(software.lists.map((l: { title: string }) => l.title)).toEqual([
      "To do",
      "Doing",
      "Done",
    ]);
    expect(software.tags).toEqual(DEFAULT_TAGS);

    const bugs = await setupOf(await create({ built: "bug-tracker" }));
    expect(bugs).toEqual({
      background: "#37474f",
      lists: [
        { title: "Reported", color: "#B3E5FC", done: false, cards: [] },
        { title: "Confirmed", color: "#C8E6C9", done: false, cards: [] },
        { title: "Fixing", color: "#FFECB3", done: false, cards: [] },
        { title: "Testing", color: "#F8BBD0", done: false, cards: [] },
        { title: "Fixed", color: "#D1C4E9", done: true, cards: [] },
      ],
      tags: [
        { name: "Critical", color: "#c62828" },
        { name: "Major", color: "#ff9800" },
        { name: "Minor", color: "#ffeb3b" },
        { name: "Regression", color: "#9c27b0" },
        { name: "Needs Info", color: "#9e9e9e" },
      ],
    });
    // A chosen background wins over the template's; Basic has no tags, and keeps none.
    const basic = await setupOf(await create({ built: "basic", bg: "#ffcdd2" }));
    expect(basic.background).toBe("#ffcdd2");
    expect(basic.tags).toEqual([]);
  });

  it("refuses unknown templates and more than one source", async () => {
    expect(await errorCode(create({ built: "nope" }))).toBe("BAD_USER_INPUT");
    const board = await newBoard();
    expect(await errorCode(create({ built: "basic", copy: board.id }))).toBe("BAD_USER_INPUT");
    expect(await errorCode(create({ saved: "64b000000000000000000000" }))).toBe("NOT_FOUND");
  });

  it("copies another board's open lists and tags, not its cards", async () => {
    const source = await newBoard();
    await addCards(ann, source.lists[0].id, ["Keep me here"]);
    await run(ann, `mutation ($l: ID!) { updateListColor(id: $l, color: "#123456") { id } }`, {
      l: source.lists[1].id,
    });
    await run(ann, `mutation ($b: ID!) { createList(boardId: $b, title: "Gone") { id } }`, {
      b: source.id,
    });
    const gone = (await run(ann, BOARD, { id: source.id })).board.lists[3].id;
    await run(ann, `mutation ($l: ID!) { archiveList(id: $l) { id } }`, { l: gone });
    await run(
      ann,
      `mutation ($b: ID!) { createTag(boardId: $b, name: "Extra", color: "#000000") { id } }`,
      {
        b: source.id,
      },
    );

    const copy = await setupOf(await create({ copy: source.id }));
    expect(copy.lists).toEqual([
      { title: "To do", color: "#B3E5FC", done: false, cards: [] },
      { title: "Doing", color: "#123456", done: false, cards: [] },
      { title: "Done", color: "#FFECB3", done: true, cards: [] },
    ]);
    expect(copy.tags).toEqual([...DEFAULT_TAGS, { name: "Extra", color: "#000000" }]);

    // Only boards the caller can open.
    expect(await errorCode(create({ copy: source.id }, bob))).toBe("NOT_FOUND");
  });

  it("saves a board as a template for its workspace, as it was then", async () => {
    const orgId = await orgOf();
    const source = await newBoard();
    const { saveBoardTemplate: saved } = await run(ann, SAVE, { b: source.id, n: " Launch Plan " });
    expect(saved).toMatchObject({
      name: "Launch Plan",
      background: "#c62828",
      lists: [
        { title: "To do", done: false },
        { title: "Doing", done: false },
        { title: "Done", done: true },
      ],
      tags: DEFAULT_TAGS,
      createdBy: { id: ann },
      viewerCanManage: true,
    });
    // Later changes to the board don't reach the template.
    await run(ann, `mutation ($l: ID!) { renameList(id: $l, title: "Later") { id } }`, {
      l: source.lists[0].id,
    });

    const made = await setupOf(await create({ saved: saved.id }));
    expect(made.lists.map((l: { title: string }) => l.title)).toEqual(["To do", "Doing", "Done"]);
    expect(made.tags).toEqual(DEFAULT_TAGS);

    expect((await run(ann, TEMPLATES, { o: orgId })).workspace.boardTemplates).toEqual([
      { id: saved.id, name: "Launch Plan", viewerCanManage: true },
    ]);
    const p = await projectOf();
    const projectTemplates = `query ($p: ID!) { project(id: $p) { boardTemplates { id } } }`;
    expect((await run(ann, projectTemplates, { p })).project.boardTemplates).toEqual([
      { id: saved.id },
    ]);

    // Other workspaces can't see or use it.
    expect((await run(bob, TEMPLATES, { o: orgId })).workspace).toBeNull();
    expect(await errorCode(create({ saved: saved.id }, bob))).toBe("NOT_FOUND");
    expect(await errorCode(run(bob, RENAME, { id: saved.id, n: "Mine" }))).toBe("NOT_FOUND");
  });

  it("lets members save templates, but not guests", async () => {
    const orgId = await orgOf();
    const board = await newBoard();
    const IN_WORKSPACE = `query ($b: ID!) { board(id: $b) { viewerInWorkspace } }`;
    expect((await run(ann, IN_WORKSPACE, { b: board.id })).board.viewerInWorkspace).toBe(true);

    await run(
      ann,
      `mutation ($b: ID!) { addBoardMember(boardId: $b, email: "bob@example.com") { id } }`,
      {
        b: board.id,
      },
    );
    expect((await run(bob, IN_WORKSPACE, { b: board.id })).board.viewerInWorkspace).toBe(false);
    expect(await errorCode(run(bob, SAVE, { b: board.id, n: "Guest's" }))).toBe("FORBIDDEN");

    await run(ann, ADD_MEMBER, { o: orgId, e: "bob@example.com" });
    expect((await run(bob, IN_WORKSPACE, { b: board.id })).board.viewerInWorkspace).toBe(true);
    const bobs = (await run(bob, SAVE, { b: board.id, n: "Bob's" })).saveBoardTemplate;
    const anns = (await run(ann, SAVE, { b: board.id, n: "Ann's" })).saveBoardTemplate;

    // Whoever saved it or the workspace owner can rename and delete it; other members can't.
    expect((await run(bob, TEMPLATES, { o: orgId })).workspace.boardTemplates).toEqual([
      { id: anns.id, name: "Ann's", viewerCanManage: false },
      { id: bobs.id, name: "Bob's", viewerCanManage: true },
    ]);
    expect(await errorCode(run(bob, RENAME, { id: anns.id, n: "Taken" }))).toBe("FORBIDDEN");
    expect(await errorCode(run(bob, DELETE, { id: anns.id }))).toBe("FORBIDDEN");
    expect((await run(bob, RENAME, { id: bobs.id, n: "Bob's Plan" })).renameBoardTemplate).toEqual({
      name: "Bob's Plan",
    });
    expect(await errorCode(run(bob, RENAME, { id: bobs.id, n: "  " }))).toBe("BAD_USER_INPUT");
    expect((await run(ann, DELETE, { id: bobs.id })).deleteBoardTemplate.boardTemplates).toEqual([
      { id: anns.id },
    ]);
  });

  it("caps saved templates per workspace and deletes them with the workspace", async () => {
    const orgId = await orgOf();
    const board = await newBoard();
    await BoardTemplateModel.insertMany(
      Array.from({ length: 50 }, (_, i) => ({
        orgId,
        name: `T${i}`,
        createdById: ann,
        background: "#c62828",
      })),
    );
    expect(await errorCode(run(ann, SAVE, { b: board.id, n: "One more" }))).toBe("BAD_USER_INPUT");

    await run(ann, `mutation ($id: ID!) { deleteWorkspace(id: $id) }`, { id: orgId });
    expect(await BoardTemplateModel.countDocuments({ orgId })).toBe(0);
  });

  it("creates a workspace from a template, blank by default", async () => {
    const WORKSPACE = `mutation ($n: String!, $t: String) {
      createWorkspace(name: $n, template: $t) {
        projects { name boards { title background lists { title } tags { name } } }
      }
    }`;
    const blank = (await run(ann, WORKSPACE, { n: "Empty" })).createWorkspace;
    expect(blank.projects).toEqual([{ name: "General", boards: [] }]);

    const team = (await run(ann, WORKSPACE, { n: "Team", t: "software-team" })).createWorkspace;
    expect(
      team.projects.map((p: { name: string; boards: { title: string }[] }) => ({
        name: p.name,
        boards: p.boards.map((b) => b.title).sort(),
      })),
    ).toEqual([
      { name: "Product", boards: ["Roadmap", "Sprint"] },
      { name: "Support", boards: ["Bugs"] },
    ]);
    const bugs = team.projects[1].boards[0];
    expect(bugs.background).toBe("#37474f");
    expect(bugs.lists.map((l: { title: string }) => l.title)).toEqual([
      "Reported",
      "Confirmed",
      "Fixing",
      "Testing",
      "Fixed",
    ]);

    expect(await errorCode(run(ann, WORKSPACE, { n: "Odd", t: "nope" }))).toBe("BAD_USER_INPUT");
  });
});
