import { describe, expect, it } from "vitest";
import { findDurations, findDateMentions, segment, toDays, calendarUpper } from "../src/index.js";
import { NOW } from "./fixtures.js";

describe("durations", () => {
  it("reads ranges, words and business days", () => {
    const [d] = findDurations("arrives in 3-5 business days");
    expect(d).toMatchObject({ min: 3, max: 5, business: true, unit: "day" });
    expect(findDurations("within sixty (60) days")[0]).toMatchObject({ min: 60, max: 60 });
    expect(findDurations("two weeks")[0]).toMatchObject({ max: 2, unit: "week" });
    expect(toDays(2, "week")).toBe(14);
  });
  it("converts business days to a calendar upper bound", () => {
    expect(calendarUpper(5, true)).toBeGreaterThanOrEqual(7);
    expect(calendarUpper(5, false)).toBe(5);
  });
});

describe("dates", () => {
  it("resolves relative and named dates against now", () => {
    expect(findDateMentions("it will arrive tomorrow", NOW)[0]?.daysFromNow).toBe(1);
    const xmas = findDateMentions("before Christmas", NOW)[0];
    expect(xmas?.latest).toBe("2026-12-24");
  });
});

describe("segment", () => {
  it("splits sentences without breaking abbreviations", () => {
    const s = segment("Ships via U.S. mail. Returns are free.");
    expect(s.map((x) => x.text)).toEqual(["Ships via U.S. mail.", "Returns are free."]);
  });
});
