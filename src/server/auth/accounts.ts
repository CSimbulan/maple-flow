import { Types } from "mongoose";
import { z } from "zod";
import { connectDb } from "../db/connect";
import {
  AVATAR_PROVIDERS,
  EmailTokenModel,
  SignInFailureModel,
  UserModel,
  isEmailVerified,
  linkedAccountKey,
  type AvatarProvider,
  type EmailTokenDoc,
  type EmailTokenKind,
  type UserDoc,
} from "../db/models";
import { passwordEmailMessage, sendEmail, verifyEmailMessage } from "../email";
import { hashPassword, hashToken, newToken, passwordSchema, verifyPassword } from "./passwords";

// Email-and-password accounts: sign-up, confirming the email, setting and changing passwords,
// and what happens to the user record at each sign-in. Framework-free (no next/* or Auth.js), so
// tests call these directly.
//
// The rule that keeps accounts safe: an email only joins accounts once it's proven. OAuth
// emails count only when the provider has verified them; a password sign-up proves its email
// with the confirmation link; and a verified sign-in for an unconfirmed password account takes
// the account over (removing the password and signing out its sessions), so nobody can
// pre-register someone else's email.

/** A problem to show the person (wrong password, email taken...). */
export class AccountError extends Error {}

const LIFETIME: Record<EmailTokenKind, number> = {
  verify: 24 * 60 * 60 * 1000,
  password: 60 * 60 * 1000,
};
/** At most one email of each kind per user per minute. */
const RESEND_AFTER_MS = 60 * 1000;

export const emailSchema = z.email("Enter a valid email address").transform((e) => e.toLowerCase());
export const nameSchema = z.string().trim().min(1, "Enter your name").max(100);

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new AccountError(result.error.issues[0]?.message ?? "Invalid input");
  return result.data;
}

/**
 * A fresh link token of `kind` for the user, replacing any earlier one. Null if one was issued
 * less than a minute ago (so the link can't be used to flood an inbox).
 */
async function issueToken(userId: Types.ObjectId, kind: EmailTokenKind): Promise<string | null> {
  const recent = await EmailTokenModel.exists({
    userId,
    kind,
    createdAt: { $gt: new Date(Date.now() - RESEND_AFTER_MS) },
  });
  if (recent) return null;
  await EmailTokenModel.deleteMany({ userId, kind });
  const { token, tokenHash } = newToken();
  await EmailTokenModel.create({
    userId,
    kind,
    tokenHash,
    expiresAt: new Date(Date.now() + LIFETIME[kind]),
  });
  return token;
}

/** The live token's user, consuming the token. Null if it's unknown or expired. */
async function consumeToken(token: string, kind: EmailTokenKind): Promise<Types.ObjectId | null> {
  const doc = await EmailTokenModel.findOneAndDelete({
    tokenHash: hashToken(token),
    kind,
  }).lean<EmailTokenDoc>();
  // Expired tokens may linger until MongoDB's TTL monitor next runs.
  if (!doc || doc.expiresAt.getTime() < Date.now()) return null;
  return doc.userId;
}

const link = (baseUrl: string, path: string, token: string) =>
  `${baseUrl.replace(/\/$/, "")}${path}?token=${encodeURIComponent(token)}`;

/** How an attempt to email a link went. */
export type EmailOutcome = "sent" | "throttled" | "failed";

/**
 * Email a fresh link of `kind`. A failed send (the email service is down or refuses) is logged
 * and reported, never thrown, so it can't break sign-up; its token is dropped so the person can
 * try again straight away.
 */
async function emailLink(
  user: UserDoc,
  kind: EmailTokenKind,
  baseUrl: string,
): Promise<EmailOutcome> {
  const token = await issueToken(user._id, kind);
  if (!token) return "throttled";
  const message =
    kind === "verify"
      ? verifyEmailMessage(user.email, link(baseUrl, "/verify-email", token))
      : passwordEmailMessage(user.email, link(baseUrl, "/reset-password", token));
  try {
    await sendEmail(message);
    return "sent";
  } catch (err) {
    console.error(`[email] Couldn't send the ${kind} email:`, err);
    await EmailTokenModel.deleteMany({ userId: user._id, kind });
    return "failed";
  }
}

