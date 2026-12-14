import { graphql, type ExecutionResult } from "graphql";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  authenticateToken,
  createApiToken,
  deleteApiToken,
  listApiTokens,
  setTokenLabel,
  tokenCallerFor,
  TOKEN_RATE_LIMIT,
  TokenRateLimited,
  type TokenCaller,
} from "../src/server/auth/api-tokens";
import { connectDb } from "../src/server/db/connect";
import { ApiTokenModel, UserModel } from "../src/server/db/models";
import { ensureWorkspace } from "../src/server/db/workspace";
import { createContext } from "../src/server/graphql/context";
import { schema } from "../src/server/graphql/schema";
import {
  ACCOUNT_QUERIES,
  APP_ONLY_MUTATIONS,
  SCOPED_TOKEN_QUERIES,
  TOKEN_MUTATIONS,
  tokenOperationError,
} from "../src/server/graphql/token-rules";
import { createGraphQLServer } from "../src/server/graphql/yoga";
import { parse } from "graphql";

let mongo: MongoMemoryServer;
let ann: string;
let bob: string;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  // Token code connects on its own (connectDb() with no argument), like the routes do.
  process.env.MONGODB_URI = mongo.getUri("maple-flow-token-test");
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

type Who = string | TokenCaller;

/**
 * Run an operation as a user (the app) or a token's caller, with the token rules applied the
 * way the GraphQL route applies them. Throws the first error.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function run<T = any>(who: Who, source: string, variables: Record<string, unknown> = {}) {
  const contextValue =
    typeof who === "string"
      ? createContext(who)
      : createContext(who.userId, { access: who.access, via: who.via });
  const refused = tokenOperationError(parse(source), undefined, contextValue);
  if (refused) throw refused;
  const result = (await graphql({
    schema,
    source,
    variableValues: variables,
    contextValue,
  })) as ExecutionResult<T>;
  if (result.errors?.length) throw result.errors[0];
  return result.data as T;
}

async function code(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (err) {
    return (err as { extensions?: { code?: string } }).extensions?.code;
  }
  throw new Error("Expected an error");
}

async function projectOf(userId = ann): Promise<{ projectId: string; orgId: string }> {
  await ensureWorkspace(userId);
  const data = await run(userId, `{ workspaces { id projects { id } } }`);
  return { orgId: data.workspaces[0].id, projectId: data.workspaces[0].projects[0].id };
}

async function newProject(name: string) {
  const { orgId } = await projectOf();
  const data = await run(
    ann,
    `mutation ($w: ID!, $n: String!) { createProject(workspaceId: $w, name: $n) { project { id } } }`,
    { w: orgId, n: name },
  );
  return data.createProject.project.id as string;
}

async function newBoard(projectId: string, title = "Launch") {
  const data = await run(
    ann,
    `mutation ($p: ID!, $t: String!) { createBoard(projectId: $p, title: $t) { id lists { id title } } }`,
    { p: projectId, t: title },
  );
  return data.createBoard as { id: string; lists: { id: string; title: string }[] };
}

async function newCard(who: Who, listId: string, title = "Card") {
  const data = await run(
    who,
    `mutation ($l: ID!, $t: String!) { createCard(listId: $l, title: $t) { cards { id title } } }`,
    { l: listId, t: title },
  );
  return (data.createCard.cards as { id: string; title: string }[]).at(-1)!.id;
}

/** A token for `userId` and the caller it authenticates as. */
async function tokenFor(userId: string, access: object = { kind: "all" }, labelChanges = false) {
  const { token } = await createApiToken(userId, { name: "Claude Code", access, labelChanges });
  return { token, caller: (await authenticateToken(token))! };
}

