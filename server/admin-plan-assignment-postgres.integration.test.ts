import { randomUUID } from "crypto";
import path from "path";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresAdapter } from "./db-postgres";
import { loadMigrationsFromDir, runMigrations } from "./migrator";
import { CompanyService } from "./services/company.service";

const testDatabaseUrl = process.env.MIGRATOR_TEST_DATABASE_URL;
const postgresDescribe = testDatabaseUrl ? describe : describe.skip;

postgresDescribe("PostgreSQL commercial plan assignment and audit", () => {
  let adminPool: Pool | undefined;
  let testPool: Pool | undefined;
  let adapter: PostgresAdapter | undefined;
  let schemaName = "";
  const runId = randomUUID().replace(/-/g, "");

  beforeAll(async () => {
    if (!testDatabaseUrl) return;
    const parsedUrl = new URL(testDatabaseUrl);
    const databaseName = parsedUrl.pathname.replace(/^\//, "");
    if (!["localhost", "127.0.0.1", "::1"].includes(parsedUrl.hostname) || !databaseName.endsWith("_test")) {
      throw new Error("Plan assignment tests require a loopback *_test database URL.");
    }
    adminPool = new Pool({ connectionString: testDatabaseUrl, max: 2, connectionTimeoutMillis: 5000 });
    schemaName = "bg_plan_assign_audit_" + runId;
    await adminPool.query(`CREATE SCHEMA "${schemaName}"`);
    testPool = new Pool({
      connectionString: testDatabaseUrl,
      options: `-c search_path=${schemaName}`,
      max: 4,
      connectionTimeoutMillis: 5000,
    });
    await runMigrations(testPool, {
      migrations: loadMigrationsFromDir(path.resolve(__dirname, "migrations")),
    });
    adapter = new PostgresAdapter(testPool);
  }, 60_000);

  afterAll(async () => {
    if (testPool) await testPool.end();
    if (adminPool && schemaName) await adminPool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
    if (adminPool) await adminPool.end();
  }, 15_000);

  it("persists an audited plan assignment and returns it in tenant reads without changing payment status", async () => {
    const owner = await adapter!.createUser({
      email: `plan-assign-owner-${runId}@example.test`,
      fullName: "Plan Assignment Owner",
      companyName: "Plan Assignment Test",
      password: "Test-only-password-123!",
      role: "owner",
    });
    const companyId = owner.company.id;
    const companyService = new CompanyService(adapter!);

    const updated = await companyService.updateCompanySettings(
      companyId,
      { subscriptionPlanId: "team" },
      "superadmin",
      {
        actorUserId: owner.user.id,
        action: "tenant.plan.assigned",
        targetType: "company",
        targetId: companyId,
      },
    );

    expect(updated.subscriptionPlanId).toBe("team");
    expect(updated.maxUsers).toBe(6);
    expect(updated.stripeSubscriptionStatus).toBe(owner.company.stripeSubscriptionStatus);

    const reread = await adapter!.findCompanyById(companyId);
    expect(reread?.subscriptionPlanId).toBe("team");
    expect(reread?.maxUsers).toBe(6);

    const tenantSummary = (await adapter!.getAllTenants()).find((company) => company.id === companyId);
    expect(tenantSummary?.subscriptionPlanId).toBe("team");

    const auditEvents = await adapter!.getAdminAuditEvents(20);
    expect(auditEvents).toEqual(expect.arrayContaining([
      expect.objectContaining({
        actorUserId: owner.user.id,
        action: "tenant.plan.assigned",
        targetType: "company",
        targetId: companyId,
        metadata: { changedFields: "subscriptionPlanId,maxUsers" },
      }),
    ]));
  }, 30_000);
});
