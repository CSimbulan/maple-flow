import { lexicographicSortSchema } from "graphql";
import { Types, type Model } from "mongoose";
import { z } from "zod";
import { defaultListColor } from "../../lib/list-colors";
import { initialPositions, insertIndex, planInsert, positionsAfter } from "../../lib/position";
import { sortCards, type SortableCard } from "../../lib/card-sort";
import { PRIORITIES } from "../../lib/priority";
import { MAX_TAGS, sameTagName } from "../../lib/tags";
import { BOARD_TEMPLATES } from "../../lib/board-templates";
import { cardFileSchema, newTagsFor, normalizeCards } from "../../lib/card-file";
import {
  DEFAULT_WEEKDAY,
  guessDoneList,
  isTimeZone,
  nextWeekStart,
  weekOf,
} from "../../lib/weekly";
import {
  ActivityModel,
  BoardModel,
  CardModel,
  CommentModel,
  ListModel,
  UserModel,
  confirmedEmail,
  type BoardDoc,
  type CardDoc,
  type ListDoc,
  type TagDoc,
  type UserDoc,
} from "../db/models";
import { createBuilder } from "./builder";
import type { Context } from "./context";
import { badInput, forbidden, notFound, objectId, parse } from "./errors";
import { tagsOf } from "./tags";
import { defineWorkspaceSchema } from "./workspaces";
import { cardChanges, creationEntries, logActivity } from "./activity";
import { defineCommentSchema } from "./comments";
import { chosenSetup, defineTemplateSchema } from "./templates";
import { createBoardFrom } from "../db/templates";
import { deleteCardHistory, moveCardHistory } from "../db/cascade";
import { catchUpWeeks, refreshBoard, weekIsDue } from "../db/weekly";
import {
  boardAudienceIds,
  canOpenBoard,
  requireBoardAccess,
  requireBoardManager,
  requireCard,
  requireList,
  requireProject,
  requireUserId,
} from "./permissions";
import { enforceTokenScope } from "./token-scope";
import { defineTypes } from "./types";

const title = z.string().trim().min(1, "Title can't be empty").max(200);
const background = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Background must be a hex color");
const listColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Color must be a hex color");
const description = z.string().max(10_000);
const tagName = z.string().trim().min(1, "Tag name can't be empty").max(40);
const tagColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Color must be a hex color");
/** The most cards moveCardsToBoard takes at once (a full list, with room to spare). */
const MAX_MOVED_CARDS = 500;
const dueDate = z.union([z.iso.date(), z.iso.datetime({ offset: true })]).nullable();
const email = z.email().transform((e) => e.toLowerCase());

/** Card fields besides the title, shared by createCard and updateCard. All optional. */
const cardDetails = z.object({
  description: description.nullish(),
  tagIds: z.array(z.string()).max(MAX_TAGS).nullish(),
  dueDate: dueDate.optional(),
  priority: z.enum(PRIORITIES).nullable().optional(),
  assigneeIds: z.array(z.string()).nullish(),
});

/**
 * The fields to store for the given card details, after checking that tags belong to the
 * board and assignees can open it. Arguments left out are left out here too.
 */
async function cardDetailsSet(
  ctx: Context,
  boardId: Types.ObjectId,
  input: z.infer<typeof cardDetails>,
): Promise<Record<string, unknown>> {
  const $set: Record<string, unknown> = {};
  if (input.description != null) $set.description = input.description;
  if (input.tagIds || input.assigneeIds) {
    const board = (await ctx.loaders.boardById.load(boardId.toString()))!;
    if (input.tagIds) {
      const onBoard = new Set((await tagsOf(board)).map((tag) => tag._id.toString()));
      const unique = [...new Set(input.tagIds)];
      if (unique.some((id) => !onBoard.has(id))) {
        throw badInput("Tags must belong to the card's board");
      }
      $set.tagIds = unique;
    }
    if (input.assigneeIds) {
      const members = new Set(await boardAudienceIds(ctx, board));
      const unique = [...new Set(input.assigneeIds)];
      if (unique.some((id) => !members.has(id))) {
        throw badInput("Assignees must be members of the board");
      }
      $set.assigneeIds = unique;
    }
  }
  // An explicit null clears the due date or priority; leaving the argument out keeps it.
  if (input.dueDate !== undefined) {
    $set.dueDate = input.dueDate ? new Date(input.dueDate) : null;
  }
  if (input.priority !== undefined) $set.priority = input.priority;
  return $set;
}