export type SignUpResult =
  /** A new, unconfirmed account; the confirmation email `email` says how sending went. */
  | { status: "created"; userId: string; email: EmailOutcome }
  /** The email already signs in with Google or GitHub; a set-password link was emailed. */
  | { status: "check-inbox"; email: EmailOutcome };

export async function signUp(
  input: { name: unknown; email: unknown; password: unknown },
  baseUrl: string,
): Promise<SignUpResult> {
  await connectDb();
  const name = parse(nameSchema, input.name);
  const email = parse(emailSchema, input.email);
  const password = parse(passwordSchema, input.password);

  const existing = await UserModel.findOne({ email }).lean<UserDoc>();
  if (existing?.passwordHash) {
    throw new AccountError("An account already uses this email. Sign in instead.");
  }
  if (existing) {
    // Set nothing: only the owner of the email may add a password to that account.
    return { status: "check-inbox", email: await emailLink(existing, "password", baseUrl) };
  }
  const passwordHash = await hashPassword(password);
  let user: UserDoc;
  try {
    user = (
      await UserModel.create({
        email,
        name,
        passwordHash,
        emailVerifiedAt: null,
        sessionVersion: 0,
        signInMethods: ["password"],
        // Initials for now; they're asked once a Google or GitHub photo comes along.
        image: null,
        avatarChosenAt: null,
      })
    ).toObject() as UserDoc;
  } catch (err) {
    // Someone signed up with the same email a moment ago.
    if ((err as { code?: number }).code === 11000) {
      throw new AccountError("An account already uses this email. Sign in instead.");
    }
    throw err;
  }
  const sent = await emailLink(user, "verify", baseUrl);
  return { status: "created", userId: user._id.toString(), email: sent };
}

/** Email the confirmation link again (at most once a minute). Null if there's nothing to confirm. */
export async function resendVerification(
  userId: string,
  baseUrl: string,
): Promise<EmailOutcome | null> {
  await connectDb();
  const user = await UserModel.findById(userId).lean<UserDoc>();
  if (!user || isEmailVerified(user)) return null;
  return emailLink(user, "verify", baseUrl);
}

/** Confirm the email the link was sent to. The user's id, or null for a bad or expired link. */
export async function verifyEmail(token: string): Promise<string | null> {
  await connectDb();
  const userId = await consumeToken(token, "verify");
  if (!userId) return null;
  await UserModel.updateOne(
    { _id: userId, emailVerifiedAt: { $type: "null" } },
    { $set: { emailVerifiedAt: new Date() } },
  );
  return userId.toString();
}

/**
 * Email a set-password link if an account uses `email`. Says nothing either way, so the form
 * can't be used to find out who has an account.
 */
export async function requestPasswordEmail(email: unknown, baseUrl: string): Promise<void> {
  await connectDb();
  const parsed = emailSchema.safeParse(email);
  if (!parsed.success) throw new AccountError("Enter a valid email address");
  const user = await UserModel.findOne({ email: parsed.data }).lean<UserDoc>();
  // A failed send is logged but not reported: the answer must not depend on whether the account
  // exists.
  if (user) await emailLink(user, "password", baseUrl);
}

/**
 * Set the password from an emailed link. The link proves the email, so it's confirmed too, and
 * every existing session is signed out. Returns the email to sign in with, or null for a bad or
 * expired link.
 */
