import type { TokenRequest } from "@ably/pubsub-server";
import { graphql, type ExecutionResult } from "graphql";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { CLIENT_ID_HEADER } from "../src/lib/realtime";
import { connectDb } from "../src/server/db/connect";
import { UserModel } from "../src/server/db/models";
import { ensureWorkspace } from "../src/server/db/workspace";
import { createContext } from "../src/server/graphql/context";
import { schema } from "../src/server/graphql/schema";
import { createGraphQLServer } from "../src/server/graphql/yoga";
import { canUserOpenBoard } from "../src/server/realtime/access";
import { createBoardToken } from "../src/server/realtime/ably";
import { boardChannel, realtimeMode } from "../src/server/realtime/config";
import { subscribeLocal, type LocalEvent } from "../src/server/realtime/local-bus";

let mongo: MongoMemoryServer;
let ann: string;
let bob: string;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongo.getUri("maple-flow-live-test");
  await connectDb(process.env.MONGODB_URI);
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

afterEach(() => {
  vi.unstubAllEnvs();
});

/** Run an operation as `userId`; returns its data and the boards it marked as changed. */
async function run(userId: string, source: string, variableValues: Record<string, unknown> = {}) {
  const contextValue = createContext(userId);
  const result = (await graphql({
    schema,
    source,
    variableValues,
    contextValue,
  })) as ExecutionResult<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  if (result.errors?.length) throw result.errors[0];
  return { data: result.data!, changed: [...contextValue.changedBoards].sort() };
}

async function projectOf(userId: string): Promise<string> {
  await ensureWorkspace(userId);
  return (await run(userId, `{ workspaces { projects { id } } }`)).data.workspaces[0].projects[0]
    .id;
}

async function newBoard(userId = ann) {
  const { data } = await run(
    userId,
    `mutation ($p: ID!) { createBoard(projectId: $p, title: "Launch") { id lists { id title } } }`,
    { p: await projectOf(userId) },
  );
  return data.createBoard as { id: string; lists: { id: string; title: string }[] };
}

async function newCard(listId: string, title = "Card") {
  const { data } = await run(
    ann,
    `mutation ($l: ID!, $t: String!) { createCard(listId: $l, title: $t) { cards { id } } }`,
    { l: listId, t: title },
  );
  return data.createCard.cards.at(-1).id as string;
}

describe("which boards a mutation changes", () => {
  it("marks the board of every card, list, tag, comment and board change", async () => {
    const board = await newBoard();
    const [todo, doing] = board.lists;
    const card = await newCard(todo.id);
    const only = [board.id];

    const cases: [string, Record<string, unknown>][] = [
      [`mutation ($c: ID!) { updateCard(id: $c, title: "Renamed") { id } }`, { c: card }],
      [
        `mutation ($c: ID!, $l: ID!) { moveCard(id: $c, toListId: $l) { card { id } } }`,
        { c: card, l: doing.id },
      ],
      [`mutation ($c: ID!) { addComment(cardId: $c, text: "Hi") { id } }`, { c: card }],
      [
        `mutation ($b: ID!) { createTag(boardId: $b, name: "New", color: "#123456") { id } }`,
        { b: board.id },
      ],
      [`mutation ($l: ID!) { renameList(id: $l, title: "Next") { id } }`, { l: todo.id }],
      [`mutation ($b: ID!) { updateBoard(id: $b, title: "Renamed") { id } }`, { b: board.id }],
      [`mutation ($l: ID!) { archiveList(id: $l) { id } }`, { l: todo.id }],
    ];
    for (const [source, vars] of cases) {
      expect((await run(ann, source, vars)).changed, source).toEqual(only);
    }

    // Editing a comment reaches the board through its card.
    const { data } = await run(ann, `query ($c: ID!) { card(id: $c) { comments { id } } }`, {
      c: card,
    });
    const edit = await run(
      ann,
      `mutation ($id: ID!) { updateComment(id: $id, text: "Edited") { id } }`,
      { id: data.card.comments[0].id },
    );
    expect(edit.changed).toEqual(only);

    const deleted = await run(ann, `mutation ($b: ID!) { deleteBoard(id: $b) }`, { b: board.id });
    expect(deleted.changed).toEqual(only);
  });

  it("marks both boards when cards move to another board", async () => {
    const from = await newBoard();
    const to = await newBoard();
    const card = await newCard(from.lists[0].id);
    const { changed } = await run(
      ann,
      `mutation ($c: [ID!]!, $l: ID!) { moveCardsToBoard(cardIds: $c, toListId: $l) { moved } }`,
      { c: [card], l: to.lists[0].id },
    );
    expect(changed).toEqual([from.id, to.id].sort());
  });

  it("marks every board in a workspace when its members change, but not for stars", async () => {
    const first = await newBoard();
    const second = await newBoard();
    const org = (await run(ann, `{ workspaces { id } }`)).data.workspaces[0].id;
    const both = [first.id, second.id].sort();

    const added = await run(
      ann,
      `mutation ($o: ID!) { addWorkspaceMember(workspaceId: $o, email: "bob@example.com") { id } }`,
      { o: org },
    );
    expect(added.changed).toEqual(both);
    const removed = await run(
      ann,
      `mutation ($o: ID!, $u: ID!) { removeWorkspaceMember(workspaceId: $o, userId: $u) { id } }`,
      { o: org, u: bob },
    );
    expect(removed.changed).toEqual(both);

    const starred = await run(
      ann,
      `mutation ($b: ID!) { setBoardFavorite(boardId: $b, favorite: true) { me { id } } }`,
      { b: first.id },
    );
    expect(starred.changed).toEqual([]);
  });
});

