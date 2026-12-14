import DataLoader from "dataloader";
import { Types } from "mongoose";
import {
  ActivityModel,
  BoardModel,
  CardModel,
  ListModel,
  OrganizationModel,
  ProjectModel,
  UserModel,
  type BoardDoc,
  type CardDoc,
  type ListDoc,
  type OrganizationDoc,
  type ProjectDoc,
  type TokenAccess,
  type UserDoc,
} from "../db/models";
import { catchUpWeeks } from "../db/weekly";

export type Loaders = ReturnType<typeof createLoaders>;

export type Context = {
  /** Signed-in user's id, or null for anonymous requests. */
  userId: string | null;
  loaders: Loaders;
  /** The browser tab that sent the request (its x-mf-client header), so it skips its own echo. */
  origin: string | null;
  /**
   * Boards this request opened through the access checks (or marked itself). After a mutation
   * their viewers are told to refetch (see live.ts); queries fill it too, but nothing reads it.
   */
  changedBoards: Set<string>;
  /**
   * For requests made with an API token: what the token can reach (see token-scope.ts). Null
   * for the app's own requests, which can reach everything the user can open.
   */
  access: TokenAccess | null;
  /** Set when an API token labels its changes: its name, stored on activity and comments. */
  via: string | null;
};

const ids = (keys: readonly string[]) => keys.map((k) => new Types.ObjectId(k));

function byId<T extends { _id: Types.ObjectId }>(keys: readonly string[], docs: T[]) {
  const map = new Map(docs.map((d) => [d._id.toString(), d]));
  return keys.map((k) => map.get(k) ?? null);
}

function groupBy<T>(keys: readonly string[], docs: T[], key: (d: T) => Types.ObjectId) {
  const map = new Map<string, T[]>(keys.map((k) => [k, []]));
  for (const d of docs) map.get(key(d).toString())?.push(d);
  return keys.map((k) => map.get(k) ?? []);
}

/** Per-request loaders, so resolvers don't issue one query per list or card. */
export function createLoaders() {
  return {
    userById: new DataLoader<string, UserDoc | null>(async (keys) =>
      byId(keys, await UserModel.find({ _id: { $in: ids(keys) } }).lean<UserDoc[]>()),
    ),
    orgById: new DataLoader<string, OrganizationDoc | null>(async (keys) =>
      byId(
        keys,
        await OrganizationModel.find({ _id: { $in: ids(keys) } }).lean<OrganizationDoc[]>(),
      ),
    ),
    projectById: new DataLoader<string, ProjectDoc | null>(async (keys) =>
      byId(keys, await ProjectModel.find({ _id: { $in: ids(keys) } }).lean<ProjectDoc[]>()),
    ),
    projectsByOrg: new DataLoader<string, ProjectDoc[]>(async (keys) =>
      groupBy(
        keys,
        await ProjectModel.find({ orgId: { $in: ids(keys) } })
          .sort({ name: 1 })
          .collation({ locale: "en" })
          .lean<ProjectDoc[]>(),
        (p) => p.orgId,
      ),
    ),
    /**
     * Every board in each project, past weeks and archived ones included, most recently updated
     * first. Weekly boards are brought up to date first (see catchUpWeeks).
     */
    boardsByProject: new DataLoader<string, BoardDoc[]>(async (keys) => {
      await catchUpWeeks({ projectId: { $in: ids(keys) } });
      return groupBy(
        keys,
        await BoardModel.find({ projectId: { $in: ids(keys) } })
          .sort({ updatedAt: -1 })
          .lean<BoardDoc[]>(),
        (b) => b.projectId!,
      );
    }),
    boardById: new DataLoader<string, BoardDoc | null>(async (keys) =>
      byId(keys, await BoardModel.find({ _id: { $in: ids(keys) } }).lean<BoardDoc[]>()),
    ),
    // Includes archived lists, so an archived card can still show where it came from.
    listById: new DataLoader<string, ListDoc | null>(async (keys) =>
      byId(keys, await ListModel.find({ _id: { $in: ids(keys) } }).lean<ListDoc[]>()),
    ),
    listsByBoard: new DataLoader<string, ListDoc[]>(async (keys) =>
      groupBy(
        keys,
        await ListModel.find({ boardId: { $in: ids(keys) }, archived: false })
          .sort({ position: 1 })
          .lean<ListDoc[]>(),
        (l) => l.boardId,
      ),
    ),
    /** Time of the newest activity entry on each board (card work), or null if none. */
    lastActivityByBoard: new DataLoader<string, Date | null>(async (keys) => {
      const rows = await ActivityModel.aggregate<{ _id: Types.ObjectId; last: Date }>([
        { $match: { boardId: { $in: ids(keys) } } },
        { $group: { _id: "$boardId", last: { $max: "$createdAt" } } },
      ]);
      const map = new Map(rows.map((r) => [r._id.toString(), r.last]));
      return keys.map((k) => map.get(k) ?? null);
    }),
    /** How many open cards (not archived, in a list that isn't archived) each board has. */
    openCardCountByBoard: new DataLoader<string, number>(async (keys) => {
      const listIds = (
        await ListModel.find({ boardId: { $in: ids(keys) }, archived: false })
          .select({ _id: 1 })
          .lean<Pick<ListDoc, "_id">[]>()
      ).map((l) => l._id);
      const rows = await CardModel.aggregate<{ _id: Types.ObjectId; count: number }>([
        { $match: { listId: { $in: listIds }, archived: false } },
        { $group: { _id: "$boardId", count: { $sum: 1 } } },
      ]);
      const map = new Map(rows.map((r) => [r._id.toString(), r.count]));
      return keys.map((k) => map.get(k) ?? 0);
    }),
    cardsByList: new DataLoader<string, CardDoc[]>(async (keys) =>
      groupBy(
        keys,
        await CardModel.find({ listId: { $in: ids(keys) }, archived: false })
          .sort({ position: 1 })
          .lean<CardDoc[]>(),
        (c) => c.listId,
      ),
    ),
  };
}

export function createContext(
  userId: string | null,
  {
    origin = null,
    access = null,
    via = null,
  }: { origin?: string | null; access?: TokenAccess | null; via?: string | null } = {},
): Context {
  return { userId, loaders: createLoaders(), origin, changedBoards: new Set(), access, via };
}
