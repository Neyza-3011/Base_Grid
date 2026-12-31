import path from "path";
import { randomUUID } from "crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../migrator";
import { getDisposablePostgresTestUrl } from "../test-utils/disposable-postgres-url";

const databaseUrl = getDisposablePostgresTestUrl(process.env.MIGRATOR_TEST_DATABASE_URL);
const describePostgres = databaseUrl ? describe : describe.skip;

const expectedIndexes = [
  "idx_assets_fk_tenant_location_consistency",
  "idx_interventions_fk_asset_hierarchy",
  "idx_interventions_fk_created_by_tenant",
  "idx_interventions_fk_customer_tenant",
  "idx_interventions_fk_location_customer_tenant",
  "idx_interventions_fk_technician_tenant",
  "idx_interventions_fk_updated_by_tenant",
  "idx_invite_tokens_fk_invited_by",
  "idx_locations_fk_tenant_consistency",
  "idx_reports_fk_customer_tenant",
  "idx_reports_fk_intervention_tenant",
  "idx_reports_fk_location_customer_tenant",
];

describePostgres("PostgreSQL tenant foreign-key indexes", () => {
  let adminPool: Pool | undefined;
  let testPool: Pool | undefined;
  let schemaName = "";

  beforeAll(async () => {
    adminPool = new Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 5000 });
    schemaName = "bg_fk_indexes_" + randomUUID().replace(/-/g, "");
    await adminPool.query('CREATE SCHEMA "' + schemaName + '"');
    testPool = new Pool({
      connectionString: databaseUrl,
      options: "-c search_path=" + schemaName,
      max: 2,
      connectionTimeoutMillis: 5000,
    });
    await runMigrations(testPool, { migrationsDir: path.resolve(__dirname) });
  });

  afterAll(async () => {
    if (testPool) await testPool.end();
    if (schemaName && adminPool) {
      await adminPool.query('DROP SCHEMA IF EXISTS "' + schemaName + '" CASCADE');
    }
    if (adminPool) await adminPool.end();
  });

  it("creates every index recommended for composite tenant foreign keys", async () => {
    const result = await testPool!.query(
      "SELECT indexname FROM pg_indexes WHERE schemaname = current_schema() AND indexname = ANY($1::text[]) ORDER BY indexname",
      [expectedIndexes],
    );
    expect(result.rows.map((row) => row.indexname)).toEqual([...expectedIndexes].sort());
  });
});
