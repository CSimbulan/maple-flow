import { describe, expect, it } from "vitest";
import {
  addDays,
  calendarDay,
  isTimeZone,
  nextWeekStart,
  startOfDay,
  weekAfter,
  weekOf,
  weekRangeLabel,
} from "./weekly";

const MONDAY = 1;
const TORONTO = "America/Toronto";
const at = (iso: string) => new Date(iso);
// formatRange puts thin spaces around the dash.
const plain = (s: string) => s.replace(/\s/g, " ");

describe("weekOf", () => {
  it("finds the most recent start day, the start day itself included", () => {
    // Wednesday Dec 16, 2026.
    expect(weekOf(at("2026-12-16T15:00:00Z"), MONDAY, "UTC")).toBe("2026-12-14");
    expect(weekOf(at("2026-12-14T00:00:00Z"), MONDAY, "UTC")).toBe("2026-12-14");
    expect(weekOf(at("2026-12-13T23:59:59Z"), MONDAY, "UTC")).toBe("2026-12-07");
  });

  it("wraps around the week for any start day", () => {
    expect(weekOf(at("2026-12-16T15:00:00Z"), 0, "UTC")).toBe("2026-12-13");
    // Monday Dec 14 with weeks starting Thursday: the week began Thursday Dec 10.
    expect(weekOf(at("2026-12-14T12:00:00Z"), 4, "UTC")).toBe("2026-12-10");
    expect(weekOf(at("2026-12-19T12:00:00Z"), 6, "UTC")).toBe("2026-12-19");
  });

  it("uses the calendar day in the chosen time zone", () => {
    // 11:30 PM Sunday in Toronto is already Monday in UTC.
    expect(weekOf(at("2026-12-14T04:30:00Z"), MONDAY, TORONTO)).toBe("2026-12-07");
    expect(weekOf(at("2026-12-14T05:00:00Z"), MONDAY, TORONTO)).toBe("2026-12-14");
    expect(calendarDay(at("2026-12-14T04:30:00Z"), TORONTO)).toBe("2026-12-13");
  });
});

describe("startOfDay", () => {
  it("is midnight in the time zone", () => {
    expect(startOfDay("2026-12-14", "UTC").toISOString()).toBe("2026-12-14T00:00:00.000Z");
    expect(startOfDay("2026-12-14", TORONTO).toISOString()).toBe("2026-12-14T05:00:00.000Z");
    expect(startOfDay("2026-12-14", "Asia/Kolkata").toISOString()).toBe("2026-12-13T18:30:00.000Z");
  });

  it("follows daylight saving changes", () => {
    // Clocks went forward on Sunday Mar 8, 2026 and back on Sunday Nov 1, 2026.
    expect(startOfDay("2026-03-02", TORONTO).toISOString()).toBe("2026-03-02T05:00:00.000Z");
    expect(startOfDay("2026-03-09", TORONTO).toISOString()).toBe("2026-03-09T04:00:00.000Z");
    expect(startOfDay("2026-10-26", TORONTO).toISOString()).toBe("2026-10-26T04:00:00.000Z");
    expect(startOfDay("2026-11-02", TORONTO).toISOString()).toBe("2026-11-02T05:00:00.000Z");
  });
});

describe("weekAfter and nextWeekStart", () => {
  it("is seven calendar days later at local midnight, across a DST change", () => {
    expect(weekAfter("2026-03-02", TORONTO)).toEqual({
      day: "2026-03-09",
      startsAt: at("2026-03-09T04:00:00Z"),
    });
    expect(nextWeekStart(at("2026-10-28T16:00:00Z"), MONDAY, TORONTO)).toEqual({
      day: "2026-11-02",
      startsAt: at("2026-11-02T05:00:00Z"),
    });
  });

  it("crosses month and year ends", () => {
    expect(addDays("2026-12-28", 7)).toBe("2027-01-04");
    expect(nextWeekStart(at("2026-12-30T12:00:00Z"), MONDAY, "UTC").day).toBe("2027-01-04");
  });
});

describe("weekRangeLabel", () => {
  it("shows the week's first and last day", () => {
    expect(plain(weekRangeLabel("2026-12-14", "en-US"))).toBe("Dec 14 – 20");
    expect(plain(weekRangeLabel("2026-11-30", "en-US"))).toBe("Nov 30 – Dec 6");
    // Weeks that cross New Year name both years.
    expect(plain(weekRangeLabel("2026-12-28", "en-US"))).toBe("Dec 28, 2026 – Jan 3, 2027");
  });
});

describe("isTimeZone", () => {
  it("accepts IANA names only", () => {
    expect(isTimeZone(TORONTO)).toBe(true);
    expect(isTimeZone("UTC")).toBe(true);
    expect(isTimeZone("Mars/Olympus")).toBe(false);
    expect(isTimeZone("")).toBe(false);
  });
});
