-- Persistent platform-admin ban state and safe individual-account deletion.
ALTER TABLE users ADD COLUMN IF NOT EXISTS "isBanned" BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS "banReason" TEXT;
CREATE INDEX IF NOT EXISTS idx_users_company_banned
  ON users ("companyId", "isBanned");

-- Preserve audit history when a user account is physically deleted: keep the
-- event and target ID, but anonymize the actor reference rather than blocking
-- deletion or deleting historical audit rows.
DO $$
DECLARE
  v_constraint TEXT;
BEGIN
  IF to_regclass('admin_audit_events') IS NOT NULL THEN
    FOR v_constraint IN
      SELECT conname
      FROM pg_constraint
      WHERE conrelid = 'admin_audit_events'::regclass
        AND contype = 'f'
        AND confrelid = 'users'::regclass
        AND conkey = ARRAY[(
          SELECT attnum
          FROM pg_attribute
          WHERE attrelid = 'admin_audit_events'::regclass
            AND attname = 'actorUserId'
        )]::smallint[]
    LOOP
      EXECUTE format('ALTER TABLE admin_audit_events DROP CONSTRAINT %I', v_constraint);
    END LOOP;
  END IF;
END $$;

ALTER TABLE admin_audit_events ALTER COLUMN "actorUserId" DROP NOT NULL;
ALTER TABLE admin_audit_events
  ADD CONSTRAINT fk_admin_audit_actor_user
  FOREIGN KEY ("actorUserId") REFERENCES users(id) ON DELETE SET NULL;
