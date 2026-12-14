import mongoose, { Schema, type Model, type Types } from "mongoose";
import { FEEDBACK_TYPES, type FeedbackType } from "../../lib/feedback";
import { PRIORITIES, type Priority } from "../../lib/priority";
import { START_PAGES, type StartPage } from "../../lib/start-page";

// Explicit interfaces: Mongoose's InferSchemaType is slow enough to exhaust tsc's memory here.
type Timestamps = { createdAt: Date; updatedAt: Date };

export interface UserDoc extends Timestamps {
  _id: Types.ObjectId;
  email: string;
  name: string | null;
  image: string | null;
  /** Where they land after signing in. Missing until they choose: DEFAULT_START_PAGE. */
  startPage?: StartPage;
  /** Starred boards and workspaces, in the order starred. May include ones they've lost. */
  favoriteBoardIds: Types.ObjectId[];
  favoriteOrgIds: Types.ObjectId[];
  /** scrypt hash for email-and-password sign-in (see auth/passwords.ts); null if none set. */
  passwordHash?: string | null;
  /**
   * When the email was confirmed. Null for an email-and-password sign-up that hasn't confirmed
   * yet; missing on users from before passwords existed, who all came through OAuth or the dev
   * login and count as confirmed (see isEmailVerified).
   */
  emailVerifiedAt?: Date | null;
  /** Bumped to sign out existing sessions (password changes, a verified takeover). */
  sessionVersion?: number;
  /** How they've signed in: "google", "github", "password" (and "dev" in development). */
  signInMethods?: string[];
  /**
   * The latest photo from each OAuth provider, kept so they can be offered as avatars. `image`
   * (the avatar everyone sees) is set once, when the account is created, then only by choice.
   */
  providerImages?: Partial<Record<AvatarProvider, string>>;
  /**
   * When they picked their avatar. Null for a new account that hasn't been asked yet (they're
   * asked once a provider photo is available); missing on accounts from before the choice.
   */
  avatarChosenAt?: Date | null;
  /** Providers switched off for this account: signing in with them is refused until relinked. */
  unlinkedProviders?: AvatarProvider[];
  /** A Link started on the Account page, checked when the provider sends them back. */
  linkRequest?: { provider: AvatarProvider; tokenHash: string; expiresAt: Date } | null;
  /**
   * The Google and GitHub accounts that sign in to this one, by the provider's own account id
   * (at most one per provider). Its email may differ from the user's when linked from the
   * Account page. One provider account belongs to one user (unique index).
   */
  linkedAccounts?: LinkedAccount[];
}

export type LinkedAccount = {
  provider: AvatarProvider;
  providerAccountId: string;
  /** `${provider}:${providerAccountId}`, unique across users (see linkedAccountKey). */
  key: string;
  /** The provider account's email when it was linked, to show on the Account page. */
  email: string;
};

/** Sign-in providers whose profile photo can be an avatar. */
export const AVATAR_PROVIDERS = ["google", "github"] as const;
export type AvatarProvider = (typeof AVATAR_PROVIDERS)[number];

/** Whether a user's email is confirmed. Missing means a user from before confirmation existed. */
export const isEmailVerified = (u: Pick<UserDoc, "emailVerifiedAt">) => u.emailVerifiedAt !== null;

/**
 * A query for the user with `email`, if it's confirmed. People can only be added to workspaces
 * and boards by a confirmed email, so an unconfirmed sign-up can't receive someone else's invites.
 */
export const confirmedEmail = (email: string) => ({
  email,
  // A missing field (users from before confirmation) counts as confirmed; only null doesn't.
  emailVerifiedAt: { $not: { $type: "null" as const } },
});

export const EMAIL_TOKEN_KINDS = ["verify", "password"] as const;
export type EmailTokenKind = (typeof EMAIL_TOKEN_KINDS)[number];

/** A link emailed to confirm an address or set a password. Only the token's hash is stored. */
export interface EmailTokenDoc extends Timestamps {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  kind: EmailTokenKind;
  tokenHash: string;
  expiresAt: Date;
}

