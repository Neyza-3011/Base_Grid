-- CEO tenant deletion lifecycle: reversible 30-day recovery window.
-- Permanent erasure remains gated by the operational contract until backup retention
-- and all external persistence locations are verified.
ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS "deletionScheduledAt" TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS "purgeAfter" TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS "deletionPreviousIsActive" BOOLEAN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON c.conrelid = t.oid
    JOIN pg_namespace n ON t.relnamespace = n.oid
    WHERE c.conname = 'companies_deletion_lifecycle_consistency'
      AND t.relname = 'companies'
      AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE companies
      ADD CONSTRAINT companies_deletion_lifecycle_consistency
      CHECK (
        ("deletionScheduledAt" IS NULL AND "purgeAfter" IS NULL AND "deletionPreviousIsActive" IS NULL)
        OR
        ("deletionScheduledAt" IS NOT NULL AND "purgeAfter" IS NOT NULL AND "deletionPreviousIsActive" IS NOT NULL
          AND "purgeAfter" > "deletionScheduledAt")
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_companies_purge_after
  ON companies ("purgeAfter")
  WHERE "deletionScheduledAt" IS NOT NULL;
