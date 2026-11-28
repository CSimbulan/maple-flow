import { describe, expect, it } from "vitest";
import { countByPriority } from "./priority";

describe("countByPriority", () => {
  it("counts every level, most urgent first, then none", () => {
    expect(
      countByPriority([
        { priority: "HIGH" },
        { priority: null },
        { priority: "HIGH" },
        {},
        { priority: "LOWEST" },
      ]),
    ).toEqual([
      { priority: "HIGHEST", count: 0 },
      { priority: "HIGH", count: 2 },
      { priority: "MEDIUM", count: 0 },
      { priority: "LOW", count: 0 },
      { priority: "LOWEST", count: 1 },
      { priority: null, count: 2 },
    ]);
  });

  it("lists zeros for no cards", () => {
    expect(countByPriority([]).every((r) => r.count === 0)).toBe(true);
  });
});
