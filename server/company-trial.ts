import { createHash } from "crypto";
import type { CompanyRecord } from "./types";

export const COMPANY_TRIAL_DURATION_MS = 14 * 24 * 60 * 60 * 1000;

type CompanyTrialFields = Required<
  Pick<CompanyRecord, "trialStartedAt" | "trialEndsAt" | "trialGrantKey">
>;

/**
 * Creates the initial trial grant for a self-service signup.
 * The key is hashed so the raw owner email is never stored in the company row.
 */
export function createCompanyTrial(now: string, ownerEmail: string): CompanyTrialFields {
  const startedAt = new Date(now);
  if (!Number.isFinite(startedAt.getTime())) {
    throw new Error("Invalid company trial start timestamp");
  }
  const normalizedEmail = ownerEmail.trim().toLowerCase();
  if (!normalizedEmail) {
    throw new Error("Company trial requires a normalized owner email");
  }

  return {
    trialStartedAt: startedAt.toISOString(),
    trialEndsAt: new Date(startedAt.getTime() + COMPANY_TRIAL_DURATION_MS).toISOString(),
    trialGrantKey: createHash("sha256")
      .update(`basegrid:trial:owner-email:${normalizedEmail}`)
      .digest("hex"),
  };
}
