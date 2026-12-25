-- P0 billing: persisted trial timestamps and a unique one-time grant key.
-- Nullable fields intentionally leave existing companies without a retroactive trial.
ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS "trialStartedAt" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "trialEndsAt" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "trialGrantKey" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_companies_trial_grant_key_unique
  ON companies ("trialGrantKey")
  WHERE "trialGrantKey" IS NOT NULL;

ALTER TABLE companies
  ADD CONSTRAINT companies_trial_window_valid
  CHECK (
    ("trialStartedAt" IS NULL AND "trialEndsAt" IS NULL)
    OR
    ("trialStartedAt" IS NOT NULL AND "trialEndsAt" IS NOT NULL AND "trialEndsAt" > "trialStartedAt")
  );