export async function resetPassword(token: string, password: unknown): Promise<string | null> {
  await connectDb();
  const next = parse(passwordSchema, password);
  const userId = await consumeToken(token, "password");
  if (!userId) return null;
  const user = await UserModel.findByIdAndUpdate(
    userId,
    {
      $set: { passwordHash: await hashPassword(next) },
      $inc: { sessionVersion: 1 },
      $addToSet: { signInMethods: "password" },
    },
    { returnDocument: "after" },
  ).lean<UserDoc>();
  if (!user) return null;
  if (user.emailVerifiedAt === null) {
    await UserModel.updateOne({ _id: userId }, { $set: { emailVerifiedAt: new Date() } });
  }
  // A reset is the way out of too many wrong passwords (TooManySignInAttempts says so).
  await SignInFailureModel.deleteOne({ email: user.email });
  return user.email;
}

/** Change the password from the Account page. Signs out the person's other sessions. */
export async function changePassword(userId: string, current: unknown, next: unknown) {
  await connectDb();
  const password = parse(passwordSchema, next);
  const user = await UserModel.findById(userId).lean<UserDoc>();
  if (!user?.passwordHash) throw new AccountError("This account has no password yet");
  if (typeof current !== "string" || !(await verifyPassword(current, user.passwordHash))) {
    throw new AccountError("Your current password is wrong");
  }
  await UserModel.updateOne(
    { _id: user._id },
    { $set: { passwordHash: await hashPassword(password) }, $inc: { sessionVersion: 1 } },
  );
}

/**
 * Add a password to an account that has none (someone who signed up with Google or GitHub),
 * from the Account page. Their email must be confirmed.
 */
export async function setPassword(userId: string, next: unknown) {
  await connectDb();
  const password = parse(passwordSchema, next);
  const user = await UserModel.findById(userId).lean<UserDoc>();
  if (!user) throw new AccountError("Account not found");
  if (user.passwordHash) throw new AccountError("This account already has a password");
  if (!isEmailVerified(user)) throw new AccountError("Confirm your email first");
  await UserModel.updateOne(
    { _id: user._id, passwordHash: null }, // also matches a missing field
    {
      $set: { passwordHash: await hashPassword(password) },
      $inc: { sessionVersion: 1 },
      $addToSet: { signInMethods: "password" },
    },
  );
}

/** Rename from the Account page. (A Google or GitHub sign-in later uses that profile's name.) */
export async function updateName(userId: string, name: unknown) {
  await connectDb();
  await UserModel.updateOne({ _id: userId }, { $set: { name: parse(nameSchema, name) } });
}

// A real hash to compare against when no account matches, so a wrong email takes as long as a
// wrong password.
let dummyHash: Promise<string> | null = null;

/** The account for an email-and-password sign-in, or null if either is wrong. */
/** Wrong passwords allowed for one email in a window, before sign-in pauses until it ends. */
export const SIGN_IN_LIMIT = { failures: 10, windowMs: 15 * 60 * 1000 };

/** Too many wrong passwords for this email lately: no password is checked until the window ends. */
export class TooManySignInAttempts extends AccountError {
  constructor() {
    super(
      "Too many wrong passwords for this email. Wait 15 minutes and try again, or reset your password.",
    );
  }
}

/**
 * The user whose email and password these are, or null. After SIGN_IN_LIMIT wrong passwords for
 * an email (counted whether or not it has an account, so this doesn't reveal which do), throws
 * TooManySignInAttempts until the window ends, so passwords can't be guessed at speed. A right
 * password clears the count.
 */
export async function checkPassword(email: unknown, password: unknown): Promise<UserDoc | null> {
  const parsedEmail = emailSchema.safeParse(email);
  if (!parsedEmail.success || typeof password !== "string" || password.length > 128) return null;
  await connectDb();
  const now = new Date();
  const failures = await SignInFailureModel.findOne({
    email: parsedEmail.data,
    expiresAt: { $gt: now },
  }).lean();
  if (failures && failures.count >= SIGN_IN_LIMIT.failures) throw new TooManySignInAttempts();

  const user = await UserModel.findOne({ email: parsedEmail.data }).lean<UserDoc>();
  const ok = user?.passwordHash
    ? await verifyPassword(password, user.passwordHash)
    : // No password to check: take as long as a real check anyway.
      (await verifyPassword(password, await (dummyHash ??= hashPassword("not a real password"))),
      false);
  if (ok) {
    await SignInFailureModel.deleteOne({ email: parsedEmail.data });
    return user;
  }
  await recordSignInFailure(parsedEmail.data, now);
  return null;
}