/**
 * Wrong passwords for one email within a window; enough of them pause password sign-in for that
 * email until the window ends (see checkPassword). Removed once expired.
 */
export interface SignInFailureDoc {
  _id: Types.ObjectId;
  email: string;
  count: number;
  expiresAt: Date;
}

/**
 * What an API token can reach: every board its user can open, one project's boards, or one
 * board (with every week of it, when it's a weekly board).
 */
export type TokenAccess =
  | { kind: "all" }
  | { kind: "project"; projectId: Types.ObjectId }
  | { kind: "board"; boardId: Types.ObjectId; seriesId?: Types.ObjectId | null };

export const TOKEN_ACCESS_KINDS = ["all", "project", "board"] as const;

/**
 * A personal API token: lets agents and scripts use the MCP server and the GraphQL API as its
 * user, within `access` (see auth/api-tokens.ts). Only the token's SHA-256 is stored.
 */
export interface ApiTokenDoc extends Timestamps {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  /** What it's for, chosen by its user ("Claude Code on my laptop"). */
  name: string;
  tokenHash: string;
  /** The token's first characters, so its user can tell tokens apart. */
  prefix: string;
  access: TokenAccess;
  /** Whether activity and comments made with it read "Name via <token name>". */
  labelChanges: boolean;
  /** Last time it was used (updated at most once a minute); null if never. */
  lastUsedAt: Date | null;
}

/** Set on activity and comments made with a token that labels its changes: the token's name. */
type Via = {
  /** "Claude Code" in "Chris via Claude Code". Missing for changes made in the app. */
  via?: string | null;
};

/** How many times one key (e.g. "signup:<ip>") was used in its window (see hitLimit). */
export interface RateLimitDoc {
  _id: Types.ObjectId;
  key: string;
  count: number;
  expiresAt: Date;
}

/**
 * A bug report or other feedback sent from /feedback (see src/server/feedback.ts). It's also
 * emailed to CONTACT_EMAIL; this copy keeps it if the email fails.
 */
export interface FeedbackDoc extends Timestamps {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  type: FeedbackType;
  /** One of FEEDBACK_AREAS, or null for "Not sure". */
  area: string | null;
  subject: string;
  message: string;
  /** Steps to Reproduce: bug reports only, optional. */
  steps: string | null;
  /** Whether they said we can reply to their email. */
  allowReply: boolean;
  /** The page they were on (a path on this site), if they came from one. */
  page: string | null;
  /** Their browser's user agent and window size, for bug reports. */
  userAgent: string | null;
  viewport: string | null;
  /** Which build they were using (appVersion()). */
  appVersion: string;
  /** Whether the email to CONTACT_EMAIL went out. */
  emailed: boolean;
}

export interface OrganizationDoc extends Timestamps {
  _id: Types.ObjectId;
  name: string;
  ownerId: Types.ObjectId;
  /** Everyone in the organization, owner included. They can open every board in its projects. */
  memberIds: Types.ObjectId[];
  /**
   * When each member joined. Missing (or missing someone) on organizations from before join
   * dates were recorded, until it's next read (see joinDatesOf).
   */
  memberSince?: MemberSince[];
}

export interface MemberSince {
  userId: Types.ObjectId;
  joinedAt: Date;
}

export interface ProjectDoc extends Timestamps {
  _id: Types.ObjectId;
  orgId: Types.ObjectId;
  name: string;
}

