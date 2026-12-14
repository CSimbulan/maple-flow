import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { graphql, type ExecutionResult } from "graphql";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished } from "vitest";
import { createApiToken } from "../src/server/auth/api-tokens";
import { connectDb } from "../src/server/db/connect";
import { UserModel } from "../src/server/db/models";
import { ensureWorkspace } from "../src/server/db/workspace";
import { createContext } from "../src/server/graphql/context";
import { schema } from "../src/server/graphql/schema";
import { createMcpRequestHandler } from "../src/server/mcp/server";
import { subscribeLocal, type LocalEvent } from "../src/server/realtime/local-bus";

let mongo: MongoMemoryServer;
let ann: string;
let bob: string;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongo.getUri("maple-flow-mcp-test");
  await connectDb(process.env.MONGODB_URI);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await mongoose.connection.db!.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
  ann = (await UserModel.create({ email: "ann@example.com", name: "Ann Lee" }))._id.toString();
  bob = (await UserModel.create({ email: "bob@example.com", name: "Bob" }))._id.toString();
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function run<T = any>(userId: string, source: string, variables = {}) {
  const result = (await graphql({
    schema,
    source,
    variableValues: variables,
    contextValue: createContext(userId),
  })) as ExecutionResult<T>;
  if (result.errors?.length) throw result.errors[0];
  return result.data as T;
}

/** Ann's General project with a "Launch" board (lists To do, Doing, Done), Bob in her workspace. */
async function setUp() {
  await ensureWorkspace(ann);
  const { workspaces } = await run(ann, `{ workspaces { id projects { id } } }`);
  const projectId = workspaces[0].projects[0].id as string;
  await run(
    ann,
    `mutation ($w: ID!) { addWorkspaceMember(workspaceId: $w, email: "bob@example.com") { id } }`,
    {
      w: workspaces[0].id,
    },
  );
  const { createBoard } = await run(
    ann,
    `mutation ($p: ID!) { createBoard(projectId: $p, title: "Launch") { id lists { id title } } }`,
    { p: projectId },
  );
  return {
    projectId,
    board: createBoard as { id: string; lists: { id: string; title: string }[] },
  };
}

const handle = createMcpRequestHandler({ runAfterResponse: (task) => void task() });

/** An MCP client talking to the /api/mcp handler with `token`. */
async function connect(token: string) {
  const transport = new StreamableHTTPClientTransport(new URL("http://localhost/api/mcp"), {
    fetch: (url, init) => handle(new Request(url, init)),
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  });
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(transport);
  onTestFinished(() => client.close());
  return client;
}

/** Call a tool; returns its JSON result, or its error text with `error: true`. */
async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args });
  const content = result.content as { type: string; text: string }[];
  const text = content[0].text;
  if (result.isError) return { error: true, text };
  return JSON.parse(text);
}

/** Live-update messages for a board until the test ends. */
function listen(boardId: string) {
  const events: LocalEvent[] = [];
  const stop = subscribeLocal(boardId, "watcher", false, (e) => events.push(e));
  onTestFinished(stop);
  return () => events.filter((e) => e.type === "changed");
}

async function token(access: object = { kind: "all" }, labelChanges = false) {
  return (await createApiToken(ann, { name: "Claude Code", access, labelChanges })).token;
}

describe("the MCP endpoint", () => {
  it("needs a valid token", async () => {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const headers = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    };
    const none = await handle(
      new Request("http://localhost/api/mcp", { method: "POST", headers, body }),
    );
    expect(none.status).toBe(401);
    const wrong = await handle(
      new Request("http://localhost/api/mcp", {
        method: "POST",
        headers: { ...headers, authorization: "Bearer mf_wrong" },
        body,
      }),
    );
    expect(wrong.status).toBe(401);
  });

  it("lists its tools and prompts", async () => {
    const client = await connect(await token());
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(
      expect.arrayContaining([
        "get_board",
        "create_card",
        "move_card",
        "add_comment",
        "delete_card",
      ]),
    );
    expect(tools.find((t) => t.name === "get_board")!.annotations?.readOnlyHint).toBe(true);
    expect(tools.find((t) => t.name === "delete_card")!.annotations?.destructiveHint).toBe(true);
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name)).toEqual(["work_board", "capture_ideas"]);
  });
});

