import { describe, expect, it } from "vitest";
import { DARK_BOARD_COLORS, LIGHT_BOARD_COLORS } from "./board-colors";
import {
  BOARD_TEMPLATES,
  DEFAULT_BOARD_TEMPLATE,
  DEFAULT_PROJECT_NAME,
  DEFAULT_WORKSPACE_TEMPLATE,
  WORKSPACE_TEMPLATES,
  boardTemplate,
  workspaceTemplate,
} from "./board-templates";
import { LIST_COLORS } from "./list-colors";
import { DEFAULT_TAGS, MAX_TAGS, TAG_COLORS } from "./tags";

const BOARD_COLORS: readonly string[] = [...LIGHT_BOARD_COLORS, ...DARK_BOARD_COLORS];

describe("board templates", () => {
  it("have unique keys and names", () => {
    expect(new Set(BOARD_TEMPLATES.map((t) => t.key)).size).toBe(BOARD_TEMPLATES.length);
    expect(new Set(BOARD_TEMPLATES.map((t) => t.name)).size).toBe(BOARD_TEMPLATES.length);
  });

  it("use the list colors in order, a board color and palette tag colors", () => {
    for (const t of BOARD_TEMPLATES) {
      expect(t.lists.length, t.key).toBeGreaterThan(0);
      expect(t.lists.length, t.key).toBeLessThanOrEqual(LIST_COLORS.length);
      expect(t.lists.map((l) => l.color)).toEqual(LIST_COLORS.slice(0, t.lists.length));
      expect(BOARD_COLORS, t.key).toContain(t.background);
      expect(t.tags.length).toBeLessThanOrEqual(MAX_TAGS);
      for (const tag of t.tags) expect(TAG_COLORS, `${t.key} ${tag.name}`).toContain(tag.color);
      expect(new Set(t.tags.map((tag) => tag.name)).size, t.key).toBe(t.tags.length);
    }
  });

  it("each have one Done list, at the end", () => {
    for (const t of BOARD_TEMPLATES) {
      expect(t.lists.map((l) => l.done)).toEqual(t.lists.map((_, i) => i === t.lists.length - 1));
    }
  });

  it("default to Software, the setup every board had before templates", () => {
    expect(boardTemplate(DEFAULT_BOARD_TEMPLATE)).toMatchObject({
      name: "Software",
      background: "#c62828",
      lists: [
        { title: "To do", done: false },
        { title: "Doing", done: false },
        { title: "Done", done: true },
      ],
      tags: DEFAULT_TAGS,
    });
    expect(boardTemplate("basic")?.tags).toEqual([]);
    expect(boardTemplate("nope")).toBeUndefined();
  });
});

describe("workspace templates", () => {
  it("only use built-in board templates, with unique project names", () => {
    expect(new Set(WORKSPACE_TEMPLATES.map((t) => t.key)).size).toBe(WORKSPACE_TEMPLATES.length);
    for (const w of WORKSPACE_TEMPLATES) {
      expect(w.projects.length, w.key).toBeGreaterThan(0);
      expect(new Set(w.projects.map((p) => p.name)).size, w.key).toBe(w.projects.length);
      for (const p of w.projects) {
        for (const b of p.boards) expect(boardTemplate(b.template), b.template).toBeDefined();
      }
    }
  });

  it("default to Blank: one empty General project", () => {
    expect(workspaceTemplate(DEFAULT_WORKSPACE_TEMPLATE)?.projects).toEqual([
      { name: DEFAULT_PROJECT_NAME, boards: [] },
    ]);
    expect(DEFAULT_PROJECT_NAME).toBe("General");
  });
});
