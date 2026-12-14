"use server";

import { auth } from "@/server/auth/config";
import { FeedbackError, sendFeedback } from "@/server/feedback";

// The Send Feedback form's server action (see src/server/feedback.ts).

export type FeedbackState = { error?: string; sent?: boolean } | null;

const field = (formData: FormData, name: string) => {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
};

export async function sendFeedbackAction(
  _previous: FeedbackState,
  formData: FormData,
): Promise<FeedbackState> {
  const session = await auth();
  if (!session?.user?.id) return { error: "Sign in first." };
  try {
    await sendFeedback(
      session.user.id,
      {
        type: field(formData, "type"),
        area: field(formData, "area"),
        subject: field(formData, "subject"),
        message: field(formData, "message"),
        steps: field(formData, "steps"),
        allowReply: formData.get("allowReply") === "on",
      },
      {
        page: field(formData, "page"),
        shareDevice: formData.get("shareDevice") === "on",
        userAgent: field(formData, "userAgent"),
        viewport: field(formData, "viewport"),
      },
    );
    return { sent: true };
  } catch (err) {
    if (err instanceof FeedbackError) return { error: err.message };
    throw err;
  }
}
