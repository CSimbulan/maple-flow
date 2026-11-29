import { graphql, type ExecutionResult } from "graphql";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  AccountError,
  changePassword,
  activeSignInMethods,
  allowOAuthSignIn,
  avatarOptions,
  checkPassword,
  chooseAvatar,
  currentSessionState,
  recordSignIn,
  requestPasswordEmail,
  resendVerification,
  resetPassword,
  setPassword,
  shouldAskForAvatar,
  SIGN_IN_LIMIT,
  TooManySignInAttempts,
  signUp,
  startLink,
  unlinkProvider,
  verifyEmail,
} from "../src/server/auth/accounts";
import { connectDb } from "../src/server/db/connect";
import {
  EmailTokenModel,
  SignInFailureModel,
  UserModel,
  type UserDoc,
} from "../src/server/db/models";
import { ensureWorkspace } from "../src/server/db/workspace";
import { outbox } from "../src/server/email";
import { createContext } from "../src/server/graphql/context";
import { schema } from "../src/server/graphql/schema";

const BASE = "http://localhost:3000";
let mongo: MongoMemoryServer;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  // accounts.ts connects with MONGODB_URI itself.
  process.env.MONGODB_URI = mongo.getUri("maple-flow-auth-test");
  await connectDb(process.env.MONGODB_URI);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await mongoose.connection.db!.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
  outbox.length = 0;
});

const userByEmail = (email: string) => UserModel.findOne({ email }).lean<UserDoc>().orFail();

/** The token in the last emailed link to `path`. */
function lastLinkToken(path: string): string {
  const email = outbox.at(-1);
  const match = email && new RegExp(`${path}\\?token=([\\w-]+)`).exec(email.text);
  if (!match) throw new Error(`No ${path} link in the last email`);
  return decodeURIComponent(match[1]);
}

/** Pretend the last email of `kind` went out over a minute ago, so another can be sent. */
const ageTokens = () =>
  // The raw collection: Mongoose won't update createdAt, which timestamps make immutable.
  EmailTokenModel.collection.updateMany(
    {},
    { $set: { createdAt: new Date(Date.now() - 120_000) } },
  );

const SIGN_UP = { name: "Ann", email: "Ann@Example.com", password: "correct horse" };

describe("signing up with email and password", () => {
  it("creates an unconfirmed account and emails a confirmation link", async () => {
    const result = await signUp(SIGN_UP, BASE);
    expect(result.status).toBe("created");
    const user = await userByEmail("ann@example.com");
    expect(user.name).toBe("Ann");
    expect(user.emailVerifiedAt).toBeNull();
    expect(user.signInMethods).toEqual(["password"]);
    expect(outbox).toHaveLength(1);
    expect(outbox[0].to).toBe("ann@example.com");
    expect(outbox[0].text).toContain(`${BASE}/verify-email?token=`);
    expect((await currentSessionState(user._id.toString()))?.verified).toBe(false);
  });

  it("confirms the email once per link", async () => {
    await signUp(SIGN_UP, BASE);
    const token = lastLinkToken("/verify-email");
    expect(await verifyEmail(token)).not.toBeNull();
    expect((await userByEmail("ann@example.com")).emailVerifiedAt).toBeInstanceOf(Date);
    expect(await verifyEmail(token)).toBeNull();
    expect(await verifyEmail("not-a-token")).toBeNull();
  });

  it("rejects bad input and taken emails", async () => {
    await expect(signUp({ ...SIGN_UP, password: "short" }, BASE)).rejects.toThrow(AccountError);
    await expect(signUp({ ...SIGN_UP, email: "nope" }, BASE)).rejects.toThrow(AccountError);
    await signUp(SIGN_UP, BASE);
    await expect(signUp(SIGN_UP, BASE)).rejects.toThrow("already uses this email");
  });

  it("won't set a password on a Google or GitHub account, but emails its owner a link", async () => {
    await recordSignIn("ann@example.com", "google", { name: "Ann G" });
    const result = await signUp(SIGN_UP, BASE);
    expect(result).toEqual({ status: "check-inbox", email: "sent" });
    expect((await userByEmail("ann@example.com")).passwordHash).toBeUndefined();
    expect(outbox.at(-1)!.text).toContain("/reset-password?token=");
  });

  it("limits resends to one a minute", async () => {
    await signUp(SIGN_UP, BASE);
    const { _id } = await userByEmail("ann@example.com");
    expect(await resendVerification(_id.toString(), BASE)).toBe("throttled");
    await ageTokens();
    expect(await resendVerification(_id.toString(), BASE)).toBe("sent");
    expect(outbox).toHaveLength(2);
  });
});