export interface BoardDoc extends Timestamps {
  _id: Types.ObjectId;
  /** Null only for boards created before projects existed, until their owner's next visit. */
  projectId: Types.ObjectId | null;
  title: string;
  /** Who created the board. They (and the org owner) can delete it and remove guests. */
  ownerId: Types.ObjectId;
  /**
   * People added to this board directly: its creator and guests invited with Share. Members of
   * the board's organization have access without being listed here.
   */
  memberIds: Types.ObjectId[];
  background: string;
  /**
   * Show Viewers: whether people on the board see who else is on it right now (live presence).
   * Missing means off.
   */
  showViewers?: boolean;
  /**
   * Tags cards on this board can carry. Missing (not empty) on boards from before tags existed,
   * until the board is next loaded and gets the defaults.
   */
  tags?: TagDoc[];
  // Weekly refresh (server/db/weekly.ts). All missing on boards that never used it.
  /** Set on the current week's board while it starts a new board every week. */
  weekly?: WeeklyDoc | null;
  /** Shared by every week of a weekly board: the id of the first one. */
  seriesId?: Types.ObjectId | null;
  /** The week this board is for: its start day (YYYY-MM-DD in the refresh's time zone). */
  weekOf?: string | null;
  /** When a newer week replaced it. Set means it's a past week. */
  endedAt?: Date | null;
  /** When a past week will be archived. Cleared once it's archived (or restored). */
  autoArchiveAt?: Date | null;
  /** Set while archived: hidden from the project page, Home, the sidebar and dashboards. */
  archivedAt?: Date | null;
}

/** How a board starts a new board every week. */
export interface WeeklyDoc {
  /** The start day, as JavaScript's getDay() (0 = Sunday). */
  weekday: number;
  /** IANA time zone of whoever turned it on; a week starts at midnight there. */
  timeZone: string;
  /** When the next week's board is due. */
  nextRefreshAt: Date;
  setById: Types.ObjectId;
  /** Set while a refresh runs, so only one runs at a time. Older than a few minutes = stale. */
  refreshingAt?: Date | null;
  /** The next week's board once created, so an interrupted refresh finishes with it. */
  nextBoardId?: Types.ObjectId | null;
}

export interface TagDoc {
  _id: Types.ObjectId;
  name: string;
  /** Hex color; tags show white text on it. */
  color: string;
}

/**
 * A board template saved in a workspace (Make Template on a board): the board's background,
 * lists and tags when it was saved, without cards. Every member can create boards from it.
 * Built-in templates aren't stored (src/lib/board-templates.ts).
 */
export interface BoardTemplateDoc extends Timestamps {
  _id: Types.ObjectId;
  orgId: Types.ObjectId;
  name: string;
  /** Who saved it. They (and the workspace owner) can rename or delete it. */
  createdById: Types.ObjectId;
  background: string;
  lists: { title: string; color: string; done: boolean }[];
  tags: { name: string; color: string }[];
}

export interface ListDoc extends Timestamps {
  _id: Types.ObjectId;
  boardId: Types.ObjectId;
  title: string;
  position: string;
  /** Header color (hex). Null on lists from before colors existed, until their board is opened. */
  color: string | null;
  archived: boolean;
  /**
   * Cards here are finished: a weekly refresh leaves them on the old week. Missing = false.
   * Stored on the list, so renaming it changes nothing.
   */
  done?: boolean;
}

export interface CardDoc extends Timestamps {
  _id: Types.ObjectId;
  boardId: Types.ObjectId;
  listId: Types.ObjectId;
  title: string;
  description: string;
  /** Ids of tags from the card's board. Tags deleted from the board are pulled from here. */
  tagIds: Types.ObjectId[];
  /** Null (or missing, on cards from before priorities) when none is set. */
  priority: Priority | null;
  dueDate: Date | null;
  assigneeIds: Types.ObjectId[];
  position: string;
  archived: boolean;
}

export interface CommentDoc extends Timestamps, Via {
  _id: Types.ObjectId;
  cardId: Types.ObjectId;
  /** The card's board, so deleting a board (or its project) can delete its comments. */
  boardId: Types.ObjectId;
  authorId: Types.ObjectId;
  text: string;
  /** When the author last changed the text; null if never edited. */
  editedAt: Date | null;
}

