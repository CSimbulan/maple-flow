import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { areaForPath, FEEDBACK_LIMIT, feedbackHref } from "../src/lib/feedback";
import { connectDb } from "../src/server/db/connect";
import { FeedbackModel, UserModel, type FeedbackDoc } from "../src/server/db/models";
import { outbox } from "../src/server/email";
import {
  FeedbackError,
  sendFeedback,
  TOO_MUCH_FEEDBACK,
  type FeedbackInput,
} from "../src/server/feedback";

let mongo: MongoMemoryServer;
let ann: string;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  // feedback.ts connects with MONGODB_URI itself.
  process.env.MONGODB_URI = mongo.getUri("maple-flow-feedback-test");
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
  vi.stubEnv("CONTACT_EMAIL", "owner@example.com");
  vi.stubEnv("AUTH_URL", "https://mapleflow.test");
  vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "");
  // No key: emails go to the outbox instead of Brevo.
  vi.stubEnv("BREVO_API_KEY", "");
  ann = (await UserModel.create({ email: "ann@example.com", name: "Ann" }))._id.toString();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const saved = () => FeedbackModel.find().lean<FeedbackDoc[]>();

/** A report with every required field, changed by `changes`. */
const report = (changes: Partial<FeedbackInput> = {}): FeedbackInput => ({
  type: "IDEA",
  subject: "Calendar view",
  message: "Please add one.",
  allowReply: true,
  ...changes,
});

