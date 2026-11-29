import { describe, expect, it } from "vitest";
import { cardFileName, parseCardFile, toCardFile } from "./card-file";

describe("parseCardFile", () => {
  it("reads cards and drops empty fields", () => {
    const text = JSON.stringify([
      { title: " Fix login ", description: "", tags: ["Bug", "Bug"], priority: "HIGH" },
      { title: "Plan", dueDate: "2026-12-01", tags: [], priority: null, extra: "ignored" },
    ]);
    expect(parseCardFile(text)).toEqual({
      cards: [
        { title: "Fix login", tags: ["Bug"], priority: "HIGH" },
        { title: "Plan", dueDate: "2026-12-01" },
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
  });

  it("reads back what toCardFile writes", () => {
    const cards = toCardFile([
      {
        title: "Fix login",
        description: "Steps",
        tags: [{ name: "Bug" }, { name: "UX/UI" }],
        priority: "HIGH",
        dueDate: "2026-12-01T00:00:00.000Z",
      },
      { title: "Plain", description: "", tags: [], priority: null, dueDate: null },
    ]);
    expect(cards).toEqual([
      {
        title: "Fix login",
        description: "Steps",
        tags: ["Bug", "UX/UI"],
        priority: "HIGH",
        dueDate: "2026-12-01",
      },
      { title: "Plain" },
    ]);
    expect(parseCardFile(JSON.stringify(cards))).toEqual({ cards });
  });
});

describe("cardFileName", () => {
  it("names the file after the list, without characters files can't have", () => {
    expect(cardFileName("To do")).toBe("To do.json");
    expect(cardFileName('Q1/Q2: "Ideas"?')).toBe("Q1 Q2 Ideas.json");
    expect(cardFileName("///")).toBe("cards.json");
  });
});
