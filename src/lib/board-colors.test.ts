import { describe, expect, it } from "vitest";
import {
  DARK_BOARD_COLORS,
  LIGHT_BOARD_COLORS,
  boardAccent,
  boardColorGroup,
  boardTextColor,
  boardTint,
  contrast,
  darken,
  isLightColor,
  lighten,
} from "./board-colors";

describe("board colors", () => {
  it("has ten light and ten dark colors, all different", () => {
    expect(LIGHT_BOARD_COLORS).toHaveLength(10);
    expect(DARK_BOARD_COLORS).toHaveLength(10);
    expect(new Set([...LIGHT_BOARD_COLORS, ...DARK_BOARD_COLORS]).size).toBe(20);
  });

  it("keeps dark text readable on every light color", () => {
    for (const c of LIGHT_BOARD_COLORS) {
      expect(isLightColor(c)).toBe(true);
      // rgba(0,0,0,0.87) on these is at least as dark as #212121.
      expect(contrast(c, "#212121")).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps white text readable on every dark color", () => {
    for (const c of DARK_BOARD_COLORS) {
      expect(isLightColor(c)).toBe(false);
      expect(contrast(c, "#ffffff")).toBeGreaterThanOrEqual(4.5);
      expect(boardTextColor(c)).toBe("#fff");
    }
  });

  it("handles colors from before the two sets", () => {
    for (const old of ["#b71c1c", "#bf360c", "#d32f2f", "#b45309", "#9a3412"]) {
      expect(boardTextColor(old)).toBe("#fff");
      expect(boardColorGroup(old)).toBe("dark");
    }
    expect(boardColorGroup("#FFCDD2")).toBe("light");
  });

  it("darkens a color", () => {
    expect(darken("#ffffff", 0.5)).toBe("#808080");
    expect(darken("#b3e5fc", 0)).toBe("#b3e5fc");
  });

  it("lightens a color", () => {
    expect(lighten("#000000", 0.5)).toBe("#808080");
    expect(lighten("#1565c0", 0)).toBe("#1565c0");
    expect(lighten("#1565c0", 1)).toBe("#ffffff");
  });

  it("gives every board color a light tint that keeps card text readable", () => {
    for (const c of [...LIGHT_BOARD_COLORS, ...DARK_BOARD_COLORS]) {
      const tint = boardTint(c);
      expect(isLightColor(tint)).toBe(true);
      // Card text (rgba(0,0,0,0.87), at least as dark as #212121) on the tint.
      expect(contrast(tint, "#212121")).toBeGreaterThanOrEqual(4.5);
      expect(tint).not.toBe("#ffffff");
    }
  });

  it("gives every board color an accent that shows on white cards", () => {
    for (const c of [...LIGHT_BOARD_COLORS, ...DARK_BOARD_COLORS]) {
      expect(contrast(boardAccent(c), "#ffffff")).toBeGreaterThanOrEqual(3);
    }
    // Dark colors are used as they are.
    expect(boardAccent("#1565c0")).toBe("#1565c0");
  });
});
