import { describe, expect, it } from "vitest";
import { parseBoardSort, sortBoards, type BoardSortable } from "./board-sort";

const board = (title: string, createdAt: string, lastActivityAt: string): BoardSortable => ({
  title,
  createdAt: `2026-11-${createdAt}T00:00:00.000Z`,
  lastActivityAt: `2026-11-${lastActivityAt}T00:00:00.000Z`,
});
const boards = [
  board("website", "01", "20"),
  board("Launch", "05", "10"),
  board("board 10", "03", "25"),
  board("board 9", "03", "25"),
];
const titles = (list: BoardSortable[]) => list.map((b) => b.title);

describe("sortBoards", () => {
  it("puts the most recently active first, ties by name", () => {
    expect(titles(sortBoards(boards, "RECENT"))).toEqual([
      "board 9",
      "board 10",
      "website",
      "Launch",
    ]);
  });

  it("sorts by name ignoring case, numbers in order", () => {
    expect(titles(sortBoards(boards, "NAME"))).toEqual([
      "board 9",
      "board 10",
      "Launch",
      "website",
    ]);
  });

  it("puts the newest first", () => {
    expect(titles(sortBoards(boards, "NEWEST"))).toEqual([
      "Launch",
      "board 9",
      "board 10",
      "website",
    ]);
  });

  it("doesn't change the input", () => {
    const copy = [...boards];
    sortBoards(boards, "NAME");
    expect(boards).toEqual(copy);
  });
});

describe("parseBoardSort", () => {
  it("keeps known sorts and falls back to Recent Activity", () => {
    expect(parseBoardSort("NAME")).toBe("NAME");
    expect(parseBoardSort("SIZE")).toBe("RECENT");
    expect(parseBoardSort(null)).toBe("RECENT");
  });
});