async function recordSignInFailure(email: string, now: Date) {
  const expiresAt = new Date(now.getTime() + SIGN_IN_LIMIT.windowMs);
  // A window that has ended starts over; otherwise this counts toward the current one.
  const restarted = await SignInFailureModel.updateOne(
    { email, expiresAt: { $lte: now } },
    { $set: { count: 1, expiresAt } },
  );
  if (restarted.matchedCount > 0) return;
  try {
    await SignInFailureModel.updateOne(
      { email },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt } },
      { upsert: true },
    );
  } catch (err) {
    // Two failures at once both tried to create it: count this one on the one that won.
    if ((err as { code?: number }).code !== 11000) throw err;
    await SignInFailureModel.updateOne({ email }, { $inc: { count: 1 } });
  }
}

/** What a session token carries about the user, to notice sign-outs and confirmations. */
export type SessionState = { uid: string; sv: number; verified: boolean };

const stateOf = (user: UserDoc): SessionState => ({
  uid: user._id.toString(),
  sv: user.sessionVersion ?? 0,
  verified: isEmailVerified(user),
});

export type SignInMethod = "google" | "github" | "password" | "dev";

/**
 * Record a sign-in and return the session state. `email` must already be verified for OAuth
 * (the caller checks the provider's flag). A verified sign-in for an account whose email isn't
 * confirmed takes it over: the password set by whoever signed up is removed and their sessions
 * end.
 */
export async function recordSignIn(
  email: string,
  method: SignInMethod,
  profile: { name?: string | null; image?: string | null } = {},
  /** The provider's own id for the Google or GitHub account signing in. */
  providerAccountId?: string,
): Promise<SessionState> {
  await connectDb();
  const address = email.toLowerCase();
  const provider = (AVATAR_PROVIDERS as readonly string[]).includes(method)
    ? (method as AvatarProvider)
    : null;
  const photo: Record<string, string> =
    provider && profile.image ? { [`providerImages.${provider}`]: profile.image } : {};

  // A Google or GitHub account already linked to someone signs in to that account, whatever
  // its email (it may have been linked from the Account page).
  if (provider && providerAccountId) {
    const linked = await UserModel.findOneAndUpdate(
      { "linkedAccounts.key": linkedAccountKey(provider, providerAccountId) },
      { $set: photo, $addToSet: { signInMethods: method } },
      { returnDocument: "after" },
    ).lean<UserDoc>();
    if (linked) return stateOf(linked);
  }

  if (method !== "password") {
    const taken = await UserModel.findOneAndUpdate(
      // Explicit null only: a missing field is a user from before confirmation, already verified.
      { email: address, emailVerifiedAt: { $type: "null" } },
      {
        // The account is theirs now: drop what whoever signed up chose, and ask again.
        $set: {
          emailVerifiedAt: new Date(),
          name: profile.name ?? null,
          image: profile.image ?? null,
          avatarChosenAt: null,
        },
        $unset: { passwordHash: 1 },
        $inc: { sessionVersion: 1 },
        $pull: { signInMethods: "password" },
      },
    ).lean<UserDoc>();
    if (taken) await EmailTokenModel.deleteMany({ userId: taken._id });
  }
  // The name and avatar are set when the account is created; after that only the person changes
  // them. Each provider's latest photo is kept separately, to offer as an avatar.
  const user = await UserModel.findOneAndUpdate(
    { email: address },
    {
      $set: photo,
      $setOnInsert: {
        email: address,
        name: profile.name ?? null,
        image: profile.image ?? null,
        avatarChosenAt: null,
      },
      $addToSet: { signInMethods: method },
    },
    { upsert: true, returnDocument: "after" },
  ).lean<UserDoc>();
  // An account from before names were kept (or a password one) may have none yet.
  if (!user!.name && profile.name) {
    await UserModel.updateOne({ _id: user!._id }, { $set: { name: profile.name } });
  }
  // Remember which Google or GitHub account matched by email, so it keeps signing in here. Not
  // over one linked from the Account page: that would cut off the account they chose.
  const hasLinked = (user!.linkedAccounts ?? []).some((a) => a.provider === provider);
  if (provider && providerAccountId && !hasLinked) {
    await attachAccount(user!._id, provider, providerAccountId, address).catch(() => {
      // Linked to someone else a moment ago (unique index); this sign-in still goes ahead.
    });
  }
  return stateOf(user!);
}

