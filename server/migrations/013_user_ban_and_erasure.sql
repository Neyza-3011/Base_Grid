-- Persistent platform-admin controls for individual accounts.
-- Account erasure is an identity tombstone: operational records and immutable audit
-- history retain referential integrity while login identity/credentials are removed.
ALTER TABLE users ADD COLUMN IF NOT EXISTS "isBanned" BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS "banReason" TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS "isDeleted" BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE users
SET "isBanned" = COALESCE("isBanned", FALSE),
    "isDeleted" = COALESCE("isDeleted", FALSE)
WHERE "isBanned" IS NULL OR "isDeleted" IS NULL;

ALTER TABLE users DROP CONSTRAINT IF EXISTS chk_users_deleted_inactive;
ALTER TABLE users ADD CONSTRAINT chk_users_deleted_inactive
  CHECK ("isDeleted" = FALSE OR "isActive" = FALSE);

CREATE INDEX IF NOT EXISTS idx_users_company_deleted
  ON users ("companyId", "isDeleted");