describe("working a board through MCP", () => {
  it("creates a card by names, moves it To Do → Doing and comments, with live updates", async () => {
    const { board } = await setUp();
    const changes = listen(board.id);
    const client = await connect(await token({ kind: "all" }, true));

    expect(await call(client, "list_boards")).toEqual([
      { id: board.id, title: "Launch", project: "General", workspace: "Personal", openCards: 0 },
    ]);
    const created = await call(client, "create_card", {
      board: "launch",
      list: "To Do", // The list is called "To do".
      title: "Fix login",
      description: "Users get logged out.",
      tags: ["bug"],
      priority: "HIGH",
      dueDate: "2026-12-31",
      assignees: ["me", "bob@example.com"],
    });
    expect(created).toMatchObject({ board: "Launch", list: "To do" });
    expect(changes()).toEqual([{ type: "changed", origin: null }]);

    const before = await call(client, "get_board", { board: board.id, list: "todo" });
    expect(before.lists).toEqual([
      {
        id: board.lists[0].id,
        title: "To do",
        cards: [
          {
            id: created.created,
            title: "Fix login",
            priority: "HIGH",
            due: "2026-12-31",
            tags: ["Bug"],
            assignees: ["Ann Lee", "Bob"],
          },
        ],
      },
    ]);
    expect(changes()).toHaveLength(1); // Reading publishes nothing.

    expect(await call(client, "move_card", { card: created.created, list: "Doing" })).toEqual({
      moved: created.created,
      list: "Doing",
      position: "bottom",
    });
    await call(client, "update_card", { card: created.created, removeAssignees: ["Bob"] });
    await call(client, "add_comment", { card: created.created, text: "Working on it" });

    const card = await call(client, "get_card", { card: created.created });
    expect(card.list).toBe(`Doing (id ${board.lists[1].id})`);
    expect(card.assignees).toEqual(["Ann Lee"]);
    expect(card.comments).toMatchObject([{ by: "Ann Lee via Claude Code", text: "Working on it" }]);
    expect(card.activity.map((a: { kind: string }) => a.kind)).toEqual([
      "CREATED",
      "DESCRIPTION",
      "TAGS",
      "DUE_DATE",
      "PRIORITY",
      "ASSIGNEES",
      "MOVED",
      "ASSIGNEES",
    ]);
    expect(card.activity.at(-2)).toMatchObject({
      by: "Ann Lee via Claude Code",
      from: "To do",
      to: "Doing",
    });
    expect(changes()).toHaveLength(4);

    const found = await call(client, "search_cards", { text: "login", assignee: "me" });
    expect(found.results).toMatchObject([{ board: "Launch", list: "Doing", title: "Fix login" }]);
  });

  it("explains unknown names and keeps a board token on its board", async () => {
    const { projectId, board } = await setUp();
    const { createBoard: other } = await run(
      ann,
      `mutation ($p: ID!) { createBoard(projectId: $p, title: "Other") { id } }`,
      { p: projectId },
    );
    const client = await connect(await token({ kind: "board", boardId: board.id }));

    // No board needed: it's the token's own.
    expect((await call(client, "get_board")).title).toBe("Launch");
    const missing = await call(client, "create_card", { list: "Backlog", title: "x" });
    expect(missing).toEqual({
      error: true,
      text: 'No list called "Backlog". The lists are: To do, Doing, Done.',
    });
    expect(
      await call(client, "create_card", { list: "Doing", title: "x", assignees: ["Zed"] }),
    ).toMatchObject({
      error: true,
    });
    expect(await call(client, "get_board", { board: other.id })).toEqual({
      error: true,
      text: `No board with id ${other.id} that this token can open.`,
    });
    expect(await call(client, "create_board", { title: "New" })).toMatchObject({ error: true });
    expect(await call(client, "list_boards")).toEqual([
      { id: board.id, title: "Launch", openCards: 0 },
    ]);
  });

  it("moves a card to another board and creates boards, lists and tags", async () => {
    const { board } = await setUp();
    const client = await connect(await token());
    const created = await call(client, "create_board", { project: "general", title: "Next" });
    const list = await call(client, "create_list", { board: "Next", title: "Inbox" });
    expect(list.title).toBe("Inbox");
    const tag = await call(client, "create_tag", { board: "Next", name: "Agent" });
    expect(tag.name).toBe("Agent");

    const card = await call(client, "create_card", {
      board: "Launch",
      list: "To do",
      title: "Move me",
    });
    expect(
      await call(client, "move_card", { card: card.created, board: "Next", list: "inbox" }),
    ).toEqual({
      moved: card.created,
      board: "Next",
      list: "Inbox",
    });
    const next = await call(client, "get_board", { board: created.created });
    expect(next.lists.map((l: { title: string }) => l.title)).toEqual([
      "To do",
      "Doing",
      "Done",
      "Inbox",
    ]);
    expect(next.lists[3].cards).toMatchObject([{ title: "Move me" }]);

    await call(client, "update_list", { board: "Next", list: "Done", done: true });
    expect((await call(client, "get_board", { board: "Next" })).lists[2].done).toBe(true);
    expect(await call(client, "delete_card", { card: card.created })).toEqual({
      deleted: card.created,
    });
    expect(board.id).toBeTruthy();
  });

  it("creates boards from built-in and saved templates, or by copying a board", async () => {
    const { board } = await setUp();
    await run(ann, `mutation ($b: ID!) { createList(boardId: $b, title: "Shipped") { id } }`, {
      b: board.id,
    });
    await run(
      ann,
      `mutation ($b: ID!) { saveBoardTemplate(boardId: $b, name: "Release Plan") { id } }`,
      { b: board.id },
    );
    const client = await connect(await token());

    expect(
      await call(client, "create_board", { title: "Bugs", template: "bug tracker" }),
    ).toMatchObject({
      title: "Bugs",
      lists: ["Reported", "Confirmed", "Fixing", "Testing", "Fixed"],
    });
    expect(
      await call(client, "create_board", { title: "Next Release", template: "release plan" }),
    ).toMatchObject({ lists: ["To do", "Doing", "Done", "Shipped"] });
    expect(await call(client, "create_board", { title: "Copy", copyFrom: "Launch" })).toMatchObject(
      { lists: ["To do", "Doing", "Done", "Shipped"] },
    );

    expect(await call(client, "create_board", { title: "X", template: "nope" })).toMatchObject({
      error: true,
      text: expect.stringContaining("Bug Tracker"),
    });
    expect(
      await call(client, "create_board", { title: "X", template: "Basic", copyFrom: "Launch" }),
    ).toMatchObject({ error: true });
  });

  it("refuses workspace administration", async () => {
    await setUp();
    const client = await connect(await token());
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).not.toContain("add_workspace_member");
    expect(bob).toBeTruthy();
  });
});
