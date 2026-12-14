import { describe, expect, it } from "vitest";
import { cardFileName, newTagsFor, parseCardFile, toCardFile } from "./card-file";
import { DEFAULT_TAGS, MAX_TAGS } from "./tags";

describe("parseCardFile", () => {
  it("reads cards and drops empty fields", () => {
    const text = JSON.stringify([
      { title: " Fix login ", description: "", tags: ["Bug", "Bug"], priority: "HIGH" },
      { title: "Plan", dueDate: "2026-12-01", tags: [], priority: null, extra: "ignored" },
    ]);
    expect(parseCardFile(text)).toEqual({
      cards: [
        { title: "Fix login", tags: [{ name: "Bug" }], priority: "HIGH" },
        { title: "Plan", dueDate: "2026-12-01" },
      ],
    });
  });

  it("reads tags as names or as names with colors, each name once", () => {
    const text = JSON.stringify([
      {
        title: "A",
        tags: [
          " Urgent ",
          { name: "Bug", color: "#C62828" },
          "bug",
          { name: "Docs", color: null },
          { name: "URGENT", color: "#000000" },
        ],
      },
    ]);
    expect(parseCardFile(text)).toEqual({
      cards: [
        {
          title: "A",
          tags: [{ name: "Urgent" }, { name: "Bug", color: "#c62828" }, { name: "Docs" }],
        },
      ],
    });
  });

  it("says what's wrong, and in which card", () => {
    expect(parseCardFile("{ not json")).toEqual({ error: "This file isn't valid JSON." });
    expect(parseCardFile('{"title":"A"}')).toEqual({
      error: 'The file should hold a list of cards: [ { "title": … } ]',
    });
    expect(parseCardFile("[]")).toEqual({ error: "The file has no cards." });
    expect(parseCardFile('[{"title":"A"},"B"]')).toEqual({
      error: 'Card 2 should be an object like { "title": … }.',
    });
    expect(parseCardFile('[{"description":"no title"}]')).toEqual({
      error: "Card 1 needs a title.",
    });
    expect(parseCardFile('[{"title":"A","priority":"URGENT"}]')).toEqual({
      error: "Card 1: priority must be one of HIGHEST, HIGH, MEDIUM, LOW, LOWEST.",
    });
    expect(parseCardFile('[{"title":"A","dueDate":"12/01/2026"}]')).toEqual({
      error: "Card 1: dueDate must look like 2026-12-31.",
    });
    expect(parseCardFile('[{"title":"A","tags":[{"name":"Bug","color":"red"}]}]')).toEqual({
      error: "Card 1: tag colors must look like #c62828.",
    });
    expect(parseCardFile(`[{"title":"A","tags":["${"x".repeat(41)}"]}]`)).toEqual({
      error: "Card 1: tag names are at most 40 characters.",
    });
    expect(parseCardFile('[{"title":"A","tags":[" "]}]')).toEqual({
      error: "Card 1: tag names can't be empty.",
    });
    expect(parseCardFile('[{"title":"A"},{"title":"B","tags":[7]}]')).toEqual({
      error: 'Card 2: each tag should be a name like "Bug".',
    });
    expect(parseCardFile('[{"title":"A","tags":[{"color":"#c62828"}]}]')).toEqual({
      error: "Card 1: each tag needs a name.",
    });
  });

  it("reads back what toCardFile writes", () => {
    const cards = toCardFile([
      {
        title: "Fix login",
        description: "Steps",
        tags: [
          { name: "Bug", color: "#c62828" },
          { name: "UX/UI", color: "#9C27B0" },
        ],
        priority: "HIGH",
        dueDate: "2026-12-01T00:00:00.000Z",
      },
      { title: "Plain", description: "", tags: [], priority: null, dueDate: null },
    ]);
    expect(cards).toEqual([
      {
        title: "Fix login",
        description: "Steps",
        tags: [
          { name: "Bug", color: "#c62828" },
          { name: "UX/UI", color: "#9c27b0" },
        ],
        priority: "HIGH",
        dueDate: "2026-12-01",
      },
      { title: "Plain" },
    ]);
    expect(parseCardFile(JSON.stringify(cards))).toEqual({ cards });
  });
});

describe("newTagsFor", () => {
  const board = [
    { name: "Bug", color: "#c62828" },
    { name: "Docs", color: "#ff9800" },
  ];

  it("adds each name the board lacks once, in the file's color or the next unused one", () => {
    expect(
      newTagsFor(board, [
        { title: "A", tags: [{ name: "bug" }, { name: "Urgent" }, { name: "Later" }] },
        // The file sets yellow for Idea, so Urgent and Later don't pick it.
        { title: "B", tags: [{ name: "Idea", color: "#ffeb3b" }, { name: "URGENT" }] },
        // A color given later fills in a name first seen without one.
        { title: "C", tags: [{ name: "later", color: "#000000" }] },
      ]),
    ).toEqual({
      added: [
        { name: "Urgent", color: "#2e7d32" },
        { name: "Later", color: "#000000" },
        { name: "Idea", color: "#ffeb3b" },
      ],
      skipped: [],
    });
  });

  it("adds nothing when the board has every tag", () => {
    expect(newTagsFor(board, [{ title: "A", tags: [{ name: "DOCS" }] }, { title: "B" }])).toEqual({
      added: [],
      skipped: [],
    });
  });

  it("skips the names past the board's tag limit", () => {
    const almostFull = Array.from({ length: MAX_TAGS - 1 }, (_, i) => ({
      name: `Tag ${i}`,
      color: DEFAULT_TAGS[i % DEFAULT_TAGS.length].color,
    }));
    expect(
      newTagsFor(almostFull, [{ title: "A", tags: [{ name: "One" }, { name: "Two" }] }]),
    ).toEqual({ added: [{ name: "One", color: "#000000" }], skipped: ["Two"] });
  });
});

describe("cardFileName", () => {
  it("names the file after the list, without characters files can't have", () => {
    expect(cardFileName("To do")).toBe("To do.json");
    expect(cardFileName('Q1/Q2: "Ideas"?')).toBe("Q1 Q2 Ideas.json");
    expect(cardFileName("///")).toBe("cards.json");
  });
});
