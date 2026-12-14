import { Types } from "mongoose";
import { z } from "zod";
import { deleteProjects } from "../db/cascade";
import { PRIORITIES, countByPriority } from "../../lib/priority";
import { WORKSPACE_TEMPLATES } from "../../lib/board-templates";
import {
  ActivityModel,
  BoardModel,
  BoardTemplateModel,
  CardModel,
  CommentModel,
  ListModel,
  OrganizationModel,
  ProjectModel,
  UserModel,
  confirmedEmail,
  type BoardDoc,
  type ActivityDoc,
  type CardDoc,
  type CommentDoc,
  type ListDoc,
  type OrganizationDoc,
  type ProjectDoc,
  type UserDoc,
} from "../db/models";
import { createOrganization, joinDatesOf } from "../db/workspace";
import { catchUpWeeks, weekIsDue } from "../db/weekly";
import { isTimeZone } from "../../lib/weekly";
import type { SchemaParts } from "./builder";
import type { Context } from "./context";
import { lastActivityAt } from "./types";
import { badInput, forbidden, notFound, objectId, parse } from "./errors";
import {
  isOrgMember,
  requireBoardAccess,
  orgOfBoard,
  requireOrgMember,
  requireOrgOwner,
  requireProject,
  requireUserId,
} from "./permissions";

const name = z.string().trim().min(1, "Name can't be empty").max(100);
const email = z.email().transform((e) => e.toLowerCase());

/**
 * Every board the user can open that isn't archived: those in their workspaces' projects, plus
 * boards they're a guest on. Weekly boards are brought up to date first (see catchUpWeeks).
 */
async function boardsViewerCanOpen(userId: string): Promise<BoardDoc[]> {
  const orgIds = (
    await OrganizationModel.find({ memberIds: userId })
      .select({ _id: 1 })
      .lean<{ _id: Types.ObjectId }[]>()
  ).map((o) => o._id);
  const projectIds = (
    await ProjectModel.find({ orgId: { $in: orgIds } })
      .select({ _id: 1 })
      .lean<{ _id: Types.ObjectId }[]>()
  ).map((p) => p._id);
  const find = () =>
    BoardModel.find({
      $or: [{ projectId: { $in: projectIds } }, { memberIds: userId }],
    }).lean<BoardDoc[]>();
  const boards = await find();
  const due = boards.filter((b) => weekIsDue(b)).map((b) => b._id);
  if (due.length > 0 && (await catchUpWeeks({ _id: { $in: due } }))) {
    return (await find()).filter((b) => !b.archivedAt);
  }
  return boards.filter((b) => !b.archivedAt);
}

/** Viewers of every board in these projects get a live update (members or access changed). */
async function markProjectBoards(ctx: Context, projectIds: Types.ObjectId[]) {
  const boards = await BoardModel.find({ projectId: { $in: projectIds } })
    .select({ _id: 1 })
    .lean<{ _id: Types.ObjectId }[]>();
  for (const b of boards) ctx.changedBoards.add(b._id.toString());
}

/** Every project id in the workspace. */
async function projectIdsOf(orgId: Types.ObjectId): Promise<Types.ObjectId[]> {
  return (
    await ProjectModel.find({ orgId }).select({ _id: 1 }).lean<{ _id: Types.ObjectId }[]>()
  ).map((p) => p._id);
}

/** Activity entries someone made: not the weekly refresh's (CARRIED_OVER, with no actor). */
const BY_SOMEONE = { actorId: { $ne: null } };

const MAX_ASSIGNED_CARDS = 50;

/**
 * Open cards on `boardIds` (not archived, in a list that isn't archived) that also match
 * `filter`, in no particular order.
 */
async function openCardsOn(
  boardIds: Types.ObjectId[],
  filter: Record<string, unknown> = {},
): Promise<CardDoc[]> {
  const cards = await CardModel.find({
    ...filter,
    archived: false,
    boardId: { $in: boardIds },
  }).lean<CardDoc[]>();
  const activeLists = new Set(
    (
      await ListModel.find({
        _id: { $in: [...new Set(cards.map((c) => c.listId.toString()))] },
        archived: false,
      })
        .select({ _id: 1 })
        .lean<Pick<ListDoc, "_id">[]>()
    ).map((l) => l._id.toString()),
  );
  return cards.filter((c) => activeLists.has(c.listId.toString()));
}
const DAY = 24 * 60 * 60 * 1000;

// assignedCards and assignedCardCount in one request share a single lookup.
const assignedCache = new WeakMap<Context, Promise<CardDoc[]>>();

/**
 * Every active card assigned to the viewer on boards they can open, not in archived lists,
 * in assignedCards order.
 */
