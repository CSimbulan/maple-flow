import { Types } from "mongoose";
import { z } from "zod";
import {
  BOARD_TEMPLATES,
  DEFAULT_BOARD_TEMPLATE,
  MAX_SAVED_TEMPLATES,
  boardTemplate,
  type BoardSetup,
} from "../../lib/board-templates";
import { BoardTemplateModel, type BoardTemplateDoc, type OrganizationDoc } from "../db/models";
import { setupOf } from "../db/templates";
import type { SchemaParts } from "./builder";
import type { Context } from "./context";
import { badInput, forbidden, notFound, objectId, parse } from "./errors";
import {
  isOrgMember,
  orgOfBoard,
  requireBoardAccess,
  requireOrgMember,
  requireUserId,
} from "./permissions";
import { tagsOf } from "./tags";

/*
 * Board templates. Built-in ones are in src/lib/board-templates.ts; workspaces can also save
 * their own from a board (Make Template), which every member can use and the person who saved
 * it or the workspace owner can rename or delete. createBoard (schema.ts) takes either kind, or
 * another board to copy. Templates carry a background, lists and tags, never cards.
 */

const name = z.string().trim().min(1, "Name can't be empty").max(100);

/** The workspace's saved templates by name, or none if the viewer isn't a member. */
async function templatesOf(ctx: Context, org: OrganizationDoc): Promise<BoardTemplateDoc[]> {
  if (!ctx.userId || !isOrgMember(org, ctx.userId)) return [];
  return BoardTemplateModel.find({ orgId: org._id })
    .sort({ name: 1 })
    .collation({ locale: "en" })
    .lean<BoardTemplateDoc[]>();
}

const canManageTemplate = (t: BoardTemplateDoc, org: OrganizationDoc, userId: string) =>
  t.createdById.toString() === userId || org.ownerId.toString() === userId;

/**
 * The saved template and its workspace, if the caller is a member (otherwise "not found"). With
 * `manage`, the caller must also have saved it or own the workspace.
 */
async function requireTemplate(
  ctx: Context,
  id: string,
  { manage = false } = {},
): Promise<{ template: BoardTemplateDoc; org: OrganizationDoc }> {
  const userId = requireUserId(ctx);
  const template = await BoardTemplateModel.findById(
    objectId(id, "Template"),
  ).lean<BoardTemplateDoc>();
  if (!template) throw notFound("Template");
  const org = await requireOrgMember(ctx, template.orgId.toString()).catch(() => {
    throw notFound("Template");
  });
  if (manage && !canManageTemplate(template, org, userId)) {
    throw forbidden("Only the person who saved this template or the workspace owner can do that");
  }
  return { template, org };
}

/**
 * The background, lists and tags a new board in `org` starts with: from a template saved in
 * `org`, from another board the caller can open, or from a built-in template (the default when
 * none is given). At most one may be given.
 */
export async function chosenSetup(
  ctx: Context,
  org: OrganizationDoc,
  args: {
    builtInTemplate?: string | null;
    savedTemplateId?: string | null;
    copyFromBoardId?: string | null;
  },
): Promise<BoardSetup> {
  const given = [args.builtInTemplate, args.savedTemplateId, args.copyFromBoardId];
  if (given.filter((v) => v != null).length > 1) {
    throw badInput("Give at most one of builtInTemplate, savedTemplateId and copyFromBoardId");
  }
  if (args.savedTemplateId) {
    const template = await BoardTemplateModel.findOne({
      _id: objectId(args.savedTemplateId, "Template"),
      orgId: org._id,
    }).lean<BoardTemplateDoc>();
    if (!template) throw notFound("Template");
    return { background: template.background, lists: template.lists, tags: template.tags };
  }
  if (args.copyFromBoardId) {
    const source = await requireBoardAccess(ctx, args.copyFromBoardId);
    // Copying reads the board; nobody on it needs a live update.
    ctx.changedBoards.delete(source._id.toString());
    return setupOf(source, await tagsOf(source));
  }
  const key = args.builtInTemplate ?? DEFAULT_BOARD_TEMPLATE;
  const template = boardTemplate(key);
  if (!template) {
    throw badInput(
      `Unknown template “${key}”. Built-in templates: ` +
        BOARD_TEMPLATES.map((t) => t.key).join(", "),
    );
  }
  return template;
}

