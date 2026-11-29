import { describe, expect, it } from "vitest";
import { matchesSearch, searchCards } from "./card-search";

describe("card search", () => {
  it("matches the title or the description, ignoring case", () => {
    expect(matchesSearch({ title: "Fix Login bug" }, "login")).toBe(true);
    expect(matchesSearch({ title: "Fix bug", description: "On the LOGIN page" }, "Login")).toBe(
      true,
    );
    expect(matchesSearch({ title: "Fix bug", description: null }, "login")).toBe(false);
  });

  it("matches nothing for a blank search", () => {
    expect(matchesSearch({ title: "Anything" }, "")).toBe(false);
    expect(matchesSearch({ title: "Anything" }, "   ")).toBe(false);
    expect(searchCards([{ id: "a", cards: [{ title: "Anything" }] }], "  ")).toEqual([]);
  });

  it("ignores spaces around the search", () => {
    expect(matchesSearch({ title: "Write docs" }, "  docs ")).toBe(true);
  });

  it("returns matches in board order, with their list", () => {
    const lists = [
      { id: "todo", cards: [{ title: "Docs: intro" }, { title: "Tests" }] },
      { id: "doing", cards: [{ title: "Review", description: "check the docs" }] },
      { id: "done", cards: [{ title: "More docs" }] },
    ];
    expect(searchCards(lists, "docs").map((r) => [r.list.id, r.card.title])).toEqual([
      ["todo", "Docs: intro"],
      ["doing", "Review"],
      ["done", "More docs"],
    ]);
  });
});