/** What sortCards needs for each card: its fields plus comment counts and latest activity. */
async function sortableCards(cards: CardDoc[]): Promise<(SortableCard & { doc: CardDoc })[]> {
  const cardIds = cards.map((c) => c._id);
  type Stats = { _id: Types.ObjectId; count: number; last: Date };
  const [comments, activity, arrivals] = await Promise.all([
    CommentModel.aggregate<Stats>([
      { $match: { cardId: { $in: cardIds } } },
      { $group: { _id: "$cardId", count: { $sum: 1 }, last: { $max: "$createdAt" } } },
    ]),
    // Not the weekly refresh's entries (no actor): carrying a card over isn't an edit.
    ActivityModel.aggregate<Stats>([
      { $match: { cardId: { $in: cardIds }, actorId: { $ne: null } } },
      { $group: { _id: "$cardId", count: { $sum: 1 }, last: { $max: "$createdAt" } } },
    ]),
    // Entering a list is always logged (created in it, moved to it, restored to it), so the
    // latest such entry is when the card arrived in the list it's in now.
    ActivityModel.aggregate<Stats>([
      { $match: { cardId: { $in: cardIds }, kind: { $in: ["CREATED", "MOVED", "RESTORED"] } } },
      { $group: { _id: "$cardId", count: { $sum: 1 }, last: { $max: "$createdAt" } } },
    ]),
  ]);
  const byCard = (stats: Stats[]) => new Map(stats.map((s) => [s._id.toString(), s]));
  const commentStats = byCard(comments);
  const activityStats = byCard(activity);
  const arrivalStats = byCard(arrivals);
  return cards.map((doc) => {
    const id = doc._id.toString();
    const times = [doc.createdAt, commentStats.get(id)?.last, activityStats.get(id)?.last];
    return {
      doc,
      title: doc.title,
      priority: doc.priority ?? null,
      createdAt: doc.createdAt,
      // Editing, moving to another list or commenting; not dragging within a list.
      lastUpdated: new Date(Math.max(...times.map((t) => t?.getTime() ?? 0))),
      // Cards from before the activity log have no entries: their creation time.
      addedToList: arrivalStats.get(id)?.last ?? doc.createdAt,
      dueDate: doc.dueDate ?? null,
      commentCount: commentStats.get(id)?.count ?? 0,
      assigneeCount: doc.assigneeIds.length,
    };
  });
}

/** Fresh board doc, replacing whatever the loader cached earlier in this request. */
async function reloadBoard(ctx: Context, boardId: string | Types.ObjectId): Promise<BoardDoc> {
  const id = boardId.toString();
  const board = await BoardModel.findById(id).lean<BoardDoc>();
  if (!board) throw notFound("Board");
  ctx.loaders.boardById.clear(id).prime(id, board);
  ctx.loaders.listsByBoard.clear(id);
  return board;
}

type PositionedDoc = { _id: Types.ObjectId; position: string };

/**
 * Position for an item moving into the group matched by `filter`, between
 * `beforeId` (directly above) and `afterId` (directly below).
 */
async function positionIn(
  model: Model<ListDoc> | Model<CardDoc>,
  filter: Record<string, unknown>,
  movingId: Types.ObjectId | null,
  beforeId?: string | null,
  afterId?: string | null,
): Promise<string> {
  const m = model as unknown as Model<PositionedDoc>;
  const query: Record<string, unknown> = { ...filter, archived: false };
  if (movingId) query._id = { $ne: movingId };
  const docs = await m.find(query).sort({ position: 1 }).select({ position: 1 }).lean();
  const siblings = docs.map((d) => ({ id: d._id.toString(), position: d.position }));
  const index = insertIndex(siblings, beforeId, afterId);
  if (index === -1) throw badInput("beforeId/afterId must be items in the target group");
  const plan = planInsert(siblings, index);
  if (plan.rebalance.length > 0) {
    await m.bulkWrite(
      plan.rebalance.map((r) => ({
        updateOne: { filter: { _id: r.id }, update: { $set: { position: r.position } } },
      })),
    );
  }
  return plan.position;
}