/** Make this the user's linked `provider` account (replacing any other for that provider). */
async function attachAccount(
  userId: Types.ObjectId,
  provider: AvatarProvider,
  providerAccountId: string,
  email: string,
) {
  const key = linkedAccountKey(provider, providerAccountId);
  await UserModel.updateOne({ _id: userId }, { $pull: { linkedAccounts: { provider } } });
  await UserModel.updateOne(
    { _id: userId },
    {
      $push: { linkedAccounts: { provider, providerAccountId, key, email: email.toLowerCase() } },
      $pull: { unlinkedProviders: provider },
    },
  );
}

/** An avatar someone can pick: a provider's photo, or their initials (no image). */
export type AvatarOption = { source: AvatarProvider | "initials"; image: string | null };

/** The avatars this account can use: each provider photo it has, then initials. */
export function avatarOptions(user: UserDoc): AvatarOption[] {
  const photos = AVATAR_PROVIDERS.flatMap((source) => {
    const image = user.providerImages?.[source];
    return image ? [{ source, image }] : [];
  });
  return [...photos, { source: "initials", image: null }];
}

/** Whether to ask them to pick an avatar: a new account that has a photo to choose from. */
export const shouldAskForAvatar = (user: UserDoc) =>
  user.avatarChosenAt === null && avatarOptions(user).length > 1;

/** Use one of `avatarOptions` as their avatar (and stop asking). */
export async function chooseAvatar(userId: string, source: unknown) {
  await connectDb();
  const user = await UserModel.findById(userId).lean<UserDoc>();
  if (!user) throw new AccountError("Account not found");
  const option = avatarOptions(user).find((o) => o.source === source);
  if (!option) throw new AccountError("That picture isn't available");
  await UserModel.updateOne(
    { _id: user._id },
    { $set: { image: option.image, avatarChosenAt: new Date() } },
  );
}

/** The session state now, or null if the user is gone. */
export async function currentSessionState(userId: string): Promise<SessionState | null> {
  if (!Types.ObjectId.isValid(userId)) return null;
  await connectDb();
  const user = await UserModel.findById(userId)
    .select({ sessionVersion: 1, emailVerifiedAt: 1 })
    .lean<UserDoc>();
  return user ? stateOf(user) : null;
}

// ---- Unlinking and relinking Google or GitHub ----

/** The ways this account can sign in now (providers it has used and not unlinked, password). */
export function activeSignInMethods(user: UserDoc): string[] {
  const unlinked = new Set<string>(user.unlinkedProviders ?? []);
  const methods = (user.signInMethods ?? []).filter(
    (m) => m !== "password" && m !== "dev" && !unlinked.has(m),
  );
  return user.passwordHash ? [...methods, "password"] : methods;
}

const LINK_LIFETIME_MS = 10 * 60 * 1000;
const PROVIDER_NAMES: Record<AvatarProvider, string> = { google: "Google", github: "GitHub" };

function parseProvider(value: unknown): AvatarProvider {
  if (!(AVATAR_PROVIDERS as readonly unknown[]).includes(value)) {
    throw new AccountError("Unknown sign-in method");
  }
  return value as AvatarProvider;
}

