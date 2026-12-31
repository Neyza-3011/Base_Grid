-- Migration 021: Cover composite tenant foreign keys with matching indexes.
-- These indexes keep referential checks and tenant-scoped relationship lookups
-- efficient as the operational tables grow. Existing single-column indexes remain
-- in place where they support other query patterns.

CREATE INDEX IF NOT EXISTS idx_assets_fk_tenant_location_consistency
  ON assets ("locationId", "customerId", "companyId");

CREATE INDEX IF NOT EXISTS idx_interventions_fk_asset_hierarchy
  ON interventions ("assetId", "customerId", "locationId", "companyId");

CREATE INDEX IF NOT EXISTS idx_interventions_fk_created_by_tenant
  ON interventions ("createdBy", "companyId");

CREATE INDEX IF NOT EXISTS idx_interventions_fk_customer_tenant
  ON interventions ("customerId", "companyId");

CREATE INDEX IF NOT EXISTS idx_interventions_fk_location_customer_tenant
  ON interventions ("locationId", "customerId", "companyId");

CREATE INDEX IF NOT EXISTS idx_interventions_fk_technician_tenant
  ON interventions ("technicianId", "companyId");

CREATE INDEX IF NOT EXISTS idx_interventions_fk_updated_by_tenant
  ON interventions ("updatedBy", "companyId");

CREATE INDEX IF NOT EXISTS idx_invite_tokens_fk_invited_by
  ON invite_tokens ("invitedBy");

CREATE INDEX IF NOT EXISTS idx_locations_fk_tenant_consistency
  ON locations ("customerId", "companyId");

CREATE INDEX IF NOT EXISTS idx_reports_fk_customer_tenant
  ON reports ("customerId", "companyId");

CREATE INDEX IF NOT EXISTS idx_reports_fk_intervention_tenant
  ON reports ("interventionId", "companyId");

CREATE INDEX IF NOT EXISTS idx_reports_fk_location_customer_tenant
  ON reports ("locationId", "customerId", "companyId");