function assignedCardsOf(ctx: Context): Promise<CardDoc[]> {
  let cached = assignedCache.get(ctx);
  if (!cached) {
    cached = (async () => {
      const userId = requireUserId(ctx);
      const boardIds = (await boardsViewerCanOpen(userId)).map((b) => b._id);
      return (await openCardsOn(boardIds, { assigneeIds: userId })).sort(compareAssigned);
    })();
    assignedCache.set(ctx, cached);
  }
  return cached;
}

/**
 * How many actions happened on each of the last `days` days in `timeZone` (oldest first,
 * including days with none): activity entries matching `activityMatch` plus comments matching
 * `commentMatch`. One save can log several entries at once (e.g. a new card with a due date and
 * a priority); the feed shows them as one sentence, so they count as one action.
 */
async function dailyCounts(
  activityMatch: Record<string, unknown>,
  commentMatch: Record<string, unknown>,
  days: number,
  timeZone: string,
): Promise<{ date: string; count: number }[]> {
  if (!isTimeZone(timeZone)) throw badInput("Unknown time zone");
  const dates = lastDays(days, timeZone);
  // A day's margin so the first local day is complete in any time zone.
  const since = new Date(Date.now() - (days + 1) * DAY);
  const byDay = (match: Record<string, unknown>, group: Record<string, string>) => [
    { $match: { ...match, createdAt: { $gte: since } } },
    { $group: { _id: { ...group, createdAt: "$createdAt" } } },
    { $project: { createdAt: "$_id.createdAt" } },
    {
      $group: {
        _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: timeZone } },
        count: { $sum: 1 },
      },
    },
  ];
  type Row = { _id: string; count: number };
  const [activity, comments] = await Promise.all([
    ActivityModel.aggregate<Row>(byDay(activityMatch, { cardId: "$cardId", actorId: "$actorId" })),
    // Each comment is its own action.
    CommentModel.aggregate<Row>(byDay(commentMatch, { id: "$_id" })),
  ]);
  const counts = new Map<string, number>();
  for (const row of [...activity, ...comments]) {
    counts.set(row._id, (counts.get(row._id) ?? 0) + row.count);
  }
  return dates.map((date) => ({ date, count: counts.get(date) ?? 0 }));
}

/** A count argument kept between 1 and `max`. */
const clamp = (n: number | null | undefined, fallback: number, max: number) =>
  Math.max(1, Math.min(n ?? fallback, max));

/** The last `n` calendar days in `timeZone` as YYYY-MM-DD, oldest first, ending today. */
export function lastDays(n: number, timeZone: string, now = new Date()): string[] {
  // en-CA formats dates as YYYY-MM-DD.
  const today = new Intl.DateTimeFormat("en-CA", { timeZone }).format(now);
  const noon = Date.parse(`${today}T12:00:00Z`);
  return Array.from({ length: n }, (_, i) =>
    new Date(noon - (n - 1 - i) * DAY).toISOString().slice(0, 10),
  );
}

/** Due soonest first (none last), then highest priority, then most recently updated. */
function compareAssigned(a: CardDoc, b: CardDoc): number {
  if (a.dueDate && b.dueDate && a.dueDate.getTime() !== b.dueDate.getTime()) {
    return a.dueDate.getTime() - b.dueDate.getTime();
  }
  if (!a.dueDate !== !b.dueDate) return a.dueDate ? -1 : 1;
  const rank = (c: CardDoc) => (c.priority ? PRIORITIES.indexOf(c.priority) : PRIORITIES.length);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  return b.updatedAt.getTime() - a.updatedAt.getTime();
}

/** Fresh workspace doc, replacing whatever the loaders cached earlier in this request. */
async function reloadOrg(ctx: Context, orgId: Types.ObjectId | string): Promise<OrganizationDoc> {
  const id = orgId.toString();
  const org = await OrganizationModel.findById(id).lean<OrganizationDoc>();
  if (!org) throw notFound("Workspace");
  ctx.loaders.orgById.clear(id).prime(id, org);
  ctx.loaders.projectsByOrg.clear(id);
  return org;
}

/**
 * Queries and mutations for workspaces and projects. Workspaces are stored as organizations
 * (OrganizationModel, ProjectDoc.orgId); only the GraphQL API calls them workspaces.
 */
