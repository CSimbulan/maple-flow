import { randomBytes } from "node:crypto";
import { graphql } from "graphql";
import { Types } from "mongoose";
import { z } from "zod";
import { connectDb } from "../db/connect";
import {
  ApiTokenModel,
  BoardModel,
  ProjectModel,
  UserModel,
  isEmailVerified,
  type ApiTokenDoc,
  type BoardDoc,
  type ProjectDoc,
  type TokenAccess,
  type UserDoc,
} from "../db/models";
import { createContext } from "../graphql/context";
import { requireBoardAccess, requireProject } from "../graphql/permissions";
import { schema } from "../graphql/schema";
import { hitLimit } from "../rate-limit";
import { AccountError } from "./accounts";
import { hashToken } from "./passwords";

// Personal API tokens: they let agents (the MCP server at /api/mcp) and scripts (the GraphQL
// API) act as their user, within the token's access (every board, one project or one board).
// Only a SHA-256 of each token is stored. Framework-free, like the rest of src/server/auth.
// Tokens are created and deleted with server actions on the Account page, never through the
// API, so a token can't make more tokens.

/** Every token starts with this, so it's easy to spot (and to scan for in leaked code). */
export const TOKEN_PREFIX = "mf_";
export const MAX_TOKENS_PER_USER = 25;
/** Requests per token per minute, across both endpoints. */
export const TOKEN_RATE_LIMIT = { max: 120, windowMs: 60 * 1000 } as const;
/** How often lastUsedAt is written: at most once a minute per token. */
const LAST_USED_EVERY_MS = 60 * 1000;

/** Who a token request acts as, for the GraphQL context. */
export type TokenCaller = {
  userId: string;
  tokenId: string;
  access: TokenAccess;
  /** The token's name when it labels its changes ("Chris via Claude Code"), else null. */
  via: string | null;
};

/** A token used more than TOKEN_RATE_LIMIT allows. */
export class TokenRateLimited extends Error {
  constructor() {
    super("Too many requests with this token. Wait a minute and try again.");
  }
}

const tokenName = z.string().trim().min(1, "Give the token a name").max(60, "Use a shorter name");
const objectIdString = z.string().refine((id) => Types.ObjectId.isValid(id), "Pick one");
const accessInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("all") }),
  z.object({ kind: z.literal("project"), projectId: objectIdString }),
  z.object({ kind: z.literal("board"), boardId: objectIdString }),
]);
const createInput = z.object({
  name: tokenName,
  access: accessInput,
  labelChanges: z.boolean().default(false),
});

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new AccountError(result.error.issues[0]?.message ?? "Invalid input");
  return result.data;
}

/**
 * Create a token for the user. Returns the token itself, which is shown once and never stored.
 * The user must have confirmed their email and be able to open the project or board.
 */
export async function createApiToken(
  userId: string,
  input: unknown,
): Promise<{ token: string; id: string }> {
  await connectDb();
  const { name, access, labelChanges } = parse(createInput, input);
  const user = await UserModel.findById(userId).lean<UserDoc>();
  if (!user) throw new AccountError("Account not found");
  if (!isEmailVerified(user)) throw new AccountError("Confirm your email first.");
  if ((await ApiTokenModel.countDocuments({ userId: user._id })) >= MAX_TOKENS_PER_USER) {
    throw new AccountError(`You can have up to ${MAX_TOKENS_PER_USER} tokens. Delete one first.`);
  }

  let stored: TokenAccess = { kind: "all" };
  const ctx = createContext(userId);
  if (access.kind === "project") {
    const { project } = await requireProject(ctx, access.projectId).catch(() => {
      throw new AccountError("That project isn't one you can open.");
    });
    stored = { kind: "project", projectId: project._id };
  } else if (access.kind === "board") {
    const board = await requireBoardAccess(ctx, access.boardId).catch(() => {
      throw new AccountError("That board isn't one you can open.");
    });
    // A weekly board's token follows the series, so it keeps working after each refresh.
    stored = { kind: "board", boardId: board._id, seriesId: board.seriesId ?? null };
  }

  const token = TOKEN_PREFIX + randomBytes(32).toString("base64url");
  const doc = await ApiTokenModel.create({
    userId: user._id,
    name,
    tokenHash: hashToken(token),
    prefix: token.slice(0, TOKEN_PREFIX.length + 6),
    access: stored,
    labelChanges,
  });
  return { token, id: doc._id.toString() };
}

/** A token as the Account page lists it. */
export type ApiTokenSummary = {
  id: string;
  name: string;
  prefix: string;
  /** "All your boards", "Project: General" or "Board: Sprint". */
  accessLabel: string;
  labelChanges: boolean;
  createdAt: string;
  lastUsedAt: string | null;
};

