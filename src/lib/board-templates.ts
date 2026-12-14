// Built-in templates for new boards and workspaces. Shared by the server (createBoard,
// createWorkspace) and the client (the pickers). Templates saved from a board live in the
// database instead (BoardTemplateModel); both come down to a BoardSetup.

import { defaultListColor } from "./list-colors";
import { DEFAULT_TAGS } from "./tags";

export type TemplateList = { title: string; color: string; done: boolean };
export type TemplateTag = { name: string; color: string };

/** What a new board starts with: its background, lists (left to right) and tags. */
export type BoardSetup = { background: string; lists: TemplateList[]; tags: TemplateTag[] };

export type BuiltInBoardTemplate = BoardSetup & {
  key: string;
  name: string;
  /** One sentence for the picker. */
  description: string;
};

/** The most lists a template saved from a board keeps. */
export const MAX_TEMPLATE_LISTS = 50;
/** The most templates one workspace can save. */
export const MAX_SAVED_TEMPLATES = 50;

/**
 * A built-in template. Lists get the list colors in order (there are five, so built-ins have at
 * most five lists); `done` names the list whose cards are finished.
 */
function builtIn(
  key: string,
  name: string,
  description: string,
  background: string,
  lists: string[],
  done: string | null,
  tags: [string, string][] | readonly TemplateTag[],
): BuiltInBoardTemplate {
  return {
    key,
    name,
    description,
    background,
    lists: lists.map((title, i) => ({ title, color: defaultListColor(i), done: title === done })),
    tags: tags.map((t) => (Array.isArray(t) ? { name: t[0], color: t[1] } : { ...t })),
  };
}

// Tag colors come from TAG_COLORS (src/lib/tags.ts), backgrounds from src/lib/board-colors.ts.
const RED = "#c62828";
const ORANGE = "#ff9800";
const YELLOW = "#ffeb3b";
const GREEN = "#2e7d32";
const BLUE = "#1565c0";
const PURPLE = "#9c27b0";
const PINK = "#f06292";
const GREY = "#9e9e9e";

/** In the order the picker shows them; the first is the default. */
export const BOARD_TEMPLATES: readonly BuiltInBoardTemplate[] = [
  builtIn(
    "software",
    "Software",
    "To do, Doing and Done, with tags for features, bugs and tech debt.",
    "#c62828",
    ["To do", "Doing", "Done"],
    "Done",
    DEFAULT_TAGS,
  ),
  builtIn(
    "basic",
    "Basic",
    "To do, Doing and Done, with no tags.",
    "#1565c0",
    ["To do", "Doing", "Done"],
    "Done",
    [],
  ),
  builtIn(
    "project-management",
    "Project Management",
    "From backlog to done, with tags for each kind of work.",
    "#283593",
    ["Backlog", "To do", "In progress", "Review", "Done"],
    "Done",
    [
      ["Planning", BLUE],
      ["Design", PURPLE],
      ["Build", GREEN],
      ["Marketing", PINK],
      ["Blocked", RED],
    ],
  ),
  builtIn(
    "bug-tracker",
    "Bug Tracker",
    "Follow bugs from report to fix, tagged by how bad they are.",
    "#37474f",
    ["Reported", "Confirmed", "Fixing", "Testing", "Fixed"],
    "Fixed",
    [
      ["Critical", RED],
      ["Major", ORANGE],
      ["Minor", YELLOW],
      ["Regression", PURPLE],
      ["Needs Info", GREY],
    ],
  ),
  builtIn(
    "content-calendar",
    "Content Calendar",
    "Take posts from idea to published, tagged by channel.",
    "#6a1b9a",
    ["Ideas", "Writing", "Editing", "Scheduled", "Published"],
    "Published",
    [
      ["Blog", BLUE],
      ["Social", PINK],
      ["Video", RED],
      ["Newsletter", GREEN],
      ["Podcast", PURPLE],
    ],
  ),
  builtIn(
    "art-studio",
    "Art Studio",
    "Take pieces from idea to finished, tagged by medium and for commissions.",
    "#f8bbd0",
    ["Ideas", "Sketching", "In progress", "Final touches", "Finished"],
    "Finished",
    [
      ["Drawing", GREY],
      ["Painting", ORANGE],
      ["Digital", BLUE],
      ["Commission", GREEN],
      ["Personal", PINK],
    ],
  ),
  builtIn(
    "personal-planner",
    "Personal Planner",
    "Plan your week, with tags for each part of life.",
    "#c8e6c9",
    ["To do", "This week", "Waiting on", "Done"],
    "Done",
    [
      ["Home", GREEN],
      ["Work", BLUE],
      ["Errands", ORANGE],
      ["Bills", RED],
      ["Health", PINK],
    ],
  ),
  builtIn(
    "study-planner",
    "Study Planner",
    "Keep track of what to learn and review, tagged by kind of work.",
    "#c5cae9",
    ["To learn", "Studying", "Review", "Done"],
    "Done",
    [
      ["Reading", BLUE],
      ["Assignment", ORANGE],
      ["Exam", RED],
      ["Project", GREEN],
      ["Notes", GREY],
    ],
  ),
  builtIn(
    "event-planning",
    "Event Planning",
    "Book and prepare everything for an event, tagged by area.",
    "#ffe0b2",
    ["Ideas", "To book", "Booked", "Day of", "Done"],
    "Done",
    [
      ["Venue", PURPLE],
      ["Food", ORANGE],
      ["Guests", BLUE],
      ["Budget", GREEN],
      ["Decor", PINK],
    ],
  ),
  builtIn(
    "hiring-pipeline",
    "Hiring Pipeline",
    "Move candidates from application to hire, tagged by team.",
    "#00695c",
    ["Applied", "Screening", "Interview", "Offer", "Hired"],
    "Hired",
    [
      ["Engineering", BLUE],
      ["Design", PURPLE],
      ["Sales", GREEN],
      ["Referral", ORANGE],
    ],
  ),
];

