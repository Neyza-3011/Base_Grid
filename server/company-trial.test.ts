import { describe, expect, it } from "vitest";
import { COMPANY_TRIAL_DURATION_MS, createCompanyTrial } from "./company-trial";

describe("company trial grant", () => {
  it("creates an exact 14-day window and hashes the normalized owner email", () => {
    const trial = createCompanyTrial("2026-12-25T10:00:00.000Z", " Owner@Example.com ");
    expect(trial.trialStartedAt).toBe("2026-12-25T10:00:00.000Z");
    expect(new Date(trial.trialEndsAt).getTime() - new Date(trial.trialStartedAt).getTime()).toBe(COMPANY_TRIAL_DURATION_MS);
    expect(trial.trialGrantKey).toMatch(/^[a-f0-9]{64}$/);
    expect(trial.trialGrantKey).not.toContain("owner@example.com");
    expect(trial).toEqual(createCompanyTrial("2026-12-25T10:00:00.000Z", "owner@example.com"));
  });

  it("rejects invalid start timestamps and empty owner identities", () => {
    expect(() => createCompanyTrial("invalid", "owner@example.com")).toThrow("Invalid company trial start timestamp");
    expect(() => createCompanyTrial("2026-12-25T10:00:00.000Z", "  ")).toThrow("Company trial requires a normalized owner email");
  });
});
