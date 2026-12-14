import { describe, expect, it } from "vitest";
import { DEFAULT_TAGS, TAG_COLORS, nextTagColor, tagTextColor } from "./tags";

describe("nextTagColor", () => {
  it("takes the first palette color nothing uses yet", () => {
    expect(nextTagColor([])).toBe("#c62828");
    expect(nextTagColor(["#C62828", "#ff9800", "#123456"])).toBe("#ffeb3b");
  });

  it("once every color is used, takes the least used one", () => {
    expect(nextTagColor([...TAG_COLORS])).toBe("#c62828");
    expect(nextTagColor([...TAG_COLORS, "#c62828", "#ff9800"])).toBe("#ffeb3b");
    // A board with the default tags has used all but black.
    expect(nextTagColor(DEFAULT_TAGS.map((t) => t.color))).toBe("#000000");
  });
});

describe("tagTextColor", () => {
  it("uses white only where it reaches 4.5:1, black otherwise", () => {
    expect(Object.fromEntries(TAG_COLORS.map((c) => [c, tagTextColor(c)]))).toEqual({
      "#c62828": "#fff", // red 800: 5.6:1
      "#ff9800": "#000",
      "#ffeb3b": "#000",
      "#2e7d32": "#fff", // green 800: 5.1:1
      "#f06292": "#000", // pink 300: white is only 3.1:1
      "#1565c0": "#fff", // blue 800: 5.8:1
      "#9c27b0": "#fff", // purple: 6.3:1
      "#9e9e9e": "#000",
      "#000000": "#fff",
    });
  });

  it("handles colors outside the palette, like older dark tags", () => {
    expect(tagTextColor("#c62828")).toBe("#fff");
    expect(tagTextColor("#ffffff")).toBe("#000");
  });

  it("gives default tags colors from the palette", () => {
    for (const tag of DEFAULT_TAGS) expect(TAG_COLORS).toContain(tag.color);
  });
});
