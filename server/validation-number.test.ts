import { describe, expect, it } from "vitest";
import { isNonEmptyString, isValidId, isValidCalendarDate, parseFiniteNumber } from "./validation";

describe("shared validation helpers", () => {
  it("accepts valid leap days and rejects impossible or non-canonical calendar dates", () => {
    expect(isValidCalendarDate("2028-02-29")).toBe(true);
    expect(isValidCalendarDate("2026-02-29")).toBe(false);
    expect(isValidCalendarDate("2026-04-31")).toBe(false);
    expect(isValidCalendarDate("2026-13-01")).toBe(false);
    expect(isValidCalendarDate("2026-2-01")).toBe(false);
  });

  it("parses finite numeric values without accepting non-finite numbers", () => {
    expect(parseFiniteNumber("12.5")).toBe(12.5);
    expect(parseFiniteNumber(0)).toBe(0);
    expect(parseFiniteNumber(undefined, 7)).toBe(7);
    expect(parseFiniteNumber(null, 7)).toBe(7);
    expect(parseFiniteNumber("not-a-number", 7)).toBe(7);
    expect(parseFiniteNumber(Number.NaN, 7)).toBe(7);
    expect(parseFiniteNumber(Number.POSITIVE_INFINITY, 7)).toBe(7);
    expect(parseFiniteNumber(Number.NEGATIVE_INFINITY, 7)).toBe(7);
  });

  it("enforces trimmed non-empty strings and the ID length limit", () => {
    expect(isNonEmptyString("  valid  ")).toBe(true);
    expect(isNonEmptyString("   ")).toBe(false);
    expect(isNonEmptyString("x".repeat(256))).toBe(false);
    expect(isValidId("x".repeat(100))).toBe(true);
    expect(isValidId("x".repeat(101))).toBe(false);
  });
});