export const ACTIVITY_KINDS = [
  "CREATED",
  "RENAMED",
  "DESCRIPTION",
  "TAGS",
  "DUE_DATE",
  "PRIORITY",
  "ASSIGNEES",
  "MOVED",
  "ARCHIVED",
  "RESTORED",
  "CARRIED_OVER",
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

/**
 * Something someone did to a card. Names (lists, tags, titles) are copied in when it happens,
 * so the entry still reads right after they're renamed or deleted.
 */
export interface ActivityDoc extends Via {
  _id: Types.ObjectId;
  cardId: Types.ObjectId;
  boardId: Types.ObjectId;
  /** Who did it. Null for the weekly refresh (CARRIED_OVER). */
  actorId: Types.ObjectId | null;
  kind: ActivityKind;
  /**
   * Old and new value: list titles (CREATED has only `to`, MOVED and RESTORED both), card titles
   * (RENAMED), dates as YYYY-MM-DD (DUE_DATE), priorities (PRIORITY) or the two weeks' start
   * days (CARRIED_OVER). Null for "none".
   */
  from: string | null;
  to: string | null;
  /** Tag names (TAGS) or user ids (ASSIGNEES) added and removed. */
  added: string[];
  removed: string[];
  /**
   * Colors of the tags in `added` and `removed` when it happened (TAGS). Missing on entries
   * from before colors were recorded.
   */
  tagColors?: { name: string; color: string }[];
  createdAt: Date;
}

const { ObjectId } = Schema.Types;

const userSchema = new Schema<UserDoc>(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, default: null },
    image: { type: String, default: null },
    startPage: { type: String, enum: START_PAGES },
    favoriteBoardIds: { type: [ObjectId], ref: "Board", default: [] },
    favoriteOrgIds: { type: [ObjectId], ref: "Organization", default: [] },
    passwordHash: { type: String },
    emailVerifiedAt: { type: Date },
    sessionVersion: { type: Number },
    signInMethods: { type: [String], default: undefined },
    providerImages: { google: { type: String }, github: { type: String } },
    avatarChosenAt: { type: Date },
    unlinkedProviders: { type: [String], default: undefined },
    linkRequest: { provider: String, tokenHash: String, expiresAt: Date },
    linkedAccounts: {
      type: [
        { _id: false, provider: String, providerAccountId: String, key: String, email: String },
      ],
      default: undefined,
    },
  },
  { timestamps: true },
);

// A Google or GitHub account links to at most one user. One combined key per entry: a compound
// index over two fields of the same array would pair values across entries.
userSchema.index(
  { "linkedAccounts.key": 1 },
  { unique: true, partialFilterExpression: { "linkedAccounts.key": { $exists: true } } },
);

export const linkedAccountKey = (provider: AvatarProvider, providerAccountId: string) =>
  `${provider}:${providerAccountId}`;

const emailTokenSchema = new Schema<EmailTokenDoc>(
  {
    userId: { type: ObjectId, ref: "User", required: true },
    kind: { type: String, enum: EMAIL_TOKEN_KINDS, required: true },
    tokenHash: { type: String, required: true, unique: true },
    // MongoDB removes them once expired (the TTL monitor runs about once a minute).
    expiresAt: { type: Date, required: true, index: { expires: 0 } },
  },
  { timestamps: true },
);
emailTokenSchema.index({ userId: 1, kind: 1 });

const signInFailureSchema = new Schema<SignInFailureDoc>({
  email: { type: String, required: true, unique: true },
  count: { type: Number, required: true, default: 0 },
  // The TTL monitor removes it about a minute after this; checkPassword also ignores it after.
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
});

const rateLimitSchema = new Schema<RateLimitDoc>({
  key: { type: String, required: true, unique: true },
  count: { type: Number, required: true, default: 0 },
  // Removed by the TTL monitor about a minute after this; hitLimit also ignores it after.
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
});