/**
 * Stop `provider` from signing in to this account until it's linked again. Refused if it would
 * leave no way to sign in. The avatar is left as it is.
 */
export async function unlinkProvider(userId: string, provider: unknown) {
  await connectDb();
  const which = parseProvider(provider);
  const user = await UserModel.findById(userId).lean<UserDoc>();
  if (!user) throw new AccountError("Account not found");
  const remaining = activeSignInMethods(user).filter((m) => m !== which);
  if (remaining.length === 0) {
    throw new AccountError(
      `${PROVIDER_NAMES[which]} is your only way to sign in. Set a password first.`,
    );
  }
  await UserModel.updateOne(
    { _id: user._id },
    { $addToSet: { unlinkedProviders: which }, $pull: { linkedAccounts: { provider: which } } },
  );
}

/**
 * Start linking `provider` from the Account page. Returns the value for the link cookie, which
 * the sign-in callback checks with `allowOAuthSignIn` when the provider sends them back.
 */
export async function startLink(userId: string, provider: unknown): Promise<string> {
  await connectDb();
  const which = parseProvider(provider);
  const { token, tokenHash } = newToken();
  await UserModel.updateOne(
    { _id: userId },
    {
      $set: {
        linkRequest: {
          provider: which,
          tokenHash,
          expiresAt: new Date(Date.now() + LINK_LIFETIME_MS),
        },
      },
    },
  );
  return `${which}.${userId}.${token}`;
}

/** Why a Google or GitHub sign-in was refused, for the error message. */
export type OAuthRefusal = "unlinked" | "already-linked";

/**
 * Whether a verified Google or GitHub sign-in may go ahead, and the linking it implies.
 *
 * - A Link started on the Account page (`linkCookie`, from `startLink`) attaches this provider
 *   account to that user, whatever its email, unless it already signs in to another user.
 * - Otherwise a linked provider account signs in to its user, and an unlinked provider matching
 *   by email is refused until it's linked again.
 */
export async function allowOAuthSignIn(
  provider: AvatarProvider,
  providerAccountId: string,
  email: string,
  linkCookie: string | undefined,
): Promise<true | OAuthRefusal> {
  await connectDb();
  const key = linkedAccountKey(provider, providerAccountId);
  const owner = await UserModel.findOne({ "linkedAccounts.key": key }).lean<UserDoc>();
  const emailUser = await UserModel.findOne({ email: email.toLowerCase() }).lean<UserDoc>();

  const [cookieProvider, cookieUserId, token] = (linkCookie ?? "").split(".");
  if (cookieProvider === provider && token && Types.ObjectId.isValid(cookieUserId ?? "")) {
    const requester = await UserModel.findById(cookieUserId).lean<UserDoc>();
    const request = requester?.linkRequest;
    const valid =
      !!request &&
      request.provider === provider &&
      request.tokenHash === hashToken(token) &&
      request.expiresAt.getTime() > Date.now();
    if (valid) {
      await UserModel.updateOne({ _id: requester!._id }, { $set: { linkRequest: null } });
      const isRequester = (u: UserDoc | null) => !!u && u._id.equals(requester!._id);
      if (owner && !isRequester(owner)) return "already-linked";
      // Another user with this email already signs in with it (linked by email).
      const signsInElsewhere =
        !!emailUser &&
        !isRequester(emailUser) &&
        (emailUser.signInMethods ?? []).includes(provider) &&
        !(emailUser.unlinkedProviders ?? []).includes(provider) &&
        !(emailUser.linkedAccounts ?? []).some((a) => a.provider === provider && a.key !== key);
      if (signsInElsewhere) return "already-linked";
      try {
        await attachAccount(requester!._id, provider, providerAccountId, email);
      } catch {
        return "already-linked"; // linked to someone else a moment ago
      }
      return true;
    }
  }
  if (owner) return true;
  return emailUser?.unlinkedProviders?.includes(provider) ? "unlinked" : true;
}
