-- Persist the commercial plan separately from payment/subscription status.
-- Legacy tenants remain unassigned until a trusted platform administrator assigns a plan.
ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS "subscriptionPlanId" VARCHAR(32);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'companies_subscription_plan_id_check'
      AND conrelid = 'companies'::regclass
  ) THEN
    ALTER TABLE companies
      ADD CONSTRAINT companies_subscription_plan_id_check
      CHECK (
        "subscriptionPlanId" IS NULL
        OR "subscriptionPlanId" IN ('starter', 'team', 'business', 'business_plus')
      );
  END IF;
END $$;