describe("when the email service refuses", () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    process.env.BREVO_API_KEY = "test-key";
    process.env.EMAIL_FROM = "Maple Flow <hello@example.com>";
    globalThis.fetch = (async () =>
      new Response('{"code":"unauthorized"}', { status: 401 })) as typeof fetch;
  });
  afterEach(() => {
    delete process.env.BREVO_API_KEY;
    delete process.env.EMAIL_FROM;
    globalThis.fetch = realFetch;
  });

  it("still creates the account, and Resend can try again straight away", async () => {
    const quiet = console.error;
    console.error = () => {};
    try {
      const result = await signUp(SIGN_UP, BASE);
      expect(result).toMatchObject({ status: "created", email: "failed" });
      const { _id } = await userByEmail("ann@example.com");
      // No token left behind, so Resend isn't held back by the one-a-minute limit.
      expect(await EmailTokenModel.countDocuments()).toBe(0);
      expect(await resendVerification(_id.toString(), BASE)).toBe("failed");
    } finally {
      console.error = quiet;
    }
  });
});

describe("signing in with a password", () => {
  it("accepts the right password only", async () => {
    await signUp(SIGN_UP, BASE);
    expect((await checkPassword("ANN@example.com", "correct horse"))?.email).toBe(
      "ann@example.com",
    );
    expect(await checkPassword("ann@example.com", "wrong horse")).toBeNull();
    expect(await checkPassword("bob@example.com", "correct horse")).toBeNull();
  });

  it("isn't possible for an account with no password", async () => {
    await recordSignIn("ann@example.com", "github");
    expect(await checkPassword("ann@example.com", "anything at all")).toBeNull();
  });

  const guessWrong = async (email: string, times: number) => {
    for (let i = 0; i < times; i++) expect(await checkPassword(email, `guess ${i}`)).toBeNull();
  };

  it("pauses after too many wrong passwords, even for the right one", async () => {
    await signUp(SIGN_UP, BASE);
    await guessWrong("ann@example.com", SIGN_IN_LIMIT.failures);
    await expect(checkPassword("ANN@example.com", "correct horse")).rejects.toBeInstanceOf(
      TooManySignInAttempts,
    );
    // Another email isn't affected.
    expect(await checkPassword("bob@example.com", "anything")).toBeNull();
  });

  it("counts emails with no account the same way", async () => {
    await guessWrong("nobody@example.com", SIGN_IN_LIMIT.failures);
    await expect(checkPassword("nobody@example.com", "x")).rejects.toBeInstanceOf(
      TooManySignInAttempts,
    );
  });

  it("starts over when the window ends, and after a right password", async () => {
    await signUp(SIGN_UP, BASE);
    await guessWrong("ann@example.com", SIGN_IN_LIMIT.failures);
    // The window ends (MongoDB's TTL monitor may not have removed the record yet).
    await SignInFailureModel.updateOne(
      { email: "ann@example.com" },
      { expiresAt: new Date(Date.now() - 1000) },
    );
    await guessWrong("ann@example.com", SIGN_IN_LIMIT.failures - 1);
    expect(await checkPassword("ann@example.com", "correct horse")).not.toBeNull();
    expect(await SignInFailureModel.countDocuments()).toBe(0);
    await guessWrong("ann@example.com", SIGN_IN_LIMIT.failures - 1);
    expect(await checkPassword("ann@example.com", "correct horse")).not.toBeNull();
  });

  it("starts over after a password reset", async () => {
    await signUp(SIGN_UP, BASE);
    await guessWrong("ann@example.com", SIGN_IN_LIMIT.failures);
    await requestPasswordEmail("ann@example.com", BASE);
    expect(await resetPassword(lastLinkToken("/reset-password"), "brand new password")).toBe(
      "ann@example.com",
    );
    expect(await checkPassword("ann@example.com", "brand new password")).not.toBeNull();
  });
});

