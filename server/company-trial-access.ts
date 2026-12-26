import type { CompanyRecord } from "./types";

const ACTIVE_PAID_STATUSES = new Set(["active", "paid", "attivo", "attivo (piano base)", "attivo (piano team pro)"]);

/**
 * Legacy companies without a trial end date are deliberately unaffected.
 * Invalid persisted trial dates fail closed for writes.
 */
export function isCompanyTrialReadOnly(company: Pick<CompanyRecord, "trialEndsAt" | "stripeSubscriptionStatus">, now = Date.now()): boolean {
  if (!company.trialEndsAt) return false;

  const expiry = new Date(company.trialEndsAt).getTime();
  if (!Number.isFinite(expiry)) return true;

  const subscription = String(company.stripeSubscriptionStatus || "").trim().toLowerCase();
  if (ACTIVE_PAID_STATUSES.has(subscription) || subscription.startsWith("attivo (")) return false;

  return now >= expiry;
}
