import { NextFunction, Request, Response } from "express";
import { getSubscriptionPlan, type SubscriptionPlanFeature } from "../subscription-plans";

/**
 * Enforces a server-side plan feature when a tenant has an explicit plan.
 * Legacy/unassigned tenants retain existing behavior until migrated/assigned.
 */
export function requirePlanFeature(feature: SubscriptionPlanFeature) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.user?.role === "superadmin") {
      next();
      return;
    }

    if (!req.company) {
      res.status(403).json({
        code: "PLAN_CONTEXT_MISSING",
        detail: "Il contesto aziendale non è disponibile. Ricarica la sessione o contatta il supporto.",
      });
      return;
    }

    const planId = req.company.subscriptionPlanId;
    if (planId == null) {
      next();
      return;
    }

    const plan = getSubscriptionPlan(planId);
    if (!plan) {
      res.status(403).json({
        code: "PLAN_CONFIGURATION_INVALID",
        detail: "Il piano aziendale non è valido. Contatta il supporto.",
      });
      return;
    }

    if (!plan.features[feature]) {
      res.status(403).json({
        code: "PLAN_FEATURE_NOT_INCLUDED",
        detail: "Questa funzione non è inclusa nel piano aziendale assegnato.",
      });
      return;
    }

    next();
  };
}
