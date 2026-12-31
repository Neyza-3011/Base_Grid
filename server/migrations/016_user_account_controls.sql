-- Persistent platform-level user bans and safe account deletion.
ALTER TABLE users ADD COLUMN IF NOT EXISTS "isBanned" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS "banReason" TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS "bannedAt" TIMESTAMP WITH TIME ZONE;

-- Preserve historical actor IDs in the append-only audit log without requiring
-- the deleted user identity row to remain. The actor ID is an opaque identifier;
-- it does not contain email/name data and remains useful for audit correlation.
DO $$
DECLARE
  constraint_name TEXT;
BEGIN
  IF to_regclass('admin_audit_events') IS NOT NULL THEN
    FOR constraint_name IN
      SELECT conname
      FROM pg_constraint
      WHERE conrelid = 'admin_audit_events'::regclass
        AND contype = 'f'
        AND confrelid = 'users'::regclass
    LOOP
      EXECUTE format('ALTER TABLE admin_audit_events DROP CONSTRAINT %I', constraint_name);
    END LOOP;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_users_company_banned
  ON users ("companyId", "isBanned");