describe("password links", () => {
  it("say the same thing whether or not the account exists", async () => {
    await expect(requestPasswordEmail("nobody@example.com", BASE)).resolves.toBeUndefined();
    expect(outbox).toHaveLength(0);
    await expect(requestPasswordEmail("bad", BASE)).rejects.toThrow(AccountError);
  });

  it("let a Google user add a password, confirming the email", async () => {
    await recordSignIn("ann@example.com", "google");
    await requestPasswordEmail("ann@example.com", BASE);
    const token = lastLinkToken("/reset-password");
    expect(await resetPassword(token, "new password 1")).toBe("ann@example.com");
    const user = await userByEmail("ann@example.com");
    expect(user.signInMethods).toEqual(["google", "password"]);
    expect(await checkPassword("ann@example.com", "new password 1")).not.toBeNull();
    // The link only works once.
    expect(await resetPassword(token, "another password")).toBeNull();
  });

  it("reset a password, confirm the email and sign out other sessions", async () => {
    await signUp(SIGN_UP, BASE);
    const before = await userByEmail("ann@example.com");
    await ageTokens();
    await requestPasswordEmail("ann@example.com", BASE);
    await resetPassword(lastLinkToken("/reset-password"), "brand new pass");
    const after = await userByEmail("ann@example.com");
    expect(after.emailVerifiedAt).toBeInstanceOf(Date);
    expect(after.sessionVersion).toBe((before.sessionVersion ?? 0) + 1);
    expect(await checkPassword("ann@example.com", "correct horse")).toBeNull();
  });

  it("expire", async () => {
    await signUp(SIGN_UP, BASE);
    await ageTokens();
    await requestPasswordEmail("ann@example.com", BASE);
    await EmailTokenModel.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await resetPassword(lastLinkToken("/reset-password"), "brand new pass")).toBeNull();
  });
});

describe("the Account page's password form", () => {
  it("changes a password with the current one, signing out other sessions", async () => {
    await signUp(SIGN_UP, BASE);
    const { _id, sessionVersion } = await userByEmail("ann@example.com");
    await expect(changePassword(_id.toString(), "wrong one!", "next password")).rejects.toThrow(
      "current password is wrong",
    );
    await changePassword(_id.toString(), "correct horse", "next password");
    expect(await checkPassword("ann@example.com", "next password")).not.toBeNull();
    expect((await userByEmail("ann@example.com")).sessionVersion).toBe((sessionVersion ?? 0) + 1);
  });

  it("sets a first password for a confirmed Google user only", async () => {
    await recordSignIn("ann@example.com", "google");
    const { _id } = await userByEmail("ann@example.com");
    await setPassword(_id.toString(), "first password");
    expect(await checkPassword("ann@example.com", "first password")).not.toBeNull();
    await expect(setPassword(_id.toString(), "second password")).rejects.toThrow(
      "already has a password",
    );
  });
});

