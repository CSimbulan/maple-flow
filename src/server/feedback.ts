// Send Feedback (/feedback): bug reports, ideas and anything else, saved in the database and then
// emailed to CONTACT_EMAIL. Framework-free, like the rest of src/server, so tests call it directly.

import { z } from "zod";
import {
  FEEDBACK_AREAS,
  FEEDBACK_LIMIT,
  FEEDBACK_MESSAGE_MAX,
  FEEDBACK_STEPS_MAX,
  FEEDBACK_SUBJECT_MAX,
  FEEDBACK_TYPES,
} from "../lib/feedback";
import { safeReturnPath } from "../lib/return-path";
import { connectDb } from "./db/connect";
import { FeedbackModel, isEmailVerified, UserModel, type UserDoc } from "./db/models";
import { feedbackEmailMessage, sendEmail } from "./email";
import { appVersion, configuredSiteUrl, contactEmail } from "./env";
import { hitLimit } from "./rate-limit";

/** A problem with the report that the form shows as it is. */
export class FeedbackError extends Error {}

export const TOO_MUCH_FEEDBACK = "You've sent a lot of feedback in the last hour. Try again later.";

const limit = (max: number) => `Use at most ${max.toLocaleString("en")} characters.`;

/** Text that may span lines: browsers send a text box's line breaks as CR LF; keep just LF. */
const lines = (text: z.ZodString) =>
  z
    .string()
    .transform((value) => value.replace(/\r\n?/g, "\n"))
    .pipe(text);

const feedbackSchema = z
  .object({
    type: z.enum(FEEDBACK_TYPES, { error: "Choose a type." }),
    // Empty means "Not sure".
    area: z
      .string()
      .trim()
      .refine((area) => area === "" || (FEEDBACK_AREAS as readonly string[]).includes(area), {
        message: "Choose an area from the list.",
      })
      .transform((area) => area || null),
    subject: z
      .string()
      .trim()
      .min(1, "Add a subject.")
      .max(FEEDBACK_SUBJECT_MAX, limit(FEEDBACK_SUBJECT_MAX)),
    message: lines(
      z
        .string()
        .trim()
        .min(1, "Write a message first.")
        .max(FEEDBACK_MESSAGE_MAX, limit(FEEDBACK_MESSAGE_MAX)),
    ),
    steps: lines(z.string().trim().max(FEEDBACK_STEPS_MAX, limit(FEEDBACK_STEPS_MAX))),
    allowReply: z.boolean(),
  })
  // Steps to Reproduce only belong to bug reports.
  .transform((input) => ({ ...input, steps: input.type === "BUG" ? input.steps || null : null }));

/** What the form sends. Checked here, so `type` and `area` can be any string. */
export type FeedbackInput = {
  type: string;
  /** "" or missing: Not sure. */
  area?: string;
  subject: string;
  message: string;
  steps?: string;
  allowReply: boolean;
};

/**
 * Technical details the form adds by itself. They come from the browser, so each is cut to a
 * sensible length rather than refused: a report shouldn't fail because of them. The page must
 * be a path on this site (anything else is dropped).
 */
export type Diagnostics = {
  page?: string | null;
  /**
   * Whether they chose to include their browser, device and window size (the form's checkbox,
   * on unless they untick it). When false, `userAgent` and `viewport` are dropped even if sent.
   */
  shareDevice?: boolean;
  userAgent?: string | null;
  viewport?: string | null;
};

const NOT_SHARED = "Not shared";

const clip = (value: string | null | undefined, max: number) => value?.trim().slice(0, max) || null;

/**
 * Save a report from `userId` and email it to CONTACT_EMAIL. An email that fails is logged, not
 * thrown: the report is saved either way, with `emailed` saying whether it went out. Returns the
 * saved report's id.
 */
export async function sendFeedback(
  userId: string,
  input: FeedbackInput,
  diagnostics: Diagnostics = {},
): Promise<string> {
  const parsed = feedbackSchema.safeParse({
    ...input,
    area: input.area ?? "",
    steps: input.steps ?? "",
  });
  if (!parsed.success)
    throw new FeedbackError(parsed.error.issues[0]?.message ?? "Check the form.");
  const feedback = parsed.data;
  const page = safeReturnPath(diagnostics.page);
  const shareDevice = diagnostics.shareDevice ?? true;
  const userAgent = shareDevice ? clip(diagnostics.userAgent, 500) : null;
  const viewport = shareDevice ? clip(diagnostics.viewport, 40) : null;
  const version = appVersion();

  await connectDb();
  const user = await UserModel.findById(userId).lean<UserDoc>();
  if (!user) throw new FeedbackError("Sign in first.");
  if (await hitLimit(`feedback:${userId}`, FEEDBACK_LIMIT.max, FEEDBACK_LIMIT.windowMs)) {
    throw new FeedbackError(TOO_MUCH_FEEDBACK);
  }

  const report = await FeedbackModel.create({
    userId,
    ...feedback,
    page,
    userAgent,
    viewport,
    appVersion: version,
  });
  const site = configuredSiteUrl();
  try {
    await sendEmail(
      feedbackEmailMessage({
        to: contactEmail(),
        site,
        ...feedback,
        sender: {
          id: userId,
          name: user.name,
          email: user.email,
          verified: isEmailVerified(user),
        },
        details: [
          // A link where the site's address is known, else the path.
          ["Page", page && site ? `${site}${page}` : page],
          ["Browser", shareDevice ? userAgent : NOT_SHARED],
          ["Window", shareDevice ? viewport : NOT_SHARED],
          ["App Version", version],
          ["Sent", report.createdAt.toISOString()],
        ],
      }),
    );
    await FeedbackModel.updateOne({ _id: report._id }, { $set: { emailed: true } });
  } catch (err) {
    console.error(`Feedback ${report._id} was saved but couldn't be emailed:`, err);
  }
  return report._id.toString();
}
