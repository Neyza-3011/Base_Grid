import type { CompanyRecord } from "./types";

export type CompanyTrialStatus =
  | { status: "active_trial"; trialStartedAt: string; trialEndsAt: string; daysRemaining: number }
  | { status: "expired"; trialStartedAt: string; trialEndsAt: string; daysRemaining: 0 }
  | { status: "active_plan"; trialStartedAt: string | null; trialEndsAt: string | null; daysRemaining: null }
  | { status: "legacy"; trialStartedAt: null; trialEndsAt: null; daysRemaining: null };

/** Builds a safe, server-authoritative summary for the billing screen. */
export function buildCompanyTrialStatus(company: Pick<CompanyRecord, "trialStartedAt" | "trialEndsAt" | "stripeSubscriptionStatus">, now = Date.now()): CompanyTrialStatus {
  const subscription = String(company.stripeSubscriptionStatus || "").trim().toLowerCase();
  const paid = subscription === "active" || subscription === "paid" || subscription === "attivo" || subscription === "attivo (piano base)" || subscription === "attivo (piano team pro)";
  if (paid) {
    return {
      status: "active_plan",
      trialStartedAt: company.trialStartedAt ?? null,
      trialEndsAt: company.trialEndsAt ?? null,
      daysRemaining: null,
    };
  }

  if (!company.trialStartedAt || !company.trialEndsAt) {
    return { status: "legacy", trialStartedAt: null, trialEndsAt: null, daysRemaining: null };
  }

  const start = new Date(company.trialStartedAt).getTime();
  const end = new Date(company.trialEndsAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || now < start) {
    // Invalid persisted state must never be presented as an active trial.
    return { status: "expired", trialStartedAt: company.trialStartedAt, trialEndsAt: company.trialEndsAt, daysRemaining: 0 };
  }

  if (now >= end) {
    return { status: "expired", trialStartedAt: company.trialStartedAt, trialEndsAt: company.trialEndsAt, daysRemaining: 0 };
  }

  return {
    status: "active_trial",
    trialStartedAt: company.trialStartedAt,
    trialEndsAt: company.trialEndsAt,
    daysRemaining: Math.max(1, Math.ceil((end - now) / (24 * 60 * 60 * 1000))),
  };
}
