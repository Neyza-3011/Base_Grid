import { describe, expect, it } from "vitest";
import { isValidCalendarDate, isValidTime } from "./validation";

describe("isValidCalendarDate", () => {
  it.each([
    "1900-01-01",
    "2000-02-29",
    "2024-02-29",
    "2100-12-31",
  ])("accepts valid calendar date %s within the supported year range", (value) => {
    expect(isValidCalendarDate(value)).toBe(true);
  });

  it.each([
    "1899-12-31",
    "2101-01-01",
    "1900-02-29",
    "2023-02-29",
    "2026-02-30",
    "2026-13-01",
    "2026-00-10",
    "2026-1-01",
    "",
    null,
    20261224,
  ])("rejects malformed or out-of-range calendar date %s", (value) => {
    expect(isValidCalendarDate(value)).toBe(false);
  });
});

describe("isValidTime", () => {
  it.each(["00:00", "09:05", "12:30", "23:59"])("accepts valid 24-hour time %s", (value) => {
    expect(isValidTime(value)).toBe(true);
  });

  it.each([
    "24:00",
    "23:60",
    "9:05",
    "12:5",
    "-1:00",
    "12:99",
    "",
    null,
    1230,
  ])("rejects malformed or out-of-range time %s", (value) => {
    expect(isValidTime(value)).toBe(false);
  });
});