describe("sendFeedback", () => {
  it("saves a bug report and emails it to CONTACT_EMAIL, with replies going to the sender", async () => {
    await sendFeedback(
      ann,
      {
        type: "BUG",
        area: "Boards & Cards",
        subject: "  Card dialog won't close  ",
        message: "It stays open.\r\nSecond line.",
        steps: "1. Open a card\r\n2. Press Escape",
        allowReply: true,
      },
      { page: "/b/123?card=456", userAgent: "Mozilla/5.0 Test", viewport: "1280×800" },
    );

    const [doc] = await saved();
    expect(doc).toMatchObject({
      type: "BUG",
      area: "Boards & Cards",
      subject: "Card dialog won't close",
      message: "It stays open.\nSecond line.",
      steps: "1. Open a card\n2. Press Escape",
      allowReply: true,
      page: "/b/123?card=456",
      userAgent: "Mozilla/5.0 Test",
      viewport: "1280×800",
      appVersion: "local",
      emailed: true,
    });
    expect(doc.userId.toString()).toBe(ann);

    expect(outbox).toHaveLength(1);
    const email = outbox[0];
    expect(email.to).toBe("owner@example.com");
    expect(email.subject).toBe("[Maple Flow Bug Report] Card dialog won't close");
    expect(email.replyTo).toEqual({ email: "ann@example.com", name: "Ann" });
    for (const line of [
      "Type: Bug Report",
      "Area: Boards & Cards",
      "From: Ann <ann@example.com>",
      `User ID: ${ann}`,
      "Reply: Replies go to the sender",
      "Message:\nIt stays open.\nSecond line.",
      "Steps to Reproduce:\n1. Open a card\n2. Press Escape",
      "Page: https://mapleflow.test/b/123?card=456",
      "Browser: Mozilla/5.0 Test",
      "Window: 1280×800",
      "App Version: local",
    ]) {
      expect(email.text).toContain(line);
    }
  });

  it("names ideas and other feedback in the subject", async () => {
    await sendFeedback(ann, report({ type: "IDEA", subject: "Calendar" }));
    await sendFeedback(ann, report({ type: "OTHER", subject: "Nice app" }));
    expect(outbox.map((e) => e.subject)).toEqual([
      "[Maple Flow Idea] Calendar",
      "[Maple Flow Feedback] Nice app",
    ]);
  });

  it("keeps Steps to Reproduce for bug reports only", async () => {
    await sendFeedback(ann, report({ type: "IDEA", steps: "1. Nothing" }));
    const [doc] = await saved();
    expect(doc.steps).toBeNull();
    expect(outbox[0].text).not.toContain("Steps to Reproduce");
  });

  it("leaves replies off when the sender doesn't ask for one", async () => {
    await sendFeedback(ann, report({ allowReply: false }));
    expect(outbox[0].replyTo).toBeUndefined();
    expect(outbox[0].text).toContain("Reply: The sender didn't ask for a reply");
    expect((await saved())[0].allowReply).toBe(false);
  });

  it("doesn't let replies go to an email that isn't confirmed", async () => {
    const cal = await UserModel.create({
      email: "cal@example.com",
      name: "Cal",
      emailVerifiedAt: null,
    });
    await sendFeedback(cal._id.toString(), report());
    expect(outbox[0].replyTo).toBeUndefined();
    expect(outbox[0].text).toContain("From: Cal <cal@example.com (not confirmed)>");
    expect(outbox[0].text).toContain(
      "Reply: The sender asked for a reply, but their email isn't confirmed",
    );
  });

  it("leaves out the browser, device and window size when the sender unticks them", async () => {
    await sendFeedback(ann, report(), {
      page: "/home",
      shareDevice: false,
      // Dropped even if the browser sends them.
      userAgent: "Mozilla/5.0 Test",
      viewport: "1280×800",
    });
    const [doc] = await saved();
    expect(doc).toMatchObject({ page: "/home", userAgent: null, viewport: null });
    expect(outbox[0].text).toContain("Browser: Not shared\nWindow: Not shared");
    expect(outbox[0].text).not.toContain("Mozilla");
  });

  it("treats a missing area as Not sure", async () => {
    await sendFeedback(ann, report({ area: "" }));
    expect((await saved())[0].area).toBeNull();
    expect(outbox[0].text).toContain("Area: Not given");
  });

  it("keeps only a page on this site, and shortens long technical details", async () => {
    await sendFeedback(ann, report(), {
      page: "https://evil.example/phish",
      userAgent: "x".repeat(600),
      viewport: "9".repeat(100),
    });
    const [doc] = await saved();
    expect(doc.page).toBeNull();
    expect(doc.userAgent).toHaveLength(500);
    expect(doc.viewport).toHaveLength(40);
    expect(outbox[0].text).toContain("Page: Unknown");
  });

  it("shows the path when the site's address isn't configured", async () => {
    vi.stubEnv("AUTH_URL", "");
    vi.stubEnv("VERCEL_URL", "");
    await sendFeedback(ann, report(), { page: "/home" });
    expect(outbox[0].text).toContain("Page: /home\n");
  });

  it("names the build on Vercel", async () => {
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "a1b2c3d4e5f6");
    vi.stubEnv("VERCEL_ENV", "production");
    await sendFeedback(ann, report());
    expect((await saved())[0].appVersion).toBe("a1b2c3d (production)");
    expect(outbox[0].text).toContain("App Version: a1b2c3d (production)");
  });

  it("escapes what was written in the HTML email", async () => {
    await sendFeedback(
      ann,
      report({ subject: "<b>Bold</b>", message: "<script>alert(1)</script>" }),
    );
    expect(outbox[0].html).not.toContain("<script>");
    expect(outbox[0].html).not.toContain("<b>Bold");
    expect(outbox[0].html).toContain("&#60;script&#62;");
  });

  it("refuses a report with a missing or wrong field, saving nothing", async () => {
    const refused = async (changes: Partial<FeedbackInput>, message?: string) => {
      const sending = sendFeedback(ann, report(changes));
      await expect(sending).rejects.toThrow(FeedbackError);
      if (message) await expect(sending).rejects.toThrow(message);
    };
    await refused({ message: "   " }, "Write a message first.");
    await refused({ subject: "" }, "Add a subject.");
    await refused({ subject: "x".repeat(121) }, "Use at most 120 characters.");
    await refused({ message: "x".repeat(5001) }, "Use at most 5,000 characters.");
    await refused({ type: "BUG", steps: "x".repeat(3001) }, "Use at most 3,000 characters.");
    await refused({ type: "PRAISE" });
    await refused({ area: "Somewhere" }, "Choose an area from the list.");
    expect(await saved()).toHaveLength(0);
    expect(outbox).toHaveLength(0);
  });

  it(`allows ${FEEDBACK_LIMIT.max} reports an hour per person`, async () => {
    for (let i = 0; i < FEEDBACK_LIMIT.max; i++) {
      await sendFeedback(ann, report({ subject: `Idea ${i}` }));
    }
    await expect(sendFeedback(ann, report({ subject: "One more" }))).rejects.toThrow(
      TOO_MUCH_FEEDBACK,
    );
    expect(await saved()).toHaveLength(FEEDBACK_LIMIT.max);

    // Someone else isn't affected.
    const bob = await UserModel.create({ email: "bob@example.com", name: "Bob" });
    await sendFeedback(bob._id.toString(), report());
    expect(await saved()).toHaveLength(FEEDBACK_LIMIT.max + 1);
  });

  it("keeps the report when the email can't be sent", async () => {
    // A key without EMAIL_FROM makes sendEmail throw before it reaches Brevo.
    vi.stubEnv("BREVO_API_KEY", "test-key");
    vi.stubEnv("EMAIL_FROM", "");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    await sendFeedback(ann, report({ subject: "Still saved" }));

    const [doc] = await saved();
    expect(doc).toMatchObject({ subject: "Still saved", emailed: false });
    expect(logged).toHaveBeenCalledOnce();
  });
});

describe("feedbackHref", () => {
  it("carries the page someone came from, except the feedback page itself", () => {
    expect(feedbackHref("/b/123")).toBe("/feedback?from=%2Fb%2F123");
    expect(feedbackHref("/feedback")).toBe("/feedback");
    expect(feedbackHref(null)).toBe("/feedback");
  });
});

describe("areaForPath", () => {
  it("picks the area for the page someone came from", () => {
    expect(areaForPath("/home")).toBe("Home");
    expect(areaForPath("/b/abc?card=def")).toBe("Boards & Cards");
    expect(areaForPath("/w/abc")).toBe("Workspaces & Members");
    expect(areaForPath("/w/abc/settings")).toBe("Workspaces & Members");
    expect(areaForPath("/w/abc/p/def")).toBe("Projects");
    expect(areaForPath("/account")).toBe("Account & Sign-In");
    expect(areaForPath("/privacy")).toBe("");
    expect(areaForPath("/bogus")).toBe("");
    expect(areaForPath(null)).toBe("");
  });
});