describe("verified sign-ins", () => {
  it("keep users from before confirmation confirmed, without signing them out", async () => {
    await UserModel.create({ email: "old@example.com", name: "Old" });
    const first = await recordSignIn("old@example.com", "google");
    const second = await recordSignIn("old@example.com", "github");
    expect(first).toMatchObject({ verified: true, sv: 0 });
    expect(second.sv).toBe(0);
  });

  it("take over an unconfirmed password account: no password, sessions ended", async () => {
    // Someone signs up with Ann's email but can't confirm it...
    await signUp({ ...SIGN_UP, password: "attacker pass" }, BASE);
    const squatter = await currentSessionState(
      (await userByEmail("ann@example.com"))._id.toString(),
    );
    // ...then Ann signs in with Google.
    const ann = await recordSignIn("ann@example.com", "google", { name: "Ann" });
    expect(ann.uid).toBe(squatter!.uid);
    expect(ann.verified).toBe(true);
    expect(ann.sv).toBe(squatter!.sv + 1);
    const user = await userByEmail("ann@example.com");
    expect(user.passwordHash).toBeUndefined();
    expect(user.signInMethods).toEqual(["google"]);
    expect(await checkPassword("ann@example.com", "attacker pass")).toBeNull();
    // The squatter's confirmation link no longer works either.
    expect(await EmailTokenModel.countDocuments()).toBe(0);
  });

  it("don't touch a confirmed password account", async () => {
    await signUp(SIGN_UP, BASE);
    await verifyEmail(lastLinkToken("/verify-email"));
    const before = await userByEmail("ann@example.com");
    const state = await recordSignIn("ann@example.com", "google");
    expect(state.sv).toBe(before.sessionVersion ?? 0);
    expect(await checkPassword("ann@example.com", "correct horse")).not.toBeNull();
    expect((await userByEmail("ann@example.com")).signInMethods).toEqual(["password", "google"]);
  });
});

describe("inviting people", () => {
  async function run(userId: string, source: string, variableValues: Record<string, unknown>) {
    const result = (await graphql({
      schema,
      source,
      variableValues,
      contextValue: createContext(userId),
    })) as ExecutionResult<Record<string, unknown>>;
    return result;
  }

  it("only finds confirmed accounts", async () => {
    const owner = (await recordSignIn("owner@example.com", "google")).uid;
    await ensureWorkspace(owner);
    const orgId = (await run(owner, `{ workspaces { id } }`, {})).data!.workspaces as {
      id: string;
    }[];
    await signUp({ ...SIGN_UP, email: "new@example.com" }, BASE);
    const ADD = `mutation ($o: ID!, $e: String!) { addWorkspaceMember(workspaceId: $o, email: $e) { id } }`;

    const refused = await run(owner, ADD, { o: orgId[0].id, e: "new@example.com" });
    expect(refused.errors?.[0].message).toMatch(/No one with that email/);

    await verifyEmail(lastLinkToken("/verify-email"));
    const added = await run(owner, ADD, { o: orgId[0].id, e: "new@example.com" });
    expect(added.errors).toBeUndefined();
  });
});