/** The user's tokens, newest first. */
export async function listApiTokens(userId: string): Promise<ApiTokenSummary[]> {
  await connectDb();
  const tokens = await ApiTokenModel.find({ userId: new Types.ObjectId(userId) })
    .sort({ createdAt: -1 })
    .lean<ApiTokenDoc[]>();
  const projectIds = tokens.flatMap((t) =>
    t.access.kind === "project" ? [t.access.projectId] : [],
  );
  const boardIds = tokens.flatMap((t) => (t.access.kind === "board" ? [t.access.boardId] : []));
  const [projects, boards] = await Promise.all([
    ProjectModel.find({ _id: { $in: projectIds } }).lean<ProjectDoc[]>(),
    BoardModel.find({ _id: { $in: boardIds } }).lean<BoardDoc[]>(),
  ]);
  const nameOf = (docs: { _id: Types.ObjectId }[], id: Types.ObjectId, key: "name" | "title") => {
    const doc = docs.find((d) => d._id.equals(id)) as Record<string, unknown> | undefined;
    return typeof doc?.[key] === "string" ? (doc[key] as string) : "(deleted)";
  };
  return tokens.map((t) => ({
    id: t._id.toString(),
    name: t.name,
    prefix: t.prefix,
    accessLabel:
      t.access.kind === "project"
        ? `Project: ${nameOf(projects, t.access.projectId, "name")}`
        : t.access.kind === "board"
          ? `Board: ${nameOf(boards, t.access.boardId, "title")}`
          : "All your boards",
    labelChanges: t.labelChanges,
    createdAt: t.createdAt.toISOString(),
    lastUsedAt: t.lastUsedAt?.toISOString() ?? null,
  }));
}

/** Turn a token's "via" label on or off. */
export async function setTokenLabel(userId: string, tokenId: unknown, labelChanges: unknown) {
  await connectDb();
  const id = parse(objectIdString, tokenId);
  const on = parse(z.boolean(), labelChanges);
  const result = await ApiTokenModel.updateOne(
    { _id: id, userId: new Types.ObjectId(userId) },
    { $set: { labelChanges: on } },
  );
  if (result.matchedCount === 0) throw new AccountError("Token not found");
}

/** Delete one of the user's tokens: it stops working straight away. */
export async function deleteApiToken(userId: string, tokenId: unknown) {
  await connectDb();
  const id = parse(objectIdString, tokenId);
  const result = await ApiTokenModel.deleteOne({ _id: id, userId: new Types.ObjectId(userId) });
  if (result.deletedCount === 0) throw new AccountError("Token not found");
}

/** The token in an `Authorization: Bearer …` header, or null if there's no such header. */
export function bearerToken(authorization: string | null | undefined): string | null {
  const match = /^Bearer\s+(.+)$/i.exec(authorization?.trim() ?? "");
  return match ? match[1].trim() : null;
}

/**
 * Who `token` acts as, or null if it isn't a live token. Counts the request against the
 * token's rate limit (throws TokenRateLimited when over it) and notes when it was last used.
 */
export async function authenticateToken(token: string): Promise<TokenCaller | null> {
  if (!token.startsWith(TOKEN_PREFIX)) return null;
  await connectDb();
  const doc = await ApiTokenModel.findOne({ tokenHash: hashToken(token) }).lean<ApiTokenDoc>();
  if (!doc) return null;
  const id = doc._id.toString();
  if (await hitLimit(`token:${id}`, TOKEN_RATE_LIMIT.max, TOKEN_RATE_LIMIT.windowMs)) {
    throw new TokenRateLimited();
  }
  const now = Date.now();
  if (!doc.lastUsedAt || now - doc.lastUsedAt.getTime() > LAST_USED_EVERY_MS) {
    await ApiTokenModel.updateOne({ _id: doc._id }, { $set: { lastUsedAt: new Date(now) } });
  }
  return {
    userId: doc.userId.toString(),
    tokenId: id,
    access: doc.access,
    via: doc.labelChanges ? doc.name : null,
  };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

/**
 * For routes that take tokens: null when the request has no Bearer header (fall back to the
 * session), the caller for a live token, or the response to send for a bad or overused one.
 */
export async function tokenCallerFor(
  request: Request,
): Promise<{ caller: TokenCaller } | { response: Response } | null> {
  const token = bearerToken(request.headers.get("authorization"));
  if (token === null) return null;
  try {
    const caller = await authenticateToken(token);
    if (caller) return { caller };
  } catch (err) {
    if (!(err instanceof TokenRateLimited)) throw err;
    return { response: json(429, { error: err.message }, { "retry-after": "60" }) };
  }
  return {
    response: json(
      401,
      { error: "This API token isn't valid. Create a new one on your Account page." },
      { "www-authenticate": 'Bearer error="invalid_token"' },
    ),
  };
}

/** What a new token can be limited to: the user's projects, and the boards they can open. */
export type TokenTargets = {
  projects: { id: string; label: string }[];
  boards: { id: string; label: string }[];
};

/** Projects in the user's workspaces and their current boards, plus boards shared with them. */
export async function tokenTargets(userId: string): Promise<TokenTargets> {
  await connectDb();
  type Data = {
    workspaces: {
      name: string;
      projects: { id: string; name: string; boards: { id: string; title: string }[] }[];
    }[];
    sharedBoards: { id: string; title: string }[];
  };
  const result = await graphql({
    schema,
    source: `{
      workspaces { name projects { id name boards { id title } } }
      sharedBoards { id title }
    }`,
    contextValue: createContext(userId),
  });
  if (result.errors?.length) throw result.errors[0];
  const data = result.data as Data;
  const several = data.workspaces.length > 1;
  const projects = data.workspaces.flatMap((w) =>
    w.projects.map((p) => ({ ...p, label: several ? `${p.name} (${w.name})` : p.name })),
  );
  return {
    projects: projects.map((p) => ({ id: p.id, label: p.label })),
    boards: [
      ...projects.flatMap((p) =>
        p.boards.map((b) => ({ id: b.id, label: `${b.title} (${p.label})` })),
      ),
      ...data.sharedBoards.map((b) => ({ id: b.id, label: `${b.title} (shared with you)` })),
    ],
  };
}
