import type { CompanyRecord } from "./types";

const ACTIVE_PAID_STATUSES = new Set(["active", "paid", "attivo", "attivo (piano base)", "attivo (piano team pro)"]);

/**
 * Legacy companies without a trial end date are deliberately unaffected.
 * Invalid persisted trial dates fail closed for writes.
 */
export function isCompanyTrialReadOnly(company: Pick<CompanyRecord, "trialStartedAt" | "trialEndsAt" | "stripeSubscriptionStatus">, now = Date.now()): boolean {
  // Legacy companies have neither trial timestamp and remain unaffected.
  if (!company.trialStartedAt && !company.trialEndsAt) return false;
  // Partial or malformed persisted trial state fails closed for writes.
  if (!company.trialStartedAt || !company.trialEndsAt) return true;

  const start = new Date(company.trialStartedAt).getTime();
  const expiry = new Date(company.trialEndsAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(expiry) || expiry <= start) return true;

  const subscription = String(company.stripeSubscriptionStatus || "").trim().toLowerCase();
  if (ACTIVE_PAID_STATUSES.has(subscription)) return false;

  // An unpaid trial is read-only throughout its 14-day window, not only after expiry.
  // Keep the parsed dates above as an integrity check and fail closed for malformed state.
  return true;
}