describe("names and avatars", () => {
  const G = "https://example.com/google.png";
  const H = "https://example.com/github.png";

  it("are set when the account is created, not by later sign-ins", async () => {
    await recordSignIn("ann@example.com", "google", { name: "Ann Google", image: G });
    await recordSignIn("ann@example.com", "github", { name: "ann-gh", image: H });
    await recordSignIn("ann@example.com", "google", { name: "Ann G2", image: `${G}?v=2` });
    const user = await userByEmail("ann@example.com");
    expect(user.name).toBe("Ann Google");
    expect(user.image).toBe(G);
    // Each provider's latest photo is kept to choose from.
    expect(user.providerImages).toEqual({ google: `${G}?v=2`, github: H });
    expect(avatarOptions(user)).toEqual([
      { source: "google", image: `${G}?v=2` },
      { source: "github", image: H },
      { source: "initials", image: null },
    ]);
  });

  it("asks a new account once, and remembers the choice", async () => {
    await recordSignIn("ann@example.com", "google", { name: "Ann", image: G });
    const user = await userByEmail("ann@example.com");
    expect(shouldAskForAvatar(user)).toBe(true);
    await chooseAvatar(user._id.toString(), "initials");
    const chosen = await userByEmail("ann@example.com");
    expect(chosen.image).toBeNull();
    expect(shouldAskForAvatar(chosen)).toBe(false);
    // A later sign-in doesn't bring the photo back.
    await recordSignIn("ann@example.com", "google", { name: "Ann", image: G });
    expect((await userByEmail("ann@example.com")).image).toBeNull();
    await expect(chooseAvatar(user._id.toString(), "github")).rejects.toThrow(AccountError);
  });

  it("asks a password account once a Google or GitHub photo comes along", async () => {
    await signUp(SIGN_UP, BASE);
    expect(shouldAskForAvatar(await userByEmail("ann@example.com"))).toBe(false);
    await verifyEmail(lastLinkToken("/verify-email"));
    await recordSignIn("ann@example.com", "github", { name: "ann-gh", image: H });
    const user = await userByEmail("ann@example.com");
    expect(user.name).toBe("Ann");
    expect(user.image).toBeNull();
    expect(shouldAskForAvatar(user)).toBe(true);
  });

  it("leave accounts from before alone: no question, photo kept", async () => {
    await UserModel.create({ email: "old@example.com", name: "Old", image: "old.png" });
    await recordSignIn("old@example.com", "google", { name: "New Name", image: G });
    const user = await userByEmail("old@example.com");
    expect(user).toMatchObject({ name: "Old", image: "old.png" });
    expect(shouldAskForAvatar(user)).toBe(false);
  });

  it("are replaced when a verified sign-in takes over an unconfirmed account", async () => {
    await signUp({ ...SIGN_UP, name: "Squatter" }, BASE);
    await recordSignIn("ann@example.com", "google", { name: "Ann", image: G });
    const user = await userByEmail("ann@example.com");
    expect(user).toMatchObject({ name: "Ann", image: G });
    expect(shouldAskForAvatar(user)).toBe(true);
  });
});

