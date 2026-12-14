// Send Feedback (/feedback): bug reports, ideas and anything else. Shared by the form (labels,
// limits, the area for the page someone came from) and the server that saves and emails it.

export const FEEDBACK_TYPES = ["BUG", "IDEA", "OTHER"] as const;
export type FeedbackType = (typeof FEEDBACK_TYPES)[number];

export const FEEDBACK_TYPE_LABELS: Record<FeedbackType, string> = {
  BUG: "Bug Report",
  IDEA: "Idea",
  OTHER: "Other",
};

/** Which part of Maple Flow it's about. The form also offers "Not sure" (sent as ""). */
export const FEEDBACK_AREAS = [
  "Home",
  "Workspaces & Members",
  "Projects",
  "Boards & Cards",
  "Account & Sign-In",
  "API Tokens",
  "Other",
] as const;

export const FEEDBACK_SUBJECT_MAX = 120;
export const FEEDBACK_MESSAGE_MAX = 5000;
export const FEEDBACK_STEPS_MAX = 3000;

/** The Subject box's placeholder for each type. */
export const FEEDBACK_SUBJECT_PLACEHOLDERS: Record<FeedbackType, string> = {
  BUG: "e.g. Cards jump back after I drag them",
  IDEA: "A few words about it",
  OTHER: "A few words about it",
};

/** The Message box's placeholder for each type. */
export const FEEDBACK_MESSAGE_PLACEHOLDERS: Record<FeedbackType, string> = {
  BUG: "What happened, and what did you expect instead?",
  IDEA: "What would you like Maple Flow to do?",
  OTHER: "What's on your mind?",
};

/** How many reports one person can send: 5 an hour. */
export const FEEDBACK_LIMIT = { max: 5, windowMs: 60 * 60 * 1000 } as const;

export const FEEDBACK_PATH = "/feedback";

/** The feedback page, set to note (and go back to) the page someone was on. */
export function feedbackHref(from: string | null): string {
  return from && from !== FEEDBACK_PATH
    ? `${FEEDBACK_PATH}?from=${encodeURIComponent(from)}`
    : FEEDBACK_PATH;
}

const ACCOUNT_PAGES = [
  "/account",
  "/signin",
  "/signup",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
];

/**
 * The area for a page path, to start the form's Area on (`/b/abc` → "Boards & Cards"), or ""
 * when it isn't clear.
 */
export function areaForPath(path: string | null | undefined): string {
  if (!path) return "";
  const pathname = path.split(/[?#]/)[0]!;
  const under = (prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);
  if (under("/home") || under("/boards") || pathname === "/") return "Home";
  if (under("/b")) return "Boards & Cards";
  if (/^\/w\/[^/]+\/p(\/|$)/.test(pathname)) return "Projects";
  if (under("/w")) return "Workspaces & Members";
  if (ACCOUNT_PAGES.some(under)) return "Account & Sign-In";
  return "";
}
