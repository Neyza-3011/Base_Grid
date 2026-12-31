-- Migration 022: remove broad table/sequence access from Supabase API roles.
-- BaseGrid is server-authoritative and uses the PostgreSQL connection from the backend;
-- the frontend routes requests through the backend and does not use Supabase Data API.
-- RLS without policies is default-deny, but it does not protect TRUNCATE privileges.
-- Keep service_role and the migration owner unchanged.

DO $$
DECLARE
  target_schema TEXT := current_schema();
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE format(
      'REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA %I FROM anon, authenticated',
      target_schema
    );
    EXECUTE format(
      'REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA %I FROM anon, authenticated',
      target_schema
    );
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES IN SCHEMA %I REVOKE ALL PRIVILEGES ON TABLES FROM anon, authenticated',
      target_schema
    );
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES IN SCHEMA %I REVOKE ALL PRIVILEGES ON SEQUENCES FROM anon, authenticated',
      target_schema
    );
  END IF;
END $$;
