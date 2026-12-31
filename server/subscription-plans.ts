/**
 * Commercial plan catalogue.
 *
 * This file defines the public pricing/seat contract in one place. It does not
 * activate billing or grant entitlements by itself: plan assignment must remain
 * server-authoritative and must not be inferred from free-form subscription status.
 */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const nestedValue of Object.values(value as unknown as Record<string, unknown>)) {
      deepFreeze(nestedValue);
    }
  }
  return value;
}

export const SUBSCRIPTION_PLANS = deepFreeze({
  starter: {
    id: "starter",
    name: "Starter",
    monthlyPriceEur: 39,
    maxUsers: 3,
    features: { assetRegister: false, companyBranding: false },
    target: "Imprese con un piccolo team operativo",
    includedCapabilities: [
      "Gestione clienti e sedi",
      "Pianificazione degli interventi",
      "Registrazione di ore e materiali",
      "Rapportini PDF e firme dove supportate dal flusso",
      "Ruoli e accessi aziendali",
    ],
  },
  team: {
    id: "team",
    name: "Team",
    monthlyPriceEur: 69,
    maxUsers: 6,
    features: { assetRegister: true, companyBranding: false },
    target: "Ufficio e tecnici coordinati",
    includedCapabilities: [
      "Tutte le capacità Starter",
      "Registro asset e impianti collegati",
      "Più utenti per coordinare ufficio e tecnici",
    ],
  },
  business: {
    id: "business",
    name: "Business",
    monthlyPriceEur: 99,
    maxUsers: 10,
    features: { assetRegister: true, companyBranding: true },
    target: "Imprese con più squadre e un flusso operativo strutturato",
    includedCapabilities: [
      "Tutte le capacità Team",
      "Logo aziendale nei rapportini PDF",
      "Capienza team più ampia",
    ],
  },
  business_plus: {
    id: "business_plus",
    name: "Business Plus",
    monthlyPriceEur: 149,
    maxUsers: 20,
    features: { assetRegister: true, companyBranding: true },
    target: "Imprese con un team più grande",
    includedCapabilities: [
      "Tutte le capacità Business",
      "Capienza fino a 20 utenti",
    ],
  },
} as const);

export type SubscriptionPlanId = keyof typeof SUBSCRIPTION_PLANS;
export type SubscriptionPlan = (typeof SUBSCRIPTION_PLANS)[SubscriptionPlanId];
export type SubscriptionPlanFeature = keyof (typeof SUBSCRIPTION_PLANS)["starter"]["features"];

export function getSubscriptionPlan(planId: unknown): SubscriptionPlan | null {
  if (typeof planId !== "string" || !Object.prototype.hasOwnProperty.call(SUBSCRIPTION_PLANS, planId)) {
    return null;
  }

  return SUBSCRIPTION_PLANS[planId as SubscriptionPlanId];
}

export function getSubscriptionPlanOrThrow(planId: unknown): SubscriptionPlan {
  const plan = getSubscriptionPlan(planId);
  if (!plan) {
    throw new Error("Unknown subscription plan");
  }
  return plan;
}