const apiTokenSchema = new Schema<ApiTokenDoc>(
  {
    userId: { type: ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true, trim: true },
    tokenHash: { type: String, required: true, unique: true },
    prefix: { type: String, required: true },
    access: {
      type: new Schema(
        {
          kind: { type: String, enum: TOKEN_ACCESS_KINDS, required: true },
          projectId: { type: ObjectId, ref: "Project" },
          boardId: { type: ObjectId, ref: "Board" },
          seriesId: { type: ObjectId, ref: "Board" },
        },
        { _id: false },
      ),
      required: true,
    },
    labelChanges: { type: Boolean, default: false },
    lastUsedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

const organizationSchema = new Schema<OrganizationDoc>(
  {
    name: { type: String, required: true, trim: true },
    ownerId: { type: ObjectId, ref: "User", required: true },
    memberIds: { type: [ObjectId], ref: "User", default: [], index: true },
    memberSince: {
      type: [
        new Schema<MemberSince>(
          {
            userId: { type: ObjectId, ref: "User", required: true },
            joinedAt: { type: Date, required: true },
          },
          { _id: false },
        ),
      ],
      default: undefined,
    },
  },
  { timestamps: true },
);

const projectSchema = new Schema<ProjectDoc>(
  {
    orgId: { type: ObjectId, ref: "Organization", required: true, index: true },
    name: { type: String, required: true, trim: true },
  },
  { timestamps: true },
);

const tagSchema = new Schema<TagDoc>({
  name: { type: String, required: true, trim: true },
  color: { type: String, required: true },
});

const boardSchema = new Schema<BoardDoc>(
  {
    projectId: { type: ObjectId, ref: "Project", default: null, index: true },
    title: { type: String, required: true, trim: true },
    ownerId: { type: ObjectId, ref: "User", required: true },
    memberIds: { type: [ObjectId], ref: "User", default: [], index: true },
    background: { type: String, default: "#c62828" },
    showViewers: { type: Boolean, default: undefined },
    // No default: "missing" means the board still needs its default tags (see tagsOf).
    tags: { type: [tagSchema], default: undefined },
    weekly: {
      type: new Schema<WeeklyDoc>(
        {
          weekday: { type: Number, required: true, min: 0, max: 6 },
          timeZone: { type: String, required: true },
          nextRefreshAt: { type: Date, required: true },
          setById: { type: ObjectId, ref: "User", required: true },
          refreshingAt: { type: Date, default: null },
          nextBoardId: { type: ObjectId, ref: "Board", default: null },
        },
        { _id: false },
      ),
      default: undefined,
    },
    seriesId: { type: ObjectId, ref: "Board", default: undefined, index: true },
    weekOf: { type: String, default: undefined },
    endedAt: { type: Date, default: undefined },
    autoArchiveAt: { type: Date, default: undefined },
    archivedAt: { type: Date, default: undefined },
  },
  { timestamps: true },
);
// Found by catchUpWeeks on most page loads, so both are indexed (sparse: few boards have them).
boardSchema.index({ "weekly.nextRefreshAt": 1 }, { sparse: true });
boardSchema.index({ autoArchiveAt: 1 }, { sparse: true });

const boardTemplateSchema = new Schema<BoardTemplateDoc>(
  {
    orgId: { type: ObjectId, ref: "Organization", required: true, index: true },
    name: { type: String, required: true, trim: true },
    createdById: { type: ObjectId, ref: "User", required: true },
    background: { type: String, required: true },
    lists: {
      type: [
        new Schema(
          {
            title: { type: String, required: true },
            color: { type: String, required: true },
            done: { type: Boolean, default: false },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    tags: {
      type: [
        new Schema(
          { name: { type: String, required: true }, color: { type: String, required: true } },
          { _id: false },
        ),
      ],
      default: [],
    },
  },
  { timestamps: true },
);

const listSchema = new Schema<ListDoc>(
  {
    boardId: { type: ObjectId, ref: "Board", required: true },
    title: { type: String, required: true, trim: true },
    position: { type: String, required: true },
    color: { type: String, default: null },
    archived: { type: Boolean, default: false },
    done: { type: Boolean },
  },
  { timestamps: true },
);
listSchema.index({ boardId: 1, position: 1 });

const cardSchema = new Schema<CardDoc>(
  {
    boardId: { type: ObjectId, ref: "Board", required: true, index: true },
    listId: { type: ObjectId, ref: "List", required: true },
    title: { type: String, required: true, trim: true },
    description: { type: String, default: "" },
    tagIds: { type: [ObjectId], default: [] },
    priority: { type: String, enum: PRIORITIES, default: null },
    dueDate: { type: Date, default: null },
    assigneeIds: { type: [ObjectId], ref: "User", default: [] },
    position: { type: String, required: true },
    archived: { type: Boolean, default: false },
  },
  { timestamps: true },
);
cardSchema.index({ listId: 1, position: 1 });

const commentSchema = new Schema<CommentDoc>(
  {
    cardId: { type: ObjectId, ref: "Card", required: true },
    boardId: { type: ObjectId, ref: "Board", required: true, index: true },
    authorId: { type: ObjectId, ref: "User", required: true },
    text: { type: String, required: true },
    editedAt: { type: Date, default: null },
    via: { type: String, default: undefined },
  },
  { timestamps: true },
);
commentSchema.index({ cardId: 1, createdAt: 1 });

const activitySchema = new Schema<ActivityDoc>(
  {
    cardId: { type: ObjectId, ref: "Card", required: true },
    boardId: { type: ObjectId, ref: "Board", required: true, index: true },
    actorId: { type: ObjectId, ref: "User", default: null },
    kind: { type: String, enum: ACTIVITY_KINDS, required: true },
    from: { type: String, default: null },
    to: { type: String, default: null },
    added: { type: [String], default: [] },
    removed: { type: [String], default: [] },
    tagColors: {
      type: [new Schema({ name: String, color: String }, { _id: false })],
      default: undefined,
    },
    via: { type: String, default: undefined },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
activitySchema.index({ cardId: 1, createdAt: 1 });

const feedbackSchema = new Schema<FeedbackDoc>(
  {
    userId: { type: ObjectId, ref: "User", required: true, index: true },
    type: { type: String, enum: FEEDBACK_TYPES, required: true },
    area: { type: String, default: null },
    subject: { type: String, required: true },
    message: { type: String, required: true },
    steps: { type: String, default: null },
    allowReply: { type: Boolean, default: false },
    page: { type: String, default: null },
    userAgent: { type: String, default: null },
    viewport: { type: String, default: null },
    appVersion: { type: String, required: true },
    emailed: { type: Boolean, default: false },
  },
  { timestamps: true },
);

function model<T>(name: string, schema: Schema<T>): Model<T> {
  // This file runs more than once in one server: Next.js dev reloads it, and the page code and the
  // API code each load their own copy. So a model can already exist. Replace it rather than reuse
  // it (a reused model keeps its old schema, and Mongoose silently drops fields it doesn't know
  // when saving). Overwrite instead of deleteModel(): deleteModel also drops the model's collection
  // from the connection, so a copy still held by other code is never told when the connection
  // reopens and buffers every query until it times out (seen after Atlas reconnects).
  return mongoose.model<T>(name, schema, undefined, { overwriteModels: true });
}

export const UserModel = model("User", userSchema);
export const EmailTokenModel = model("EmailToken", emailTokenSchema);
export const SignInFailureModel = model("SignInFailure", signInFailureSchema);
export const RateLimitModel = model("RateLimit", rateLimitSchema);
export const ApiTokenModel = model("ApiToken", apiTokenSchema);
export const OrganizationModel = model("Organization", organizationSchema);
export const ProjectModel = model("Project", projectSchema);
export const BoardModel = model("Board", boardSchema);
export const BoardTemplateModel = model("BoardTemplate", boardTemplateSchema);
export const ListModel = model("List", listSchema);
export const CardModel = model("Card", cardSchema);
export const CommentModel = model("Comment", commentSchema);
export const ActivityModel = model("Activity", activitySchema);
export const FeedbackModel = model("Feedback", feedbackSchema);
