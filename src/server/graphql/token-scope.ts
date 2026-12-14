import {
  defaultFieldResolver,
  getNamedType,
  GraphQLObjectType,
  isListType,
  isNonNullType,
  type GraphQLSchema,
} from "graphql";
import type { Types } from "mongoose";
import type { BoardDoc, CardDoc, ListDoc, ProjectDoc } from "../db/models";
import type { Context } from "./context";
import { notFound } from "./errors";

/*
 * What an API token can reach (Context.access, set from the token):
 * - "all": every board its user can open, like the app (workspace admin is refused by
 *   token-rules.ts, not here).
 * - "project": the boards of one project, and the project itself. No workspaces.
 * - "board": one board and every week of it when it's a weekly board. No project or workspace.
 *
 * Two places enforce it. requireBoardAccess and requireProject (permissions.ts) refuse anything
 * else, which covers every board, list, card, tag and comment mutation. And enforceTokenScope
 * wraps every field that returns a workspace, project, board, list or card, so reads can't
 * reach past the scope by following fields (board → project → workspace → other projects).
 */

const equal = (a: { toString(): string } | null | undefined, b: { toString(): string }) =>
  !!a && a.toString() === b.toString();

/** Whether the request is limited to one project or board (a scoped token). */
export const isScoped = (ctx: Context) => !!ctx.access && ctx.access.kind !== "all";

/** Whether the request's token reaches the board. Always true for the app's own requests. */
export function boardInScope(
  ctx: Context,
  board: Pick<BoardDoc, "_id" | "projectId" | "seriesId">,
): boolean {
  const access = ctx.access;
  if (!access || access.kind === "all") return true;
  if (access.kind === "project") return equal(board.projectId, access.projectId);
  return (
    equal(board._id, access.boardId) ||
    equal(board.seriesId, access.boardId) ||
    (!!access.seriesId && equal(board.seriesId, access.seriesId))
  );
}

/** Whether the request's token reaches the project (only a project token's own project). */
export function projectInScope(ctx: Context, projectId: Types.ObjectId | string): boolean {
  const access = ctx.access;
  if (!access || access.kind === "all") return true;
  return access.kind === "project" && equal(projectId, access.projectId);
}

async function boardIdInScope(ctx: Context, boardId: Types.ObjectId): Promise<boolean> {
  const board = await ctx.loaders.boardById.load(boardId.toString());
  return !!board && boardInScope(ctx, board);
}

type Scoped = "Workspace" | "Project" | "Board" | "List" | "Card";
const SCOPED_TYPES = new Set<string>(["Workspace", "Project", "Board", "List", "Card"]);

/** Whether an object a field returned is inside the token's scope. */
function objectInScope(ctx: Context, type: Scoped, value: unknown): boolean | Promise<boolean> {
  switch (type) {
    case "Workspace":
      return false;
    case "Project":
      return projectInScope(ctx, (value as ProjectDoc)._id);
    case "Board":
      return boardInScope(ctx, value as BoardDoc);
    case "List":
      return boardIdInScope(ctx, (value as ListDoc).boardId);
    case "Card":
      return boardIdInScope(ctx, (value as CardDoc).boardId);
  }
}

/**
 * Wrap every field returning a scoped type so a scoped token only sees what's in its scope:
 * lists are filtered, a nullable field gives null, and a required one fails as "not found".
 * Requests without a scoped token run the original resolvers untouched.
 */
export function enforceTokenScope(schema: GraphQLSchema): GraphQLSchema {
  for (const type of Object.values(schema.getTypeMap())) {
    if (!(type instanceof GraphQLObjectType) || type.name.startsWith("__")) continue;
    for (const field of Object.values(type.getFields())) {
      const named = getNamedType(field.type).name;
      if (!SCOPED_TYPES.has(named)) continue;
      const scopedType = named as Scoped;
      const required = isNonNullType(field.type);
      const list = isListType(isNonNullType(field.type) ? field.type.ofType : field.type);
      const resolve = field.resolve ?? defaultFieldResolver;
      field.resolve = (source, args, ctx: Context, info) => {
        const value = resolve(source, args, ctx, info);
        if (!isScoped(ctx)) return value;
        return Promise.resolve(value).then(async (result: unknown) => {
          if (result == null) return result;
          if (list) {
            const items = result as unknown[];
            const keep = await Promise.all(
              items.map((item) => item == null || objectInScope(ctx, scopedType, item)),
            );
            return items.filter((_, i) => keep[i]);
          }
          if (await objectInScope(ctx, scopedType, result)) return result;
          if (required) throw notFound(named);
          return null;
        });
      };
    }
  }
  return schema;
}
