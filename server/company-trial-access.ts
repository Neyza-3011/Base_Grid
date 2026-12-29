import type { CompanyRecord } from "./types";

const ACTIVE_PAID_STATUSES = new Set(["active", "paid", "attivo", "attivo (piano base)", "attivo (piano team pro)"]);

/**
 * Legacy companies without trial dates are not retroactively restricted.
 * Active unpaid trials remain writable until the exclusive expiry instant.
 * Partial or malformed persisted trial state fails closed for writes.
 */
export function isCompanyTrialReadOnly(
  company: Pick<CompanyRecord, "trialStartedAt" | "trialEndsAt" | "stripeSubscriptionStatus">,
  now = Date.now(),
): boolean {
  if (!company.trialStartedAt && !company.trialEndsAt) return false;
  if (!company.trialStartedAt || !company.trialEndsAt) return true;

  const start = new Date(company.trialStartedAt).getTime();
  const expiry = new Date(company.trialEndsAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(expiry) || expiry <= start) return true;
  if (now < start) return true;

  const subscription = String(company.stripeSubscriptionStatus || "").trim().toLowerCase();
  if (ACTIVE_PAID_STATUSES.has(subscription)) return false;

  return now >= expiry;
}