export function defineTemplateSchema({
  builder,
  BoardTemplateRef,
  TemplateListRef,
  TemplateTagRef,
  BoardRef,
  ProjectRef,
  UserRef,
  WorkspaceRef,
}: SchemaParts) {
  builder.objectType(TemplateListRef, {
    description: "A list a board template starts a board with.",
    fields: (t) => ({
      title: t.exposeString("title"),
      color: t.exposeString("color", { description: "Header color, a hex string." }),
      done: t.exposeBoolean("done", { description: "Whether its cards count as finished." }),
    }),
  });
  builder.objectType(TemplateTagRef, {
    description: "A tag a board template starts a board with.",
    fields: (t) => ({
      name: t.exposeString("name"),
      color: t.exposeString("color"),
    }),
  });
  builder.objectType(BoardTemplateRef, {
    description:
      "A board template saved in a workspace: a board's background, lists and tags (no cards).",
    fields: (t) => ({
      id: t.id({ resolve: (tpl) => tpl._id.toString() }),
      name: t.exposeString("name"),
      background: t.exposeString("background"),
      lists: t.field({ type: [TemplateListRef], resolve: (tpl) => tpl.lists }),
      tags: t.field({ type: [TemplateTagRef], resolve: (tpl) => tpl.tags }),
      createdAt: t.string({ resolve: (tpl) => tpl.createdAt.toISOString() }),
      createdBy: t.field({
        type: UserRef,
        nullable: true,
        description: "Who saved it (null if their account is gone).",
        resolve: (tpl, _args, ctx) => ctx.loaders.userById.load(tpl.createdById.toString()),
      }),
      viewerCanManage: t.boolean({
        description:
          "Whether the viewer can rename or delete it: they saved it or own the workspace.",
        resolve: async (tpl, _args, ctx) => {
          if (!ctx.userId) return false;
          const org = await ctx.loaders.orgById.load(tpl.orgId.toString());
          return !!org && canManageTemplate(tpl, org, ctx.userId);
        },
      }),
    }),
  });

  builder.objectFields(WorkspaceRef, (t) => ({
    boardTemplates: t.field({
      type: [BoardTemplateRef],
      description: "Board templates saved in this workspace, by name. Members only.",
      resolve: (o, _args, ctx) => templatesOf(ctx, o),
    }),
  }));
  builder.objectFields(ProjectRef, (t) => ({
    boardTemplates: t.field({
      type: [BoardTemplateRef],
      description:
        "Board templates saved in the project's workspace, by name, for createBoard's " +
        "savedTemplateId. Members only.",
      resolve: async (p, _args, ctx) => {
        const org = await ctx.loaders.orgById.load(p.orgId.toString());
        return org ? templatesOf(ctx, org) : [];
      },
    }),
  }));
  builder.objectFields(BoardRef, (t) => ({
    viewerInWorkspace: t.boolean({
      description:
        "Whether the viewer is a member of the board's workspace (guests aren't). Members can " +
        "save the board as a template.",
      resolve: async (b, _args, ctx) => {
        if (!ctx.userId) return false;
        const org = await orgOfBoard(ctx, b);
        return !!org && isOrgMember(org, ctx.userId);
      },
    }),
  }));

  builder.mutationFields((t) => ({
    saveBoardTemplate: t.field({
      type: BoardTemplateRef,
      description:
        "Save a board's background, lists (titles, colors, Done marks) and tags as a template in " +
        "its workspace, for every member to use. Cards aren't included. Members of the board's " +
        "workspace only.",
      args: { boardId: t.arg.id({ required: true }), name: t.arg.string({ required: true }) },
      resolve: async (_root, args, ctx) => {
        const userId = requireUserId(ctx);
        const board = await requireBoardAccess(ctx, args.boardId);
        // Saving reads the board; nobody on it needs a live update.
        ctx.changedBoards.delete(board._id.toString());
        const input = parse(z.object({ name }), args);
        const org = await orgOfBoard(ctx, board);
        if (!org || !isOrgMember(org, userId)) {
          throw forbidden("Only members of the board's workspace can save it as a template");
        }
        if ((await BoardTemplateModel.countDocuments({ orgId: org._id })) >= MAX_SAVED_TEMPLATES) {
          throw badInput(
            `A workspace can have up to ${MAX_SAVED_TEMPLATES} templates. Delete one first.`,
          );
        }
        const setup = await setupOf(board, await tagsOf(board));
        const template = await BoardTemplateModel.create({
          orgId: org._id,
          name: input.name,
          createdById: new Types.ObjectId(userId),
          ...setup,
        });
        return template.toObject() as BoardTemplateDoc;
      },
    }),
    renameBoardTemplate: t.field({
      type: BoardTemplateRef,
      description: "Rename a saved template. Only whoever saved it or the workspace owner can.",
      args: { id: t.arg.id({ required: true }), name: t.arg.string({ required: true }) },
      resolve: async (_root, args, ctx) => {
        const { template } = await requireTemplate(ctx, args.id, { manage: true });
        const input = parse(z.object({ name }), args);
        return (await BoardTemplateModel.findByIdAndUpdate(
          template._id,
          { $set: { name: input.name } },
          { returnDocument: "after" },
        ).lean<BoardTemplateDoc>())!;
      },
    }),
    deleteBoardTemplate: t.field({
      type: WorkspaceRef,
      description:
        "Delete a saved template; boards made from it keep their lists and tags. Only whoever " +
        "saved it or the workspace owner can. Returns its workspace.",
      args: { id: t.arg.id({ required: true }) },
      resolve: async (_root, args, ctx) => {
        const { template, org } = await requireTemplate(ctx, args.id, { manage: true });
        await BoardTemplateModel.deleteOne({ _id: template._id });
        // boardTemplates isn't cached, so the workspace as it is lists what's left.
        return org;
      },
    }),
  }));
}
