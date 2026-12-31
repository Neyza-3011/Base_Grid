import { randomUUID } from "crypto";
import path from "path";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../migrator";
import { getDisposablePostgresTestUrl } from "../test-utils/disposable-postgres-url";

const databaseUrl = getDisposablePostgresTestUrl(process.env.MIGRATOR_TEST_DATABASE_URL);
const describePostgres = databaseUrl ? describe : describe.skip;

describePostgres("PostgreSQL subscription-plan constraint", () => {
  let adminPool: Pool | undefined;
  let testPool: Pool | undefined;
  let schemaName = "";

  beforeAll(async () => {
    adminPool = new Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 5000 });
    schemaName = "bg_plan_constraint_" + randomUUID().replace(/-/g, "");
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

  it("accepts every supported plan and keeps legacy unassigned tenants valid", async () => {
    const supportedPlans = ["starter", "team", "business", "business_plus"];
    for (const planId of supportedPlans) {
      await testPool!.query(
        'INSERT INTO companies (id, name, "subscriptionPlanId") VALUES ($1, $2, $3)',
        ["company-" + randomUUID(), "Plan " + planId, planId],
      );
    }
    await testPool!.query(
      'INSERT INTO companies (id, name, "subscriptionPlanId") VALUES ($1, $2, NULL)',
      ["company-" + randomUUID(), "Legacy unassigned plan"],
    );
  });

  it("rejects unknown plan identifiers at the database boundary", async () => {
    await expect(
      testPool!.query(
        'INSERT INTO companies (id, name, "subscriptionPlanId") VALUES ($1, $2, $3)',
        ["company-" + randomUUID(), "Invalid plan", "enterprise_unreviewed"],
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });
});