describe("unlinking and linking Google or GitHub", () => {
  const GOOGLE_ID = "google-ann-1";
  const GITHUB_ID = "github-ann-1";

  /** Ann with Google and GitHub (both matched by email), and optionally a password. */
  async function ann(password = false) {
    await recordSignIn("ann@example.com", "google", { name: "Ann", image: "g.png" }, GOOGLE_ID);
    await recordSignIn("ann@example.com", "github", { name: "Ann", image: "h.png" }, GITHUB_ID);
    const user = await userByEmail("ann@example.com");
    if (password) await setPassword(user._id.toString(), "ann password 1");
    return user._id.toString();
  }

  it("remembers the Google or GitHub account that matched by email", async () => {
    await ann();
    const user = await userByEmail("ann@example.com");
    expect(user.linkedAccounts?.map((a) => a.key).sort()).toEqual([
      `github:${GITHUB_ID}`,
      `google:${GOOGLE_ID}`,
    ]);
  });

  it("refuses an unlinked provider's sign-ins, keeping the avatar", async () => {
    const id = await ann();
    await unlinkProvider(id, "google");
    expect(await allowOAuthSignIn("google", GOOGLE_ID, "ann@example.com", undefined)).toBe(
      "unlinked",
    );
    expect(await allowOAuthSignIn("github", GITHUB_ID, "Ann@Example.com", undefined)).toBe(true);
    const user = await userByEmail("ann@example.com");
    expect(user.image).toBe("g.png");
    expect(user.linkedAccounts?.map((a) => a.provider)).toEqual(["github"]);
    expect(activeSignInMethods(user)).toEqual(["github"]);
  });

  it("won't unlink the last way to sign in", async () => {
    const id = await ann();
    await unlinkProvider(id, "google");
    await expect(unlinkProvider(id, "github")).rejects.toThrow("only way to sign in");
    await setPassword(id, "now a password");
    await unlinkProvider(id, "github");
    expect(activeSignInMethods(await userByEmail("ann@example.com"))).toEqual(["password"]);
    await expect(unlinkProvider(id, "twitter")).rejects.toThrow(AccountError);
  });

  it("links again through a Link started on the Account page", async () => {
    const id = await ann(true);
    await unlinkProvider(id, "google");
    const cookie = await startLink(id, "google");
    expect(await allowOAuthSignIn("google", GOOGLE_ID, "ann@example.com", cookie)).toBe(true);
    expect(activeSignInMethods(await userByEmail("ann@example.com"))).toContain("google");
    // The link request is used up.
    await unlinkProvider(id, "google");
    expect(await allowOAuthSignIn("google", GOOGLE_ID, "ann@example.com", cookie)).toBe("unlinked");
  });

  it("links a Google account with a different email, which then signs in here", async () => {
    const id = await ann(true);
    const cookie = await startLink(id, "google");
    expect(await allowOAuthSignIn("google", "google-work", "ann@work.example", cookie)).toBe(true);
    // Signing in with it (now or later, even without the cookie) reaches Ann's account...
    const state = await recordSignIn(
      "ann@work.example",
      "google",
      { name: "Ann W" },
      "google-work",
    );
    expect(state.uid).toBe(id);
    expect(await allowOAuthSignIn("google", "google-work", "ann@work.example", undefined)).toBe(
      true,
    );
    // ...and creates no account for the work email. It replaced her personal Google account.
    expect(await UserModel.exists({ email: "ann@work.example" })).toBeNull();
    const user = await userByEmail("ann@example.com");
    expect(user.linkedAccounts?.find((a) => a.provider === "google")).toMatchObject({
      providerAccountId: "google-work",
      email: "ann@work.example",
    });
  });

  it("keeps a linked account when another matches by email", async () => {
    const id = await ann(true);
    await allowOAuthSignIn(
      "google",
      "google-work",
      "ann@work.example",
      await startLink(id, "google"),
    );
    // She signs in from the sign-in page with her personal Google (matches her email)...
    expect((await recordSignIn("ann@example.com", "google", {}, GOOGLE_ID)).uid).toBe(id);
    // ...and her work Google still signs in to her account.
    expect((await recordSignIn("ann@work.example", "google", {}, "google-work")).uid).toBe(id);
    expect(await UserModel.exists({ email: "ann@work.example" })).toBeNull();
  });

  it("won't link a Google account that already signs in to someone else", async () => {
    const id = await ann(true);
    // Bob signs in with his Google account (matched by his email).
    await recordSignIn("bob@example.com", "google", { name: "Bob" }, "google-bob");
    const cookie = await startLink(id, "google");
    expect(await allowOAuthSignIn("google", "google-bob", "bob@example.com", cookie)).toBe(
      "already-linked",
    );
    // Bob's account from before linked accounts were recorded: refused by its email too.
    await UserModel.create({ email: "cat@example.com", name: "Cat", signInMethods: ["google"] });
    const again = await startLink(id, "google");
    expect(await allowOAuthSignIn("google", "google-cat", "cat@example.com", again)).toBe(
      "already-linked",
    );
  });

  it("ignores forged, expired or other-provider link cookies", async () => {
    const id = await ann(true);
    await unlinkProvider(id, "google");
    const real = await startLink(id, "google");
    const forged = `google.${id}.not-the-token`;
    expect(await allowOAuthSignIn("google", GOOGLE_ID, "ann@example.com", forged)).toBe("unlinked");
    expect(
      await allowOAuthSignIn(
        "google",
        GOOGLE_ID,
        "ann@example.com",
        real.replace("google", "github"),
      ),
    ).toBe("unlinked");
    await UserModel.updateOne(
      { _id: id },
      { $set: { "linkRequest.expiresAt": new Date(Date.now() - 1000) } },
    );
    expect(await allowOAuthSignIn("google", GOOGLE_ID, "ann@example.com", real)).toBe("unlinked");
  });
});