describe("API tokens", () => {
  it("stores only a hash, authenticates the token and stops working once deleted", async () => {
    const { token, id } = await createApiToken(ann, { name: "Laptop", access: { kind: "all" } });
    expect(token).toMatch(/^mf_[A-Za-z0-9_-]{43}$/);
    const stored = await ApiTokenModel.findById(id).lean();
    expect(JSON.stringify(stored)).not.toContain(token);
    expect(stored!.prefix).toBe(token.slice(0, 9));

    const caller = await authenticateToken(token);
    expect(caller).toMatchObject({ userId: ann, tokenId: id, via: null });
    expect((await ApiTokenModel.findById(id).lean())!.lastUsedAt).toBeInstanceOf(Date);

    expect(await authenticateToken(token.slice(0, -1) + "x")).toBeNull();
    expect(await authenticateToken("not-a-token")).toBeNull();
    await expect(deleteApiToken(bob, id)).rejects.toThrow("Token not found");
    await deleteApiToken(ann, id);
    expect(await authenticateToken(token)).toBeNull();
  });

  it("lists tokens with what they reach, and switches the label", async () => {
    const { projectId } = await projectOf();
    const board = await newBoard(projectId, "Sprint");
    await createApiToken(ann, { name: "All", access: { kind: "all" } });
    await createApiToken(ann, { name: "Proj", access: { kind: "project", projectId } });
    const { id } = await createApiToken(ann, {
      name: "One",
      access: { kind: "board", boardId: board.id },
    });
    const tokens = await listApiTokens(ann);
    expect(tokens.map((t) => [t.name, t.accessLabel])).toEqual([
      ["One", "Board: Sprint"],
      ["Proj", "Project: General"],
      ["All", "All your boards"],
    ]);
    await setTokenLabel(ann, id, true);
    expect((await listApiTokens(ann))[0].labelChanges).toBe(true);
    expect(await listApiTokens(bob)).toEqual([]);
  });

  it("is refused for unconfirmed emails and for projects or boards the user can't open", async () => {
    await UserModel.updateOne({ _id: bob }, { $set: { emailVerifiedAt: null } });
    await expect(createApiToken(bob, { name: "x", access: { kind: "all" } })).rejects.toThrow(
      "Confirm your email first.",
    );
    const { projectId } = await projectOf();
    const board = await newBoard(projectId);
    await UserModel.updateOne({ _id: bob }, { $set: { emailVerifiedAt: new Date() } });
    await expect(
      createApiToken(bob, { name: "x", access: { kind: "project", projectId } }),
    ).rejects.toThrow("That project isn't one you can open.");
    await expect(
      createApiToken(bob, { name: "x", access: { kind: "board", boardId: board.id } }),
    ).rejects.toThrow("That board isn't one you can open.");
    await expect(createApiToken(ann, { name: " ", access: { kind: "all" } })).rejects.toThrow(
      "Give the token a name",
    );
  });

  it("is rate limited per token", async () => {
    const { token } = await createApiToken(ann, { name: "Busy", access: { kind: "all" } });
    for (let i = 0; i < TOKEN_RATE_LIMIT.max; i++) await authenticateToken(token);
    await expect(authenticateToken(token)).rejects.toBeInstanceOf(TokenRateLimited);
  });
});

describe("the GraphQL route with a token", () => {
  /** The route's own flow: token if there's a Bearer header, else the (signed-out) session. */
  async function post(query: string, authorization?: string) {
    const yoga = createGraphQLServer({ endpoint: "/api/graphql", getUserId: async () => null });
    const request = new Request("http://localhost/api/graphql", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(authorization ? { authorization } : {}),
      },
      body: JSON.stringify({ query }),
    });
    const token = await tokenCallerFor(request);
    const response =
      token && "response" in token
        ? token.response
        : await yoga.handleRequest(request, token ? { caller: token.caller } : {});
    return { status: response.status, body: await response.json() };
  }

  it("signs in with a Bearer token and refuses a wrong one without falling back", async () => {
    await projectOf();
    const { token } = await tokenFor(ann);
    const ok = await post(`{ me { email } workspaces { name } }`, `Bearer ${token}`);
    expect(ok.body.data).toEqual({
      me: { email: "ann@example.com" },
      workspaces: [{ name: "Personal" }],
    });

    const wrong = await post(`{ me { email } }`, "Bearer mf_nope");
    expect(wrong.status).toBe(401);
    expect(wrong.body.error).toContain("isn't valid");

    const anonymous = await post(`{ me { email } }`);
    expect(anonymous.body.data.me).toBeNull();
  });

  it("refuses workspace administration to every token", async () => {
    const { orgId } = await projectOf();
    const { token } = await tokenFor(ann);
    const res = await post(
      `mutation { renameWorkspace(id: "${orgId}", name: "Hacked") { name } }`,
      `Bearer ${token}`,
    );
    expect(res.body.errors[0].extensions.code).toBe("FORBIDDEN");
    expect(res.body.errors[0].message).toContain("renameWorkspace");
  });
});

