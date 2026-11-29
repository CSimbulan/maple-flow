// Board background colors, in two sets: light colors (dark text on them) and dark colors (white
// text). Every pairing keeps at least 4.5:1 contrast (WCAG AA), which the tests check. Shared by
// the pickers and every place that draws on a board's color.

/** Pastels: board text and controls turn dark on these. */
export const LIGHT_BOARD_COLORS = [
  "#ffcdd2", // red
  "#ffe0b2", // orange
  "#fff9c4", // yellow
  "#dcedc8", // lime
  "#c8e6c9", // green
  "#b2dfdb", // teal
  "#b3e5fc", // sky
  "#c5cae9", // indigo
  "#e1bee7", // purple
  "#f8bbd0", // pink
] as const;

/** Deep colors: board text and controls stay white on these. The first is the default. */
export const DARK_BOARD_COLORS = [
  "#c62828", // brand red
  "#c2410c", // brand orange
  "#ad1457", // pink
  "#6a1b9a", // purple
  "#283593", // indigo
  "#1565c0", // blue
  "#00695c", // teal
  "#2e7d32", // green
  "#5d4037", // brown
  "#37474f", // slate
] as const;

export const DEFAULT_BOARD_COLOR = DARK_BOARD_COLORS[0];

/** Text on light boards (MUI's primary text color). */
export const DARK_TEXT = "rgba(0, 0, 0, 0.87)";

function channels(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** WCAG relative luminance of a #rrggbb color (0 black, 1 white). */
export function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two #rrggbb colors (1 to 21). */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Whether a board color is light, so text on it should be dark. Decided by which reads better,
 * so it also works for colors outside the two sets (boards from before them).
 */
export const isLightColor = (hex: string) => contrast(hex, "#000000") > contrast(hex, "#ffffff");

/** The text color for a board background: dark on light colors, white on dark ones. */
export const boardTextColor = (hex: string) => (isLightColor(hex) ? DARK_TEXT : "#fff");

/** Which set a color belongs to, for opening the picker on it (dark if it's in neither). */
export const boardColorGroup = (hex: string): "light" | "dark" =>
  (LIGHT_BOARD_COLORS as readonly string[]).includes(hex.toLowerCase()) ? "light" : "dark";

/** `hex` mixed with black by `amount` (0 to 1), e.g. for a line that must show on white. */
export function darken(hex: string, amount: number): string {
  return `#${channels(hex)
    .map((c) =>
      Math.round(c * (1 - amount))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** `hex` mixed with white by `amount` (0 to 1). */
export function lighten(hex: string, amount: number): string {
  return `#${channels(hex)
    .map((c) =>
      Math.round(c + (255 - c) * amount)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/**
 * A light tint of the board's color, as a card background (e.g. a card highlighted by search).
 * Deep colors are mostly mixed away; pastels are already light, so they keep more of themselves
 * to still read as their color on a white card. Dark text stays readable on either.
 */
export const boardTint = (hex: string) => lighten(hex, isLightColor(hex) ? 0.4 : 0.85);

/** A #rrggbb color as hue (0-360), saturation and lightness (0-1). */
function toHsl(hex: string): [number, number, number] {
  const [r, g, b] = channels(hex).map((c) => c / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h =
    max === r
      ? ((g - b) / d + (g < b ? 6 : 0)) * 60
      : max === g
        ? ((b - r) / d + 2) * 60
        : ((r - g) / d + 4) * 60;
  return [h, s, l];
}

function fromHsl(h: number, s: number, l: number): string {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return `#${[f(0), f(8), f(4)]
    .map((x) =>
      Math.round(x * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/**
 * The board's color as an accent on white cards (the hover outline, the line under titles):
 * the color itself on dark boards. On light ones it's made darker, keeping its hue and
 * saturation (mixing with black would dull it), just until it reaches 3:1 against white, the
 * minimum for borders and other non-text marks.
 */
export function boardAccent(hex: string): string {
  if (!isLightColor(hex)) return hex;
  const [h, s, l] = toHsl(hex);
  for (let lightness = l; lightness > 0; lightness -= 0.01) {
    const accent = fromHsl(h, s, lightness);
    if (contrast(accent, "#ffffff") >= 3) return accent;
  }
  return darken(hex, 0.6);
}