/** Builds the whole schema on a fresh builder (see createBuilder for why). */
export function buildSchema() {
  const parts = createBuilder();
  const {
    builder,
    UserRef,
    BoardRef,
    ListRef,
    CardRef,
    MoveCardPayloadRef,
    MoveCardsPayloadRef,
    MoveCardsToBoardPayloadRef,
    RestoreCardPayloadRef,
    RestoreListPayloadRef,
    ImportCardsPayloadRef,
    DeleteCardPayloadRef,
    DeleteListPayloadRef,
    PriorityEnum,
    CardSortEnum,
  } = parts;
  defineTypes(parts);
  defineWorkspaceSchema(parts);
  defineCommentSchema(parts);
  defineTemplateSchema(parts);

  // One card of an imported file (see src/lib/card-file.ts).
  const ImportTagInput = builder.inputType("ImportTagInput", {
    fields: (t) => ({
      name: t.string({ required: true }),
      color: t.string({ description: "Hex color for the tag if the board doesn't have it yet." }),
    }),
  });
  const ImportCardInput = builder.inputType("ImportCardInput", {
    fields: (t) => ({
      title: t.string({ required: true }),
      description: t.string(),
      tags: t.field({
        type: [ImportTagInput],
        description: "Tags by name; the board gets the ones it doesn't have.",
      }),
      priority: t.field({ type: PriorityEnum }),
      dueDate: t.string({ description: "A calendar date, YYYY-MM-DD." }),
    }),
  });

  builder.queryType({
    fields: (t) => ({
      me: t.field({
        type: UserRef,
        nullable: true,
        resolve: (_root, _args, ctx) => (ctx.userId ? ctx.loaders.userById.load(ctx.userId) : null),
      }),
      board: t.field({
        type: BoardRef,
        nullable: true,
        args: { id: t.arg.id({ required: true }) },
        resolve: async (_root, { id }, ctx) => {
          const board = await requireBoardAccess(ctx, id).catch(() => null);
          if (!board || !weekIsDue(board)) return board;
          // A weekly board whose next week is due (or a past week whose 30 days are up).
          await catchUpWeeks({ _id: board._id });
          return reloadBoard(ctx, board._id);
        },
      }),
    }),
  });

  builder.mutationType({
    fields: (t) => ({
      // ---- Boards ----
      createBoard: t.field({
        type: BoardRef,
        description:
          "Create a board in a project. Its lists and tags come from one of builtInTemplate, " +
          "savedTemplateId or copyFromBoardId (default: the built-in Software template: To do, " +
          "Doing and Done). `background` overrides the template's.",
        args: {
          projectId: t.arg.id({ required: true }),
          title: t.arg.string({ required: true }),
          background: t.arg.string(),
          builtInTemplate: t.arg.string({
            description: `A built-in template's key: ${BOARD_TEMPLATES.map((b) => b.key).join(", ")}.`,
          }),
          savedTemplateId: t.arg.id({
            description: "A template saved in the project's workspace (Project.boardTemplates).",
          }),
          copyFromBoardId: t.arg.id({
            description:
              "A board the viewer can open, whose background, lists and tags (not cards) to copy.",
          }),
        },
        resolve: async (_root, args, ctx) => {
          const userId = requireUserId(ctx);
          const { project, org } = await requireProject(ctx, args.projectId);
          const input = parse(z.object({ title, background: background.nullish() }), args);
          const setup = await chosenSetup(ctx, org, args);
          const board = await createBoardFrom(project._id, userId, input.title, {
            ...setup,
            background: input.background ?? setup.background,
          });
          ctx.loaders.boardsByProject.clear(project._id.toString());
          return reloadBoard(ctx, board._id);
        },
      }),
      updateBoard: t.field({
        type: BoardRef,
        args: {
          id: t.arg.id({ required: true }),
          title: t.arg.string(),
          background: t.arg.string(),
          showViewers: t.arg.boolean({
            description: "Show Viewers: whether people on the board see who else is on it.",
          }),
        },
        resolve: async (_root, args, ctx) => {
          await requireBoardAccess(ctx, args.id);
          const input = parse(
            z.object({
              title: title.nullish(),
              background: background.nullish(),
              showViewers: z.boolean().nullish(),
            }),
            args,
          );
          const $set: Record<string, unknown> = {};
          if (input.title) $set.title = input.title;
          if (input.background) $set.background = input.background;
          if (input.showViewers != null) $set.showViewers = input.showViewers;
          await BoardModel.updateOne({ _id: args.id }, { $set });
          return reloadBoard(ctx, args.id);
        },
      }),
      deleteBoard: t.id({
        args: { id: t.arg.id({ required: true }) },
        resolve: async (_root, { id }, ctx) => {
          await requireBoardManager(ctx, id);
          await Promise.all([
            CommentModel.deleteMany({ boardId: id }),
            ActivityModel.deleteMany({ boardId: id }),
            CardModel.deleteMany({ boardId: id }),
            ListModel.deleteMany({ boardId: id }),
            BoardModel.deleteOne({ _id: id }),
          ]);
          return id;
        },
      }),
      setWeeklyRefresh: t.field({
        type: BoardRef,
        description:
          "Turn a board's weekly refresh on or off, or change its start day. On its start day " +
          "(12:00 AM in `timeZone`) a new board takes over with the cards that aren't in a Done " +
          "list, and this one becomes a past week. Turning it on marks a Done list if none is.",
        args: {
          boardId: t.arg.id({ required: true }),
          enabled: t.arg.boolean({ required: true }),
          weekday: t.arg.int({ description: "0 = Sunday … 6 = Saturday. Default Monday." }),
          timeZone: t.arg.string({ description: "IANA time zone, required to turn it on." }),
        },
        resolve: async (_root, args, ctx) => {
          const userId = requireUserId(ctx);
          const board = await requireBoardAccess(ctx, args.boardId);
          if (board.endedAt || board.archivedAt) {
            throw badInput("Only the newest week of a board can refresh weekly");
          }
          if (!args.enabled) {
            await BoardModel.updateOne(
              { _id: board._id },
              { $unset: { weekly: 1, weekOf: 1 } },
              { timestamps: false },
            );
            return reloadBoard(ctx, board._id);
          }
          const input = parse(
            z.object({
              weekday: z.number().int().min(0).max(6),
              timeZone: z.string().refine(isTimeZone, "Unknown time zone"),
            }),
            { weekday: args.weekday ?? DEFAULT_WEEKDAY, timeZone: args.timeZone ?? "" },
          );
          const same =
            board.weekly?.weekday === input.weekday && board.weekly.timeZone === input.timeZone;
          if (!same) {
            const now = new Date();
            await BoardModel.updateOne(
              { _id: board._id },
              {
                $set: {
                  weekly: {
                    weekday: input.weekday,
                    timeZone: input.timeZone,
                    nextRefreshAt: nextWeekStart(now, input.weekday, input.timeZone).startsAt,
                    setById: userId,
                  },
                  weekOf: weekOf(now, input.weekday, input.timeZone),
                  seriesId: board.seriesId ?? board._id,
                },
              },
              { timestamps: false },
            );
          }
          const lists = await ctx.loaders.listsByBoard.load(board._id.toString());
          if (!lists.some((l) => l.done)) {
            const guess = guessDoneList(lists);
            if (guess) await ListModel.updateOne({ _id: guess._id }, { $set: { done: true } });
          }
          return reloadBoard(ctx, board._id);
        },
      }),
      startNextWeek: t.field({
        type: BoardRef,
        description:
          "Start a weekly board's next week now instead of on its start day. It counts as that " +
          "week's refresh. Returns the new board.",
        args: { boardId: t.arg.id({ required: true }) },
        resolve: async (_root, args, ctx) => {
          const board = await requireBoardAccess(ctx, args.boardId);
          if (!board.weekly) throw badInput("Turn on Weekly Refresh first");
          const newId = await refreshBoard(board._id, new Date(), { early: true });
          if (!newId) throw badInput("The next week is already starting. Try again in a moment.");
          if (board.projectId) ctx.loaders.boardsByProject.clear(board.projectId.toString());
          await reloadBoard(ctx, board._id);
          return reloadBoard(ctx, newId);
        },
      }),
      restoreBoard: t.field({
        type: BoardRef,
        description: "Un-archive a board. A restored past week isn't archived again on its own.",
        args: { boardId: t.arg.id({ required: true }) },
        resolve: async (_root, args, ctx) => {
          const board = await requireBoardAccess(ctx, args.boardId);
          await BoardModel.updateOne(
            { _id: board._id },
            { $unset: { archivedAt: 1, autoArchiveAt: 1 } },
            { timestamps: false },
          );
          if (board.projectId) ctx.loaders.boardsByProject.clear(board.projectId.toString());
          return reloadBoard(ctx, board._id);
        },
      }),
      addBoardMember: t.field({
        type: BoardRef,
        args: { boardId: t.arg.id({ required: true }), email: t.arg.string({ required: true }) },
        resolve: async (_root, args, ctx) => {
          const board = await requireBoardAccess(ctx, args.boardId);
          const input = parse(z.object({ email }), args);
          const user = await UserModel.findOne(confirmedEmail(input.email)).lean<UserDoc>();
          if (!user) throw badInput("No one with that email has signed in to Maple Flow yet");
          if (await canOpenBoard(ctx, board, user._id.toString())) {
            throw badInput(`${input.email} can already open this board`);
          }
          await BoardModel.updateOne({ _id: args.boardId }, { $addToSet: { memberIds: user._id } });
          return reloadBoard(ctx, args.boardId);
        },
      }),
      removeBoardMember: t.field({
        type: BoardRef,
        args: { boardId: t.arg.id({ required: true }), userId: t.arg.id({ required: true }) },
        resolve: async (_root, args, ctx) => {
          const board = await requireBoardManager(ctx, args.boardId);
          const userId = objectId(args.userId, "User");
          if (board.ownerId.equals(userId)) throw forbidden("The board's creator can't be removed");
          await BoardModel.updateOne({ _id: board._id }, { $pull: { memberIds: userId } });
          const fresh = await reloadBoard(ctx, board._id);
          // Workspace members keep access, so only unassign people who actually lost it.
          if (!(await canOpenBoard(ctx, fresh, args.userId))) {
            await CardModel.updateMany({ boardId: board._id }, { $pull: { assigneeIds: userId } });
          }
          return fresh;
        },
      }),

      // ---- Tags ----
      createTag: t.field({
        type: BoardRef,
        description: "Add a tag to the board's list of tags. Names are unique per board.",
        args: {
          boardId: t.arg.id({ required: true }),
          name: t.arg.string({ required: true }),
          color: t.arg.string({ required: true }),
        },
        resolve: async (_root, args, ctx) => {
          const board = await requireBoardAccess(ctx, args.boardId);
          const input = parse(z.object({ name: tagName, color: tagColor }), args);
          const tags = await tagsOf(board);
          if (tags.length >= MAX_TAGS) throw badInput(`A board can have up to ${MAX_TAGS} tags`);
          if (tags.some((tag) => sameTagName(tag.name, input.name))) {
            throw badInput(`There's already a tag called “${input.name}”`);
          }
          await BoardModel.updateOne({ _id: board._id }, { $push: { tags: input } });
          return reloadBoard(ctx, board._id);
        },
      }),
      updateTag: t.field({
        type: BoardRef,
        args: {
          boardId: t.arg.id({ required: true }),
          tagId: t.arg.id({ required: true }),
          name: t.arg.string(),
          color: t.arg.string(),
        },
        resolve: async (_root, args, ctx) => {
          const board = await requireBoardAccess(ctx, args.boardId);
          const input = parse(
            z.object({ name: tagName.nullish(), color: tagColor.nullish() }),
            args,
          );
          const tags = await tagsOf(board);
          const tag = tags.find((x) => x._id.toString() === args.tagId);
          if (!tag) throw notFound("Tag");
          if (input.name && tags.some((x) => x !== tag && sameTagName(x.name, input.name!))) {
            throw badInput(`There's already a tag called “${input.name}”`);
          }
          const $set: Record<string, unknown> = {};
          if (input.name) $set["tags.$.name"] = input.name;
          if (input.color) $set["tags.$.color"] = input.color;
          await BoardModel.updateOne({ _id: board._id, "tags._id": tag._id }, { $set });
          return reloadBoard(ctx, board._id);
        },
      }),
      deleteTag: t.field({
        type: BoardRef,
        description: "Remove a tag from the board and from every card that has it.",
        args: { boardId: t.arg.id({ required: true }), tagId: t.arg.id({ required: true }) },
        resolve: async (_root, args, ctx) => {
          const board = await requireBoardAccess(ctx, args.boardId);
          const tag = (await tagsOf(board)).find((x) => x._id.toString() === args.tagId);
          if (!tag) throw notFound("Tag");
          await BoardModel.updateOne({ _id: board._id }, { $pull: { tags: { _id: tag._id } } });
          await CardModel.updateMany({ boardId: board._id }, { $pull: { tagIds: tag._id } });
          return reloadBoard(ctx, board._id);
        },
      }),

      // ---- Lists ----
      createList: t.field({
        type: BoardRef,
        description:
          "Add a list at the end of the board. Without `color` it gets the next default " +
          "color for its place (the board's first list blue, the second green, and so on).",
        args: {
          boardId: t.arg.id({ required: true }),
          title: t.arg.string({ required: true }),
          color: t.arg.string(),
        },
        resolve: async (_root, args, ctx) => {
          const board = await requireBoardAccess(ctx, args.boardId);
          const input = parse(z.object({ title, color: listColor.nullish() }), args);
          const position = await positionIn(ListModel, { boardId: board._id }, null);
          const color =
            input.color ??
            defaultListColor(
              await ListModel.countDocuments({ boardId: board._id, archived: false }),
            );
          await ListModel.create({ boardId: board._id, title: input.title, position, color });
          return reloadBoard(ctx, board._id);
        },
      }),
      renameList: t.field({
        type: ListRef,
        args: { id: t.arg.id({ required: true }), title: t.arg.string({ required: true }) },
        resolve: async (_root, args, ctx) => {
          const list = await requireList(ctx, args.id);
          const input = parse(z.object({ title }), args);
          return (await ListModel.findByIdAndUpdate(
            list._id,
            { $set: { title: input.title } },
            { returnDocument: "after" },
          ).lean<ListDoc>())!;
        },
      }),
      updateListColor: t.field({
        type: ListRef,
        args: { id: t.arg.id({ required: true }), color: t.arg.string({ required: true }) },
        resolve: async (_root, args, ctx) => {
          const list = await requireList(ctx, args.id);
          const input = parse(z.object({ color: listColor }), args);
          return (await ListModel.findByIdAndUpdate(
            list._id,
            { $set: { color: input.color } },
            { returnDocument: "after" },
          ).lean<ListDoc>())!;
        },
      }),
      moveList: t.field({
        type: BoardRef,
        args: { id: t.arg.id({ required: true }), beforeId: t.arg.id(), afterId: t.arg.id() },
        resolve: async (_root, args, ctx) => {
          const list = await requireList(ctx, args.id);
          const position = await positionIn(
            ListModel,
            { boardId: list.boardId },
            list._id,
            args.beforeId,
            args.afterId,
          );
          await ListModel.updateOne({ _id: list._id }, { $set: { position } });
          return reloadBoard(ctx, list.boardId);
        },
      }),
      sortList: t.field({
        type: ListRef,
        description:
          "Reorder a list's active cards once, for everyone. Cards can still be dragged " +
          "afterwards. Not recorded in the cards' activity, like other reordering.",
        args: {
          id: t.arg.id({ required: true }),
          by: t.arg({ type: CardSortEnum, required: true }),
        },
        resolve: async (_root, args, ctx) => {
          const list = await requireList(ctx, args.id);
          const cards = await CardModel.find({ listId: list._id, archived: false }).lean<
            CardDoc[]
          >();
          const sorted = sortCards(await sortableCards(cards), args.by);
          const positions = initialPositions(sorted.length);
          if (sorted.length > 0) {
            await CardModel.bulkWrite(
              sorted.map((c, i) => ({
                updateOne: {
                  filter: { _id: c.doc._id },
                  update: { $set: { position: positions[i] } },
                },
              })),
            );
          }
          ctx.loaders.cardsByList.clear(list._id.toString());
          return list;
        },
      }),
      setListDone: t.field({
        type: BoardRef,
        description:
          "Mark a list as Done (its cards are finished, and a weekly refresh leaves them behind) " +
          "or unmark it. Several lists can be Done.",
        args: { id: t.arg.id({ required: true }), done: t.arg.boolean({ required: true }) },
        resolve: async (_root, args, ctx) => {
          const list = await requireList(ctx, args.id);
          await ListModel.updateOne({ _id: list._id }, { $set: { done: args.done } });
          return reloadBoard(ctx, list.boardId);
        },
      }),
      archiveList: t.field({
        type: BoardRef,
        args: { id: t.arg.id({ required: true }) },
        resolve: async (_root, { id }, ctx) => {
          const list = await requireList(ctx, id);
          await ListModel.updateOne({ _id: list._id }, { $set: { archived: true } });
          return reloadBoard(ctx, list.boardId);
        },
      }),
      deleteList: t.field({
        type: DeleteListPayloadRef,
        description:
          "Permanently delete a list (active or archived) and every card in it, " +
          "including archived ones. Can't be undone.",
        args: { id: t.arg.id({ required: true }) },
        resolve: async (_root, { id }, ctx) => {
          const list = await requireList(ctx, id, { archived: "any" });
          const cards = await CardModel.find({ listId: list._id })
            .select({ _id: 1 })
            .lean<{ _id: Types.ObjectId }[]>();
          await deleteCardHistory(cards.map((c) => c._id));
          await CardModel.deleteMany({ listId: list._id });
          await ListModel.deleteOne({ _id: list._id });
          return { deletedId: id, board: await reloadBoard(ctx, list.boardId) };
        },
      }),
      deleteCard: t.field({
        type: DeleteCardPayloadRef,
        description: "Permanently delete a card (active or archived). Can't be undone.",
        args: { id: t.arg.id({ required: true }) },
        resolve: async (_root, { id }, ctx) => {
          const card = await requireCard(ctx, id, { archived: "any" });
          await deleteCardHistory([card._id]);
          await CardModel.deleteOne({ _id: card._id });
          const list = (await ListModel.findById(card.listId).lean<ListDoc>())!;
          return { deletedId: id, list, board: await reloadBoard(ctx, card.boardId) };
        },
      }),
      restoreList: t.field({
        type: RestoreListPayloadRef,
        description:
          "Un-archive a list, with the cards it had, at the end of the board's lists. " +
          "Cards archived on their own stay archived.",
        args: { id: t.arg.id({ required: true }) },
        resolve: async (_root, { id }, ctx) => {
          const list = await requireList(ctx, id, { archived: true });
          const position = await positionIn(ListModel, { boardId: list.boardId }, null);
          const color =
            list.color ??
            defaultListColor(
              await ListModel.countDocuments({ boardId: list.boardId, archived: false }),
            );
          const restored = (await ListModel.findByIdAndUpdate(
            list._id,
            { $set: { archived: false, position, color } },
            { returnDocument: "after" },
          ).lean<ListDoc>())!;
          return { list: restored, board: await reloadBoard(ctx, list.boardId) };
        },
      }),

      // ---- Cards ----
      createCard: t.field({
        type: ListRef,
        description:
          "Add a card at the bottom of a list. The details are optional and checked like " +
          "updateCard's.",
        args: {
          listId: t.arg.id({ required: true }),
          title: t.arg.string({ required: true }),
          description: t.arg.string(),
          tagIds: t.arg.idList(),
          dueDate: t.arg.string(),
          priority: t.arg({ type: PriorityEnum }),
          assigneeIds: t.arg.idList(),
        },
        resolve: async (_root, args, ctx) => {
          const list = await requireList(ctx, args.listId);
          const input = parse(cardDetails.extend({ title }), args);
          const details = await cardDetailsSet(ctx, list.boardId, input);
          const position = await positionIn(CardModel, { listId: list._id }, null);
          const card = await CardModel.create({
            ...details,
            boardId: list.boardId,
            listId: list._id,
            title: input.title,
            position,
          });
          const board = (await ctx.loaders.boardById.load(list.boardId.toString()))!;
          await logActivity(ctx, card, creationEntries(list.title, details, await tagsOf(board)));
          return list;
        },
      }),
      importCards: t.field({
        type: ImportCardsPayloadRef,
        description:
          "Add cards from an imported file at the bottom of a list, in the file's order. Tags " +
          "match the board's by name; the board gets the names it doesn't have (while there's " +
          "room), in the file's color or the next unused one.",
        args: {
          listId: t.arg.id({ required: true }),
          cards: t.arg({ type: [ImportCardInput], required: true }),
        },
        resolve: async (_root, args, ctx) => {
          const list = await requireList(ctx, args.listId);
          const cards = normalizeCards(parse(cardFileSchema, args.cards));
          const board = (await ctx.loaders.boardById.load(list.boardId.toString()))!;
          const tags = [...(await tagsOf(board))];
          const addedTags: TagDoc[] = newTagsFor(tags, cards).added.map((tag) => ({
            _id: new Types.ObjectId(),
            ...tag,
          }));
          if (addedTags.length > 0) {
            await BoardModel.updateOne(
              { _id: board._id },
              { $push: { tags: { $each: addedTags } } },
            );
            tags.push(...addedTags);
          }
          const last = await CardModel.findOne({ listId: list._id, archived: false })
            .sort({ position: -1 })
            .select({ position: 1 })
            .lean<{ position: string }>();
          const positions = positionsAfter(last?.position ?? null, cards.length);
          const docs = cards.map((c, i) => {
            const tagIds = (c.tags ?? []).flatMap(({ name }) => {
              const tag = tags.find((t) => sameTagName(t.name, name));
              return tag ? [tag._id] : [];
            });
            const details: Record<string, unknown> = {
              ...(c.description ? { description: c.description } : {}),
              ...(tagIds.length ? { tagIds: [...new Set(tagIds.map(String))] } : {}),
              ...(c.priority ? { priority: c.priority } : {}),
              ...(c.dueDate ? { dueDate: new Date(c.dueDate) } : {}),
            };
            return { details, title: c.title, position: positions[i] };
          });
          const created = await CardModel.insertMany(
            docs.map((d) => ({
              ...d.details,
              title: d.title,
              position: d.position,
              boardId: list.boardId,
              listId: list._id,
            })),
          );
          for (const [i, card] of created.entries()) {
            await logActivity(ctx, card, creationEntries(list.title, docs[i].details, tags));
          }
          ctx.loaders.cardsByList.clear(list._id.toString());
          // Fresh board, so the cards' tags and the board's tag list include the added ones.
          return { list, board: await reloadBoard(ctx, board._id) };
        },
      }),
      updateCard: t.field({
        type: CardRef,
        args: {
          id: t.arg.id({ required: true }),
          title: t.arg.string(),
          description: t.arg.string(),
          tagIds: t.arg.idList(),
          dueDate: t.arg.string(),
          priority: t.arg({ type: PriorityEnum }),
          assigneeIds: t.arg.idList(),
        },
        resolve: async (_root, args, ctx) => {
          const card = await requireCard(ctx, args.id);
          const input = parse(cardDetails.extend({ title: title.nullish() }), args);
          const $set = await cardDetailsSet(ctx, card.boardId, input);
          if (input.title) $set.title = input.title;
          const board = (await ctx.loaders.boardById.load(card.boardId.toString()))!;
          await logActivity(ctx, card, cardChanges(card, $set, await tagsOf(board)));
          return (await CardModel.findByIdAndUpdate(
            card._id,
            { $set },
            {
              returnDocument: "after",
            },
          ).lean<CardDoc>())!;
        },
      }),
      moveCard: t.field({
        type: MoveCardPayloadRef,
        args: {
          id: t.arg.id({ required: true }),
          toListId: t.arg.id({ required: true }),
          beforeId: t.arg.id(),
          afterId: t.arg.id(),
        },
        resolve: async (_root, args, ctx) => {
          const card = await requireCard(ctx, args.id);
          const fromList = (await ListModel.findById(card.listId).lean<ListDoc>())!;
          const toList = await requireList(ctx, args.toListId);
          if (!toList.boardId.equals(card.boardId))
            throw badInput("Cards can't move between boards");
          const position = await positionIn(
            CardModel,
            { listId: toList._id },
            card._id,
            args.beforeId,
            args.afterId,
          );
          const moved = (await CardModel.findByIdAndUpdate(
            card._id,
            { $set: { listId: toList._id, position } },
            { returnDocument: "after" },
          ).lean<CardDoc>())!;
          // Reordering within a list isn't recorded, only moves to another list.
          if (!fromList._id.equals(toList._id)) {
            await logActivity(ctx, card, [
              { kind: "MOVED", from: fromList.title, to: toList.title },
            ]);
          }
          return { card: moved, fromList, toList };
        },
      }),
      moveAllCards: t.field({
        type: MoveCardsPayloadRef,
        description:
          "Move every active card in a list to the bottom of another list on the same board, " +
          "keeping their order. Each card's activity records the move.",
        args: {
          fromListId: t.arg.id({ required: true }),
          toListId: t.arg.id({ required: true }),
        },
        resolve: async (_root, args, ctx) => {
          const fromList = await requireList(ctx, args.fromListId);
          const toList = await requireList(ctx, args.toListId);
          if (!toList.boardId.equals(fromList.boardId))
            throw badInput("Cards can't move between boards");
          if (toList._id.equals(fromList._id)) throw badInput("Choose a different list");
          const cards = await CardModel.find({ listId: fromList._id, archived: false })
            .sort({ position: 1 })
            .lean<CardDoc[]>();
          if (cards.length > 0) {
            const last = await CardModel.findOne({ listId: toList._id, archived: false })
              .sort({ position: -1 })
              .select({ position: 1 })
              .lean<{ position: string }>();
            const positions = positionsAfter(last?.position ?? null, cards.length);
            await CardModel.bulkWrite(
              cards.map((c, i) => ({
                updateOne: {
                  filter: { _id: c._id },
                  update: { $set: { listId: toList._id, position: positions[i] } },
                },
              })),
            );
            for (const card of cards) {
              await logActivity(ctx, card, [
                { kind: "MOVED", from: fromList.title, to: toList.title },
              ]);
            }
          }
          ctx.loaders.cardsByList.clear(fromList._id.toString());
          ctx.loaders.cardsByList.clear(toList._id.toString());
          return { fromList, toList, moved: cards.length };
        },
      }),
      moveCardsToBoard: t.field({
        type: MoveCardsToBoardPayloadRef,
        description:
          "Move active cards from one board to the bottom of a list on another board, keeping " +
          "their order on the board they leave. Give `toListId`, or `toBoardId` and " +
          "`newListTitle` to add a list at the end of that board first (with the color and " +
          "Done mark of the cards' list when they all come from one). " +
          "Tags go by name: ones the other board lacks are " +
          "added to it. Assignees who can't open it are unassigned. Comments and activity go " +
          "with the cards.",
        args: {
          cardIds: t.arg.idList({ required: true }),
          toListId: t.arg.id(),
          toBoardId: t.arg.id(),
          newListTitle: t.arg.string(),
        },
        resolve: async (_root, args, ctx) => {
          const ids = [...new Set(args.cardIds)];
          if (ids.length === 0) throw badInput("Choose at least one card");
          if (ids.length > MAX_MOVED_CARDS) {
            throw badInput(`Move up to ${MAX_MOVED_CARDS} cards at a time`);
          }
          const cards = await CardModel.find({
            _id: { $in: ids.map((id) => objectId(id, "Card")) },
            archived: false,
          }).lean<CardDoc[]>();
          if (cards.length !== ids.length) throw notFound("Card");
          const fromBoardId = cards[0].boardId;
          if (cards.some((c) => !c.boardId.equals(fromBoardId))) {
            throw badInput("Cards must all be on the same board");
          }
          const fromBoard = await requireBoardAccess(ctx, fromBoardId.toString()).catch(() => {
            throw notFound("Card");
          });
          let toList: ListDoc | null = null;
          let toBoard: BoardDoc;
          if (args.toListId) {
            toList = await requireList(ctx, args.toListId);
            toBoard = (await ctx.loaders.boardById.load(toList.boardId.toString()))!;
          } else if (args.toBoardId && args.newListTitle != null) {
            toBoard = await requireBoardAccess(ctx, args.toBoardId);
          } else {
            throw badInput("Choose a list, or a board and a title for a new list");
          }
          if (toBoard._id.equals(fromBoardId)) {
            throw badInput("Those cards are already on this board");
          }
          if (toBoard.archivedAt) throw badInput("Restore that board before moving cards to it");
          const newListTitle = toList
            ? null
            : parse(z.object({ title }), { title: args.newListTitle }).title;

          // In board order: by list, then by place in the list.
          const fromLists = await ListModel.find({ boardId: fromBoardId })
            .sort({ position: 1 })
            .lean<ListDoc[]>();
          const listIndex = new Map(fromLists.map((l, i) => [l._id.toString(), i]));
          const listTitle = new Map(fromLists.map((l) => [l._id.toString(), l.title]));
          cards.sort(
            (a, b) =>
              listIndex.get(a.listId.toString())! - listIndex.get(b.listId.toString())! ||
              (a.position < b.position ? -1 : a.position > b.position ? 1 : 0),
          );

          if (!toList) {
            // Cards from a single list bring its color and Done mark to the new one.
            const sourceIds = new Set(cards.map((c) => c.listId.toString()));
            const source =
              sourceIds.size === 1 ? fromLists.find((l) => sourceIds.has(l._id.toString())) : null;
            const position = await positionIn(ListModel, { boardId: toBoard._id }, null);
            const color =
              source?.color ??
              defaultListColor(
                await ListModel.countDocuments({ boardId: toBoard._id, archived: false }),
              );
            const created = await ListModel.create({
              boardId: toBoard._id,
              title: newListTitle!,
              position,
              color,
              ...(source?.done ? { done: true } : {}),
            });
            toList = created.toObject() as ListDoc;
          }

          // Tags by name; the other board gets the ones it doesn't have (while there's room).
          const fromTags = await tagsOf(fromBoard);
          const toTags = [...(await tagsOf(toBoard))];
          const tagFor = new Map<string, Types.ObjectId>();
          const addedTags: TagDoc[] = [];
          for (const id of new Set(cards.flatMap((c) => (c.tagIds ?? []).map(String)))) {
            const tag = fromTags.find((t) => t._id.toString() === id);
            if (!tag) continue;
            const match = toTags.find((t) => sameTagName(t.name, tag.name));
            if (match) tagFor.set(id, match._id);
            else if (toTags.length < MAX_TAGS) {
              const copy = { _id: new Types.ObjectId(), name: tag.name, color: tag.color };
              toTags.push(copy);
              addedTags.push(copy);
              tagFor.set(id, copy._id);
            }
          }
          if (addedTags.length > 0) {
            await BoardModel.updateOne(
              { _id: toBoard._id },
              { $push: { tags: { $each: addedTags } } },
            );
          }

          const audience = new Set(await boardAudienceIds(ctx, toBoard));
          const last = await CardModel.findOne({ listId: toList._id, archived: false })
            .sort({ position: -1 })
            .select({ position: 1 })
            .lean<{ position: string }>();
          const positions = positionsAfter(last?.position ?? null, cards.length);
          const cardIds = cards.map((c) => c._id);
          // History first, so it never points at a board its card has left.
          await moveCardHistory(cardIds, toBoard._id);
          await CardModel.bulkWrite(
            cards.map((c, i) => ({
              updateOne: {
                filter: { _id: c._id },
                update: {
                  $set: {
                    boardId: toBoard._id,
                    listId: toList._id,
                    position: positions[i],
                    tagIds: (c.tagIds ?? []).flatMap((id) => tagFor.get(id.toString()) ?? []),
                    assigneeIds: c.assigneeIds.filter((id) => audience.has(id.toString())),
                  },
                },
              },
            })),
          );
          for (const card of cards) {
            await logActivity(ctx, { _id: card._id, boardId: toBoard._id }, [
              {
                kind: "MOVED",
                from: `${fromBoard.title} › ${listTitle.get(card.listId.toString())}`,
                to: `${toBoard.title} › ${toList.title}`,
              },
            ]);
          }

          for (const id of new Set([...cards.map((c) => c.listId.toString())])) {
            ctx.loaders.cardsByList.clear(id);
          }
          ctx.loaders.cardsByList.clear(toList._id.toString());
          return {
            fromBoard: await reloadBoard(ctx, fromBoardId),
            toBoard: await reloadBoard(ctx, toBoard._id),
            toList,
            moved: cards.length,
          };
        },
      }),
      archiveCard: t.field({
        type: ListRef,
        args: { id: t.arg.id({ required: true }) },
        resolve: async (_root, { id }, ctx) => {
          const card = await requireCard(ctx, id);
          await CardModel.updateOne({ _id: card._id }, { $set: { archived: true } });
          await logActivity(ctx, card, [{ kind: "ARCHIVED" }]);
          return (await ListModel.findById(card.listId).lean<ListDoc>())!;
        },
      }),
      restoreCard: t.field({
        type: RestoreCardPayloadRef,
        description:
          "Un-archive a card, at the bottom of its original list or of `listId` if given. " +
          "If the original list is archived too, `listId` is required.",
        args: { id: t.arg.id({ required: true }), listId: t.arg.id() },
        resolve: async (_root, args, ctx) => {
          const card = await requireCard(ctx, args.id, { archived: true });
          const list = await ListModel.findOne({
            _id: objectId(args.listId ?? card.listId.toString(), "List"),
            archived: false,
          }).lean<ListDoc>();
          if (!list) {
            if (args.listId) throw notFound("List");
            throw badInput("This card's list is archived. Choose another list to restore it to.");
          }
          if (!list.boardId.equals(card.boardId)) throw badInput("Cards can't move between boards");
          const position = await positionIn(CardModel, { listId: list._id }, null);
          const restored = (await CardModel.findByIdAndUpdate(
            card._id,
            { $set: { archived: false, listId: list._id, position } },
            { returnDocument: "after" },
          ).lean<CardDoc>())!;
          await logActivity(ctx, card, [{ kind: "RESTORED", to: list.title }]);
          return { card: restored, list, board: await reloadBoard(ctx, card.boardId) };
        },
      }),
    }),
  });

  // Scoped API tokens only see their project or board, however a query reaches it.
  return enforceTokenScope(lexicographicSortSchema(builder.toSchema()));
}

export const schema = buildSchema();