describe("token scope", () => {
  it("keeps a project token inside its project, however a query reaches out", async () => {
    const { projectId } = await projectOf();
    const otherProject = await newProject("Other");
    const mine = await newBoard(projectId, "Mine");
    const other = await newBoard(otherProject, "Elsewhere");
    const otherCard = await newCard(ann, other.lists[0].id);
    const { caller } = await tokenFor(ann, { kind: "project", projectId });

    const card = await newCard(caller, mine.lists[0].id, "Inside");
    expect(card).toBeTruthy();
    // Other projects' boards, lists and cards don't exist for it.
    expect(
      (await run(caller, `query ($b: ID!) { board(id: $b) { id } }`, { b: other.id })).board,
    ).toBeNull();
    expect(
      (await run(caller, `query ($c: ID!) { card(id: $c) { id } }`, { c: otherCard })).card,
    ).toBeNull();
    expect(await code(newCard(caller, other.lists[0].id))).toBe("NOT_FOUND");
    expect(
      await code(
        run(caller, `mutation ($b: ID!) { updateBoard(id: $b, title: "x") { id } }`, {
          b: other.id,
        }),
      ),
    ).toBe("NOT_FOUND");
    expect(
      await code(
        run(
          caller,
          `mutation ($c: [ID!]!, $l: ID) { moveCardsToBoard(cardIds: $c, toListId: $l) { moved } }`,
          { c: [card], l: other.lists[0].id },
        ),
      ),
    ).toBe("NOT_FOUND");
    expect(
      (await run(caller, `query ($p: ID!) { project(id: $p) { id } }`, { p: otherProject }))
        .project,
    ).toBeNull();

    // Following fields out of the project stops at the workspace.
    expect(
      await code(
        run(
          caller,
          `query ($b: ID!) { board(id: $b) { project { workspace { projects { id } } } } }`,
          {
            b: mine.id,
          },
        ),
      ),
    ).toBe("NOT_FOUND");
    const { moveTargets } = await run(caller, `{ moveTargets { title } }`);
    expect(moveTargets).toEqual([{ title: "Mine" }]);
    expect(await code(run(caller, `{ workspaces { id } }`))).toBe("FORBIDDEN");
  });

  it("keeps a board token on its board, through every weekly refresh", async () => {
    const { projectId } = await projectOf();
    const board = await newBoard(projectId, "Weekly");
    const sibling = await newBoard(projectId, "Sibling");
    const { caller } = await tokenFor(ann, { kind: "board", boardId: board.id });

    await newCard(caller, board.lists[0].id);
    expect(await code(newCard(caller, sibling.lists[0].id))).toBe("NOT_FOUND");
    expect(
      (await run(caller, `query ($b: ID!) { board(id: $b) { project { id } } }`, { b: board.id }))
        .board.project,
    ).toBeNull();
    expect(
      (await run(caller, `query ($p: ID!) { project(id: $p) { id } }`, { p: projectId })).project,
    ).toBeNull();

    await run(
      ann,
      `mutation ($b: ID!) { setWeeklyRefresh(boardId: $b, enabled: true, timeZone: "UTC") { id } }`,
      { b: board.id },
    );
    const next = (
      await run(ann, `mutation ($b: ID!) { startNextWeek(boardId: $b) { id lists { id } } }`, {
        b: board.id,
      })
    ).startNextWeek;
    const week = await run(caller, `query ($b: ID!) { board(id: $b) { id currentWeek { id } } }`, {
      b: board.id,
    });
    expect(week.board.currentWeek.id).toBe(next.id);
    await newCard(caller, next.lists[0].id, "Next week");
    expect((await run(caller, `{ moveTargets { id } }`)).moveTargets).toEqual([{ id: next.id }]);
  });

  it("leaves an All My Boards token with everything its user can open, minus admin", async () => {
    const { projectId } = await projectOf();
    const board = await newBoard(projectId);
    const { caller } = await tokenFor(ann);
    expect(
      (await run(caller, `{ workspaces { projects { boards { id } } } }`)).workspaces[0].projects[0]
        .boards,
    ).toEqual([{ id: board.id }]);
    expect(await code(run(caller, `mutation { setStartPage(page: HOME) { id } }`))).toBe(
      "FORBIDDEN",
    );
  });
});

