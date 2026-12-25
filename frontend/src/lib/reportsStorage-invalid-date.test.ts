import { describe, expect, it } from "vitest";
import { formatLocalDateISO } from "./reportsStorage";

describe("formatLocalDateISO invalid input", () => {
  it("rejects an invalid Date instead of returning NaN components", () => {
    expect(() => formatLocalDateISO(new Date(Number.NaN))).toThrow(RangeError);
    expect(() => formatLocalDateISO(new Date(Number.NaN))).toThrow("Data non valida");
  });

  it("preserves local-calendar formatting for valid dates", () => {
    expect(formatLocalDateISO(new Date(2026, 0, 5, 12, 0, 0))).toBe("2026-01-05");
  });
});