export const DEFAULT_BOARD_TEMPLATE = BOARD_TEMPLATES[0].key;

export const boardTemplate = (key: string): BuiltInBoardTemplate | undefined =>
  BOARD_TEMPLATES.find((t) => t.key === key);

/** The project a blank workspace starts with. */
export const DEFAULT_PROJECT_NAME = "General";

/** A built-in template for a new workspace: its projects and the boards in each. */
export type WorkspaceTemplate = {
  key: string;
  name: string;
  description: string;
  projects: { name: string; boards: { title: string; template: string }[] }[];
};

/** In the order the picker shows them; the first is the default. */
export const WORKSPACE_TEMPLATES: readonly WorkspaceTemplate[] = [
  {
    key: "blank",
    name: "Blank",
    description: `One empty project, ${DEFAULT_PROJECT_NAME}.`,
    projects: [{ name: DEFAULT_PROJECT_NAME, boards: [] }],
  },
  {
    key: "software-team",
    name: "Software Team",
    description: "A roadmap and a sprint board for the product, and a bug tracker for support.",
    projects: [
      {
        name: "Product",
        boards: [
          { title: "Roadmap", template: "project-management" },
          { title: "Sprint", template: "software" },
        ],
      },
      { name: "Support", boards: [{ title: "Bugs", template: "bug-tracker" }] },
    ],
  },
  {
    key: "team",
    name: "Team",
    description: "Projects, marketing and hiring, each with its own board.",
    projects: [
      { name: "Projects", boards: [{ title: "Roadmap", template: "project-management" }] },
      { name: "Marketing", boards: [{ title: "Content", template: "content-calendar" }] },
      { name: "Hiring", boards: [{ title: "Candidates", template: "hiring-pipeline" }] },
    ],
  },
  {
    key: "creative-studio",
    name: "Creative Studio",
    description: "An art board for your pieces, and a content calendar to share them.",
    projects: [
      { name: "Artwork", boards: [{ title: "Pieces", template: "art-studio" }] },
      { name: "Promotion", boards: [{ title: "Posts", template: "content-calendar" }] },
    ],
  },
  {
    key: "personal",
    name: "Personal",
    description: "A planner for home and a study board for learning.",
    projects: [
      { name: "Home", boards: [{ title: "Planner", template: "personal-planner" }] },
      { name: "Learning", boards: [{ title: "Study", template: "study-planner" }] },
    ],
  },
];

export const DEFAULT_WORKSPACE_TEMPLATE = WORKSPACE_TEMPLATES[0].key;

export const workspaceTemplate = (key: string): WorkspaceTemplate | undefined =>
  WORKSPACE_TEMPLATES.find((t) => t.key === key);