describe("labelled changes", () => {
  const FEED = `query ($c: ID!) { card(id: $c) { activity { kind via } comments { via } } }`;

  it("marks activity and comments with the token's name only when its label is on", async () => {
    const { projectId } = await projectOf();
    const board = await newBoard(projectId);
    const labelled = (await tokenFor(ann, { kind: "all" }, true)).caller;
    const plain = (await tokenFor(ann)).caller;
    expect(labelled.via).toBe("Claude Code");

    const a = await newCard(labelled, board.lists[0].id);
    await run(labelled, `mutation ($c: ID!) { addComment(cardId: $c, text: "Done") { id } }`, {
      c: a,
    });
    const b = await newCard(plain, board.lists[0].id);
    await run(plain, `mutation ($c: ID!) { addComment(cardId: $c, text: "Done") { id } }`, {
      c: b,
    });

    expect((await run(ann, FEED, { c: a })).card).toEqual({
      activity: [{ kind: "CREATED", via: "Claude Code" }],
      comments: [{ via: "Claude Code" }],
    });
    expect((await run(ann, FEED, { c: b })).card).toEqual({
      activity: [{ kind: "CREATED", via: null }],
      comments: [{ via: null }],
    });
  });
});

describe("token rules", () => {
  it("decide on every Query and Mutation field", () => {
    const queries = Object.keys(schema.getQueryType()!.getFields());
    const mutations = Object.keys(schema.getMutationType()!.getFields());
    const unclassified = [
      ...queries.filter((q) => !SCOPED_TOKEN_QUERIES.has(q) && !ACCOUNT_QUERIES.has(q)),
      ...mutations.filter((m) => !TOKEN_MUTATIONS.has(m) && !APP_ONLY_MUTATIONS.has(m)),
    ];
    // A new field must be added to token-rules.ts: allowed for tokens, or app-only.
    expect(unclassified).toEqual([]);
  });
});

describe("templates with tokens", () => {
  it("lets tokens use templates in createBoard but not save or change them", async () => {
    const { projectId } = await projectOf();
    const board = await newBoard(projectId);
    const outside = await newBoard(await newProject("Elsewhere"), "Outside");
    const { saveBoardTemplate: saved } = await run(
      ann,
      `mutation ($b: ID!) { saveBoardTemplate(boardId: $b, name: "Plan") { id } }`,
      { b: board.id },
    );
    const { caller } = await tokenFor(ann, { kind: "project", projectId });

    const TEMPLATES = `query ($p: ID!) { project(id: $p) { boardTemplates { id } } }`;
    expect((await run(caller, TEMPLATES, { p: projectId })).project.boardTemplates).toEqual([
      { id: saved.id },
    ]);
    const CREATE = `mutation ($p: ID!, $b: String, $s: ID, $c: ID) {
      createBoard(projectId: $p, title: "New", builtInTemplate: $b, savedTemplateId: $s, copyFromBoardId: $c) {
        lists { title }
      }
    }`;
    expect(
      (await run(caller, CREATE, { p: projectId, b: "basic" })).createBoard.lists,
    ).toHaveLength(3);
    expect(
      (await run(caller, CREATE, { p: projectId, s: saved.id })).createBoard.lists,
    ).toHaveLength(3);
    expect(
      (await run(caller, CREATE, { p: projectId, c: board.id })).createBoard.lists,
    ).toHaveLength(3);
    // Copying is limited to the token's scope like everything else.
    expect(await code(run(caller, CREATE, { p: projectId, c: outside.id }))).toBe("NOT_FOUND");

    expect(
      await code(
        run(caller, `mutation ($b: ID!) { saveBoardTemplate(boardId: $b, name: "T") { id } }`, {
          b: board.id,
        }),
      ),
    ).toBe("FORBIDDEN");
    expect(
      await code(
        run(caller, `mutation ($id: ID!) { deleteBoardTemplate(id: $id) { id } }`, {
          id: saved.id,
        }),
      ),
    ).toBe("FORBIDDEN");
  });
});