describe("publishing after mutations", () => {
  /** The GraphQL server as the route builds it, signed in as `userId`, with its sends kept. */
  function server(userId: () => string) {
    const sends: Promise<void>[] = [];
    const yoga = createGraphQLServer({
      endpoint: "/api/graphql",
      getUserId: async () => userId(),
      runAfterResponse: (task) => sends.push(task()),
    });
    async function post(query: string, variables = {}, tab: string | null = "tab-1") {
      const response = await yoga.fetch("http://localhost/api/graphql", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(tab ? { [CLIENT_ID_HEADER]: tab } : {}),
        },
        body: JSON.stringify({ query, variables }),
      });
      const body = await response.json();
      await Promise.all(sends);
      return body;
    }
    return { post, sends };
  }

  /** Everything the local bus says about `boardId` until the test ends. */
  function listen(boardId: string) {
    const events: LocalEvent[] = [];
    const stop = subscribeLocal(boardId, "watcher", false, (e) => events.push(e));
    onTestFinished(stop);
    return () => events.filter((e) => e.type === "changed");
  }

  it("tells the board's viewers which tab changed it, once the mutation is done", async () => {
    const board = await newBoard();
    const changes = listen(board.id);
    const { post } = server(() => ann);
    const RENAME = `mutation ($b: ID!) { updateBoard(id: $b, title: "Renamed") { title } }`;

    expect((await post(RENAME, { b: board.id })).data.updateBoard.title).toBe("Renamed");
    expect(changes()).toEqual([{ type: "changed", origin: "tab-1" }]);

    // Without a tab id, or with a malformed one, nobody's echo is skipped.
    await post(RENAME, { b: board.id }, null);
    await post(RENAME, { b: board.id }, "not a tab id!");
    expect(changes().slice(1)).toEqual([
      { type: "changed", origin: null },
      { type: "changed", origin: null },
    ]);
  });

  it("publishes nothing for queries or for mutations someone isn't allowed to make", async () => {
    const board = await newBoard();
    const changes = listen(board.id);
    let user = ann;
    const { post, sends } = server(() => user);

    await post(`query ($b: ID!) { board(id: $b) { title } }`, { b: board.id });
    user = bob;
    const denied = await post(`mutation ($b: ID!) { updateBoard(id: $b, title: "Mine") { id } }`, {
      b: board.id,
    });
    expect(denied.errors[0].extensions.code).toBe("NOT_FOUND");
    expect(sends).toHaveLength(0);
    expect(changes()).toEqual([]);
  });
});

describe("presence on the local stand-in", () => {
  it("lists each present user once, and drops them when they leave", async () => {
    const seen: string[][] = [];
    const stopWatching = subscribeLocal("b1", "watcher", false, (e) => {
      if (e.type === "presence") seen.push(e.userIds);
    });
    const annTab1 = subscribeLocal("b1", ann, true, () => {});
    const annTab2 = subscribeLocal("b1", ann, true, () => {});
    const bobTab = subscribeLocal("b1", bob, true, () => {});
    expect(seen.at(-1)).toEqual([ann, bob]);
    annTab1();
    expect(seen.at(-1)).toEqual([ann, bob]);
    annTab2();
    bobTab();
    expect(seen.at(-1)).toEqual([]);
    stopWatching();
  });
});

describe("access and settings", () => {
  it("lets only people who can open a board listen to it", async () => {
    const board = await newBoard();
    expect(await canUserOpenBoard(ann, board.id)).toBe(true);
    expect(await canUserOpenBoard(bob, board.id)).toBe(false);
    expect(await canUserOpenBoard(ann, "not-an-id")).toBe(false);
  });

  it("uses Ably with a key, the stand-in without one, and nothing in production without one", () => {
    expect(realtimeMode({ ABLY_API_KEY: "app.key:secret", NODE_ENV: "production" })).toBe("ably");
    expect(realtimeMode({ NODE_ENV: "development" })).toBe("local");
    expect(realtimeMode({ NODE_ENV: "production", ABLY_API_KEY: " " })).toBe("off");
    expect(boardChannel("b1", { VERCEL_ENV: "preview" })).toBe("preview:board:b1");
    expect(boardChannel("b1", {})).toBe("local:board:b1");
  });

  it("gives browsers a token for one board's channel, as themselves", async () => {
    vi.stubEnv("ABLY_API_KEY", "appid.keyid:not-a-real-secret");
    vi.stubEnv("VERCEL_ENV", "production");
    const token: TokenRequest = await createBoardToken(ann, "b1");
    expect(token.clientId).toBe(ann);
    expect(token.keyName).toBe("appid.keyid");
    expect(JSON.parse(token.capability)).toEqual({
      "production:board:b1": ["presence", "subscribe"],
    });
  });
});