export function defineWorkspaceSchema({
  builder,
  WorkspaceRef,
  ProjectRef,
  BoardRef,
  CardRef,
  UserRef,
  StartPageEnum,
  ActivityDayRef,
  ActivityRef,
  CommentRef,
  PriorityEnum,
  PriorityCountRef,
  ContributorRef,
  ProjectFeedItemRef,
  FavoritePayloadRef,
  CreateProjectPayloadRef,
  MoveProjectPayloadRef,
}: SchemaParts) {
  // ---- Favorites ----
  const isFavorite = async (
    ctx: Context,
    field: "favoriteBoardIds" | "favoriteOrgIds",
    id: Types.ObjectId,
  ) => {
    if (!ctx.userId) return false;
    const me = await ctx.loaders.userById.load(ctx.userId);
    return (me?.[field] ?? []).some((f) => f.equals(id));
  };
  builder.objectFields(BoardRef, (t) => ({
    viewerFavorite: t.boolean({
      description: "Whether the viewer starred this board.",
      resolve: (b, _args, ctx) => isFavorite(ctx, "favoriteBoardIds", b._id),
    }),
  }));
  builder.objectFields(WorkspaceRef, (t) => ({
    viewerFavorite: t.boolean({
      description: "Whether the viewer starred this workspace.",
      resolve: (o, _args, ctx) => isFavorite(ctx, "favoriteOrgIds", o._id),
    }),
  }));
  builder.objectFields(UserRef, (t) => ({
    favoriteBoards: t.field({
      type: [BoardRef],
      nullable: true,
      description:
        "Boards the viewer starred, in the order starred, leaving out ones they can no longer " +
        "open. Only for the viewer; null for others.",
      resolve: async (u, _args, ctx) => {
        if (u._id.toString() !== ctx.userId) return null;
        const open = new Map(
          (await boardsViewerCanOpen(ctx.userId)).map((b) => [b._id.toString(), b]),
        );
        return (u.favoriteBoardIds ?? []).flatMap((id) => open.get(id.toString()) ?? []);
      },
    }),
    favoriteWorkspaces: t.field({
      type: [WorkspaceRef],
      nullable: true,
      description:
        "Workspaces the viewer starred, in the order starred, leaving out ones they've left. " +
        "Only for the viewer; null for others.",
      resolve: async (u, _args, ctx) => {
        if (u._id.toString() !== ctx.userId) return null;
        const mine = new Map(
          (await OrganizationModel.find({ memberIds: u._id }).lean<OrganizationDoc[]>()).map(
            (o) => [o._id.toString(), o],
          ),
        );
        return (u.favoriteOrgIds ?? []).flatMap((id) => mine.get(id.toString()) ?? []);
      },
    }),
  }));
  builder.objectType(FavoritePayloadRef, {
    description: "The starred or unstarred item, and the viewer with their updated favorites.",
    fields: (t) => ({
      me: t.field({ type: UserRef, resolve: (p) => p.me }),
      board: t.field({ type: BoardRef, nullable: true, resolve: (p) => p.board }),
      workspace: t.field({ type: WorkspaceRef, nullable: true, resolve: (p) => p.workspace }),
    }),
  });

  /** Star or unstar `id` in the viewer's `field` list; returns their fresh user doc. */
  async function setFavorite(
    ctx: Context,
    field: "favoriteBoardIds" | "favoriteOrgIds",
    id: Types.ObjectId,
    favorite: boolean,
  ): Promise<UserDoc> {
    const userId = requireUserId(ctx);
    const user = (await UserModel.findByIdAndUpdate(
      userId,
      favorite ? { $addToSet: { [field]: id } } : { $pull: { [field]: id } },
      { returnDocument: "after" },
    ).lean<UserDoc>())!;
    ctx.loaders.userById.clear(userId).prime(userId, user);
    return user;
  }

  builder.objectType(ActivityDayRef, {
    description: "How many things someone did on one day.",
    fields: (t) => ({
      date: t.exposeString("date", { description: "YYYY-MM-DD in the requested time zone." }),
      count: t.exposeInt("count"),
    }),
  });

  // ---- Project dashboard ----
  builder.objectType(PriorityCountRef, {
    description: "How many open cards have one priority (or none).",
    fields: (t) => ({
      priority: t.field({ type: PriorityEnum, nullable: true, resolve: (p) => p.priority }),
      count: t.exposeInt("count"),
    }),
  });
  builder.objectType(ContributorRef, {
    description: "Someone and how many things they did.",
    fields: (t) => ({
      user: t.field({ type: UserRef, resolve: (c) => c.user }),
      count: t.exposeInt("count"),
    }),
  });
  builder.objectType(ProjectFeedItemRef, {
    description:
      "One thing that happened on a card: a save's activity entries, or a comment (exactly one " +
      "of `activity` and `comment` is set).",
    fields: (t) => ({
      at: t.string({ resolve: (i) => i.at.toISOString() }),
      card: t.field({ type: CardRef, resolve: (i) => i.card }),
      activity: t.field({ type: [ActivityRef], nullable: true, resolve: (i) => i.activity }),
      comment: t.field({ type: CommentRef, nullable: true, resolve: (i) => i.comment }),
    }),
  });

  /** The project's boards that aren't archived (past weeks included). */
  const boardIdsOf = async (ctx: Context, project: ProjectDoc) =>
    (await ctx.loaders.boardsByProject.load(project._id.toString()))
      .filter((b) => !b.archivedAt)
      .map((b) => b._id);
  // openCardCount, dueCards and priorityCounts in one request share one lookup.
  const openCache = new WeakMap<Context, Map<string, Promise<CardDoc[]>>>();
  const openCardsOfProject = (ctx: Context, project: ProjectDoc) => {
    let perProject = openCache.get(ctx);
    if (!perProject) openCache.set(ctx, (perProject = new Map()));
    const key = project._id.toString();
    let cards = perProject.get(key);
    if (!cards) {
      cards = boardIdsOf(ctx, project).then((ids) => openCardsOn(ids));
      perProject.set(key, cards);
    }
    return cards;
  };

  builder.objectFields(BoardRef, (t) => ({
    openCardCount: t.int({
      description: "Cards on the board that aren't archived and aren't in an archived list.",
      resolve: (b, _args, ctx) => ctx.loaders.openCardCountByBoard.load(b._id.toString()),
    }),
  }));

  builder.objectFields(ProjectRef, (t) => ({
    openCardCount: t.int({
      description: "Cards on the project's boards that aren't archived or in archived lists.",
      resolve: async (p, _args, ctx) => (await openCardsOfProject(ctx, p)).length,
    }),
    dueCards: t.field({
      type: [CardRef],
      description:
        "Open cards with a due date on the project's boards: due soonest first, then highest " +
        "priority. At most `limit` (up to 200).",
      args: { limit: t.arg.int({ defaultValue: 100 }) },
      resolve: async (p, args, ctx) =>
        (await openCardsOfProject(ctx, p))
          .filter((c) => c.dueDate)
          .sort(compareAssigned)
          .slice(0, clamp(args.limit, 100, 200)),
    }),
    priorityCounts: t.field({
      type: [PriorityCountRef],
      description: "Open cards per priority, most urgent first, then cards with none.",
      resolve: async (p, _args, ctx) => countByPriority(await openCardsOfProject(ctx, p)),
    }),
    activity: t.field({
      type: [ActivityDayRef],
      description:
        "How many things everyone did (card activity and comments) on the project's boards on " +
        "each of the last `days` days in `timeZone`, oldest first, including days with none.",
      args: {
        days: t.arg.int({ defaultValue: 14 }),
        timeZone: t.arg.string({ required: true }),
      },
      resolve: async (p, args, ctx) => {
        const onBoards = { boardId: { $in: await boardIdsOf(ctx, p) } };
        return dailyCounts(
          { ...onBoards, ...BY_SOMEONE },
          onBoards,
          clamp(args.days, 14, 60),
          args.timeZone,
        );
      },
    }),
    topContributors: t.field({
      type: [ContributorRef],
      description:
        "Who did the most (card activity and comments) on the project's boards in the last " +
        "`days` days, most first. One save counts as one action.",
      args: {
        days: t.arg.int({ defaultValue: 14 }),
        limit: t.arg.int({ defaultValue: 5 }),
      },
      resolve: async (p, args, ctx) => {
        const since = new Date(Date.now() - clamp(args.days, 14, 60) * DAY);
        const match = { boardId: { $in: await boardIdsOf(ctx, p) }, createdAt: { $gte: since } };
        type Row = { _id: Types.ObjectId; count: number };
        const [activity, comments] = await Promise.all([
          ActivityModel.aggregate<Row>([
            { $match: { ...match, ...BY_SOMEONE } },
            {
              $group: { _id: { cardId: "$cardId", actorId: "$actorId", createdAt: "$createdAt" } },
            },
            { $group: { _id: "$_id.actorId", count: { $sum: 1 } } },
          ]),
          CommentModel.aggregate<Row>([
            { $match: match },
            { $group: { _id: "$authorId", count: { $sum: 1 } } },
          ]),
        ]);
        const counts = new Map<string, number>();
        for (const row of [...activity, ...comments]) {
          const id = row._id.toString();
          counts.set(id, (counts.get(id) ?? 0) + row.count);
        }
        const ranked = [...counts].sort((a, b) => b[1] - a[1]);
        const users = await ctx.loaders.userById.loadMany(ranked.map(([id]) => id));
        return ranked
          .flatMap(([, count], i) => {
            const user = users[i];
            return user && !(user instanceof Error) ? [{ user, count }] : [];
          })
          .slice(0, clamp(args.limit, 5, 20));
      },
    }),
    recentActivity: t.field({
      type: [ProjectFeedItemRef],
      description:
        "The latest things that happened on the project's boards, newest first: each save's " +
        "activity entries as one item, and each comment. At most `limit` (up to 50).",
      args: { limit: t.arg.int({ defaultValue: 15 }) },
      resolve: async (p, args, ctx) => {
        const limit = clamp(args.limit, 15, 50);
        const onBoards = { boardId: { $in: await boardIdsOf(ctx, p) } };
        const [entries, comments] = await Promise.all([
          // A save can log several entries; fetch enough to fill `limit` items.
          ActivityModel.find({ ...onBoards, ...BY_SOMEONE })
            .sort({ createdAt: -1, _id: -1 })
            .limit(limit * 4)
            .lean<ActivityDoc[]>(),
          CommentModel.find(onBoards).sort({ createdAt: -1 }).limit(limit).lean<CommentDoc[]>(),
        ]);
        type Item = {
          at: Date;
          cardId: string;
          activity: ActivityDoc[] | null;
          comment: CommentDoc | null;
        };
        const items: Item[] = [];
        const saves = new Map<string, ActivityDoc[]>();
        for (const e of entries) {
          const key = [e.cardId, e.actorId, e.createdAt.getTime()].join(":");
          const save = saves.get(key);
          // Newest first here; unshift keeps a save's entries in the order they were logged.
          if (save) save.unshift(e);
          else {
            const activity = [e];
            saves.set(key, activity);
            items.push({ at: e.createdAt, cardId: e.cardId.toString(), activity, comment: null });
          }
        }
        for (const c of comments) {
          items.push({ at: c.createdAt, cardId: c.cardId.toString(), activity: null, comment: c });
        }
        const newest = items.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, limit);
        const cards = new Map(
          (
            await CardModel.find({ _id: { $in: newest.map((i) => i.cardId) } }).lean<CardDoc[]>()
          ).map((c) => [c._id.toString(), c]),
        );
        return newest.flatMap(({ cardId, ...item }) => {
          const card = cards.get(cardId);
          return card ? [{ ...item, card }] : [];
        });
      },
    }),
  }));

  builder.objectType(MoveProjectPayloadRef, {
    description: "The moved project, and the workspaces it left and joined.",
    fields: (t) => ({
      project: t.field({ type: ProjectRef, resolve: (p) => p.project }),
      from: t.field({ type: WorkspaceRef, resolve: (p) => p.from }),
      to: t.field({ type: WorkspaceRef, resolve: (p) => p.to }),
    }),
  });

  builder.queryFields((t) => ({
    workspaces: t.field({
      type: [WorkspaceRef],
      description: "Workspaces the viewer belongs to, oldest first.",
      resolve: (_root, _args, ctx) =>
        OrganizationModel.find({ memberIds: requireUserId(ctx) })
          .sort({ createdAt: 1 })
          .lean<OrganizationDoc[]>(),
    }),
    workspace: t.field({
      type: WorkspaceRef,
      nullable: true,
      args: { id: t.arg.id({ required: true }) },
      resolve: (_root, { id }, ctx) => requireOrgMember(ctx, id).catch(() => null),
    }),
    project: t.field({
      type: ProjectRef,
      nullable: true,
      args: { id: t.arg.id({ required: true }) },
      resolve: async (_root, { id }, ctx) =>
        (await requireProject(ctx, id).catch(() => null))?.project ?? null,
    }),
    recentBoards: t.field({
      type: [BoardRef],
      description:
        "Boards the viewer can open, most recently active first (card work or board edits).",
      args: { limit: t.arg.int({ defaultValue: 8 }) },
      resolve: async (_root, { limit }, ctx) => {
        const boards = await boardsViewerCanOpen(requireUserId(ctx));
        const times = await Promise.all(boards.map((b) => lastActivityAt(ctx, b)));
        return boards
          .map((board, i) => ({ board, at: times[i].getTime() }))
          .sort((a, b) => b.at - a.at)
          .slice(0, Math.max(0, Math.min(limit ?? 8, 50)))
          .map((x) => x.board);
      },
    }),
    assignedCards: t.field({
      type: [CardRef],
      description:
        "Active cards assigned to the viewer on boards they can open (not in archived lists): " +
        "due soonest first, then highest priority. At most 50.",
      resolve: async (_root, _args, ctx) => {
        return (await assignedCardsOf(ctx)).slice(0, MAX_ASSIGNED_CARDS);
      },
    }),
    assignedCardCount: t.int({
      description: "How many cards assignedCards would list without its limit.",
      resolve: async (_root, _args, ctx) => (await assignedCardsOf(ctx)).length,
    }),
    myActivity: t.field({
      type: [ActivityDayRef],
      description:
        "How many things the viewer did (card activity and comments) on each of the last " +
        "`days` days in `timeZone`, oldest first, including days with none.",
      args: {
        days: t.arg.int({ defaultValue: 14 }),
        timeZone: t.arg.string({ required: true }),
      },
      resolve: async (_root, args, ctx) => {
        const me = new Types.ObjectId(requireUserId(ctx));
        return dailyCounts(
          { actorId: me },
          { authorId: me },
          clamp(args.days, 14, 60),
          args.timeZone,
        );
      },
    }),
    moveTargets: t.field({
      type: [BoardRef],
      description:
        "Boards the viewer can move cards to: every board they can open, leaving out past " +
        "weeks of weekly boards and archived boards.",
      resolve: async (_root, _args, ctx) =>
        (await boardsViewerCanOpen(requireUserId(ctx))).filter((b) => !b.endedAt),
    }),
    sharedBoards: t.field({
      type: [BoardRef],
      description: "Boards the viewer was invited to as a guest, outside their workspaces.",
      resolve: async (_root, _args, ctx) => {
        const userId = requireUserId(ctx);
        await catchUpWeeks({ memberIds: new Types.ObjectId(userId) });
        // This week's boards only: past weeks are reached from the board's week switcher.
        const boards = await BoardModel.find({
          memberIds: userId,
          ownerId: { $ne: userId },
          endedAt: null,
          archivedAt: null,
        })
          .sort({ updatedAt: -1 })
          .lean<BoardDoc[]>();
        const shared: BoardDoc[] = [];
        for (const board of boards) {
          const org = await orgOfBoard(ctx, board);
          if (!org || !isOrgMember(org, userId)) shared.push(board);
        }
        return shared;
      },
    }),
  }));

  builder.mutationFields((t) => ({
    setBoardFavorite: t.field({
      type: FavoritePayloadRef,
      description: "Star (favorite: true) or unstar a board you can open.",
      args: {
        boardId: t.arg.id({ required: true }),
        favorite: t.arg.boolean({ required: true }),
      },
      resolve: async (_root, args, ctx) => {
        const board = await requireBoardAccess(ctx, args.boardId);
        // Stars are personal: nobody else's view of the board changes.
        ctx.changedBoards.delete(board._id.toString());
        const me = await setFavorite(ctx, "favoriteBoardIds", board._id, args.favorite);
        return { me, board, workspace: null };
      },
    }),
    setWorkspaceFavorite: t.field({
      type: FavoritePayloadRef,
      description: "Star (favorite: true) or unstar a workspace you belong to.",
      args: {
        workspaceId: t.arg.id({ required: true }),
        favorite: t.arg.boolean({ required: true }),
      },
      resolve: async (_root, args, ctx) => {
        const org = await requireOrgMember(ctx, args.workspaceId);
        const me = await setFavorite(ctx, "favoriteOrgIds", org._id, args.favorite);
        return { me, board: null, workspace: org };
      },
    }),
    setStartPage: t.field({
      type: UserRef,
      description: "Choose where you land after signing in.",
      args: { page: t.arg({ type: StartPageEnum, required: true }) },
      resolve: async (_root, { page }, ctx) => {
        const userId = requireUserId(ctx);
        const user = (await UserModel.findByIdAndUpdate(
          userId,
          { $set: { startPage: page } },
          { returnDocument: "after" },
        ).lean<UserDoc>())!;
        ctx.loaders.userById.clear(userId).prime(userId, user);
        return user;
      },
    }),
    // ---- Workspaces ----
    createWorkspace: t.field({
      type: WorkspaceRef,
      description:
        "Create a workspace owned by the viewer, with the projects and boards of a built-in " +
        "workspace template (default: blank, one empty project).",
      args: {
        name: t.arg.string({ required: true }),
        template: t.arg.string({
          description: `A built-in workspace template's key: ${WORKSPACE_TEMPLATES.map((w) => w.key).join(", ")}.`,
        }),
      },
      resolve: async (_root, args, ctx) => {
        const userId = requireUserId(ctx);
        const input = parse(
          z.object({
            name,
            template: z
              .enum(WORKSPACE_TEMPLATES.map((w) => w.key) as [string, ...string[]], {
                error: "Unknown workspace template",
              })
              .nullish(),
          }),
          args,
        );
        return (await createOrganization(input.name, userId, input.template ?? undefined)).org;
      },
    }),
    renameWorkspace: t.field({
      type: WorkspaceRef,
      args: { id: t.arg.id({ required: true }), name: t.arg.string({ required: true }) },
      resolve: async (_root, args, ctx) => {
        await requireOrgOwner(ctx, args.id);
        const input = parse(z.object({ name }), args);
        await OrganizationModel.updateOne({ _id: args.id }, { $set: { name: input.name } });
        return reloadOrg(ctx, args.id);
      },
    }),
    deleteWorkspace: t.id({
      description: "Permanently delete a workspace with all its projects, boards and cards.",
      args: { id: t.arg.id({ required: true }) },
      resolve: async (_root, { id }, ctx) => {
        const org = await requireOrgOwner(ctx, id);
        const projectIds = await projectIdsOf(org._id);
        await markProjectBoards(ctx, projectIds);
        await deleteProjects(projectIds);
        await BoardTemplateModel.deleteMany({ orgId: org._id });
        await OrganizationModel.deleteOne({ _id: org._id });
        return id;
      },
    }),
    addWorkspaceMember: t.field({
      type: WorkspaceRef,
      description: "Add someone who has signed in before. Any member can add people.",
      args: { workspaceId: t.arg.id({ required: true }), email: t.arg.string({ required: true }) },
      resolve: async (_root, args, ctx) => {
        const org = await requireOrgMember(ctx, args.workspaceId);
        const input = parse(z.object({ email }), args);
        const user = await UserModel.findOne(confirmedEmail(input.email)).lean<UserDoc>();
        if (!user) throw badInput("No one with that email has signed in to Maple Flow yet");
        if (isOrgMember(org, user._id.toString())) {
          throw badInput(`${input.email} is already in this workspace`);
        }
        // Only if they aren't in yet, so a double submit can't record them twice.
        await OrganizationModel.updateOne(
          { _id: org._id, memberIds: { $ne: user._id } },
          {
            $push: {
              memberIds: user._id,
              memberSince: { userId: user._id, joinedAt: new Date() },
            },
          },
        );
        await markProjectBoards(ctx, await projectIdsOf(org._id));
        return reloadOrg(ctx, org._id);
      },
    }),
    removeWorkspaceMember: t.field({
      type: WorkspaceRef,
      description:
        "The owner can remove anyone else; any member can remove themselves (leave). " +
        "Removed people lose access to the workspace's boards unless they're guests on one.",
      args: { workspaceId: t.arg.id({ required: true }), userId: t.arg.id({ required: true }) },
      resolve: async (_root, args, ctx) => {
        const org = await requireOrgMember(ctx, args.workspaceId);
        const target = objectId(args.userId, "User");
        const viewerIsOwner = org.ownerId.toString() === ctx.userId;
        if (org.ownerId.equals(target)) {
          throw forbidden("The owner can't leave or be removed. Delete the workspace instead.");
        }
        if (!viewerIsOwner && args.userId !== ctx.userId) {
          throw forbidden("Only the workspace owner can remove other members");
        }
        if (!isOrgMember(org, args.userId)) throw notFound("Member");
        await OrganizationModel.updateOne(
          { _id: org._id },
          { $pull: { memberIds: target, memberSince: { userId: target } } },
        );

        // Unassign them from cards on boards they can no longer open.
        const projectIds = await projectIdsOf(org._id);
        await markProjectBoards(ctx, projectIds);
        const lostBoards = await BoardModel.find({
          projectId: { $in: projectIds },
          memberIds: { $ne: target },
        })
          .select({ _id: 1 })
          .lean<{ _id: Types.ObjectId }[]>();
        await CardModel.updateMany(
          { boardId: { $in: lostBoards.map((b) => b._id) } },
          { $pull: { assigneeIds: target } },
        );
        return reloadOrg(ctx, org._id);
      },
    }),
    transferWorkspaceOwnership: t.field({
      type: WorkspaceRef,
      description:
        "Make another member the owner. Owner only. The previous owner stays on as a member.",
      args: { workspaceId: t.arg.id({ required: true }), userId: t.arg.id({ required: true }) },
      resolve: async (_root, args, ctx) => {
        const org = await requireOrgOwner(ctx, args.workspaceId);
        const target = objectId(args.userId, "User");
        if (org.ownerId.equals(target)) throw badInput("They already own this workspace");
        if (!isOrgMember(org, args.userId)) throw notFound("Member");
        // Record join dates first: until then the owner's is taken from the workspace's
        // creation date, which would pass to the new owner.
        await joinDatesOf(org);
        // Only if the caller still owns it, so two transfers at once can't both go through.
        const { modifiedCount } = await OrganizationModel.updateOne(
          { _id: org._id, ownerId: org.ownerId },
          { $set: { ownerId: target } },
        );
        if (modifiedCount === 0) throw forbidden("Only the workspace owner can do that");
        // Who can delete boards and remove guests changed with the owner.
        await markProjectBoards(ctx, await projectIdsOf(org._id));
        return reloadOrg(ctx, org._id);
      },
    }),

    // ---- Projects ----
    createProject: t.field({
      type: CreateProjectPayloadRef,
      args: { workspaceId: t.arg.id({ required: true }), name: t.arg.string({ required: true }) },
      resolve: async (_root, args, ctx) => {
        const org = await requireOrgMember(ctx, args.workspaceId);
        const input = parse(z.object({ name }), args);
        const project = (
          await ProjectModel.create({ orgId: org._id, name: input.name })
        ).toObject() as ProjectDoc;
        return { project, workspace: await reloadOrg(ctx, org._id) };
      },
    }),
    renameProject: t.field({
      type: ProjectRef,
      args: { id: t.arg.id({ required: true }), name: t.arg.string({ required: true }) },
      resolve: async (_root, args, ctx) => {
        const { project } = await requireProject(ctx, args.id);
        const input = parse(z.object({ name }), args);
        const renamed = (await ProjectModel.findByIdAndUpdate(
          project._id,
          { $set: { name: input.name } },
          { returnDocument: "after" },
        ).lean<ProjectDoc>())!;
        ctx.loaders.projectById.clear(args.id).prime(args.id, renamed);
        return renamed;
      },
    }),
    moveProject: t.field({
      type: MoveProjectPayloadRef,
      description:
        "Move a project, with its boards, to another workspace. Only the owner of its current " +
        "workspace can, and they must be a member of the other one. People assigned to its cards " +
        "who aren't in the new workspace become guests on those boards, so they keep access and " +
        "their assignments; other members of the old workspace lose access.",
      args: { id: t.arg.id({ required: true }), workspaceId: t.arg.id({ required: true }) },
      resolve: async (_root, args, ctx) => {
        const { project, org: from } = await requireProject(ctx, args.id);
        if (from.ownerId.toString() !== ctx.userId) {
          throw forbidden("Only the workspace owner can move projects");
        }
        const to = await requireOrgMember(ctx, args.workspaceId);
        if (to._id.equals(from._id)) throw badInput("The project is already in that workspace");

        // Only if it's still where it was, so two moves at once can't both go through.
        const moved = await ProjectModel.findOneAndUpdate(
          { _id: project._id, orgId: from._id },
          { $set: { orgId: to._id } },
          { returnDocument: "after" },
        ).lean<ProjectDoc>();
        if (!moved) throw badInput("The project was moved or deleted meanwhile");
        ctx.loaders.projectById.clear(args.id).prime(args.id, moved);

        // Keep assignees who aren't in the new workspace as guests on their boards.
        const boards = await BoardModel.find({ projectId: project._id }).lean<BoardDoc[]>();
        const inNewWorkspace = new Set(to.memberIds.map(String));
        const rows = await CardModel.aggregate<{ _id: Types.ObjectId; userIds: Types.ObjectId[] }>([
          { $match: { boardId: { $in: boards.map((b) => b._id) } } },
          { $unwind: "$assigneeIds" },
          { $group: { _id: "$boardId", userIds: { $addToSet: "$assigneeIds" } } },
        ]);
        const guests = rows
          .map((r) => ({
            boardId: r._id,
            userIds: r.userIds.filter((id) => !inNewWorkspace.has(id.toString())),
          }))
          .filter((g) => g.userIds.length > 0);
        if (guests.length > 0) {
          await BoardModel.bulkWrite(
            guests.map((g) => ({
              updateOne: {
                filter: { _id: g.boardId },
                update: { $addToSet: { memberIds: { $each: g.userIds } } },
              },
            })),
          );
        }
        for (const b of boards) {
          ctx.loaders.boardById.clear(b._id.toString());
          ctx.changedBoards.add(b._id.toString());
        }
        return {
          project: moved,
          from: await reloadOrg(ctx, from._id),
          to: await reloadOrg(ctx, to._id),
        };
      },
    }),
    deleteProject: t.field({
      type: WorkspaceRef,
      description: "Permanently delete a project with all its boards. Workspace owner only.",
      args: { id: t.arg.id({ required: true }) },
      resolve: async (_root, { id }, ctx) => {
        const { project, org } = await requireProject(ctx, id);
        if (org.ownerId.toString() !== ctx.userId) {
          throw forbidden("Only the workspace owner can delete projects");
        }
        await markProjectBoards(ctx, [project._id]);
        await deleteProjects([project._id]);
        return reloadOrg(ctx, org._id);
      },
    }),
  }));
}
