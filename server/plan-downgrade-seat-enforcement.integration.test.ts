import { randomUUID } from "crypto";
import path from "path";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresAdapter } from "./db-postgres";
import { loadMigrationsFromDir, runMigrations } from "./migrator";
import { CompanyService } from "./services/company.service";

const testDatabaseUrl = process.env.MIGRATOR_TEST_DATABASE_URL;
const postgresDescribe = testDatabaseUrl ? describe : describe.skip;

postgresDescribe("Commercial plan downgrade seat enforcement (PostgreSQL)", () => {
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
      throw new Error("Plan downgrade tests require a loopback *_test database URL.");
    }

    adminPool = new Pool({ connectionString: testDatabaseUrl, max: 2, connectionTimeoutMillis: 5000 });
    schemaName = "bg_plan_downgrade_" + runId;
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

  it("preserves existing seats but rejects new invitations after a downgrade lowers the cap", async () => {
    const owner = await adapter!.createUser({
      email: `plan-downgrade-owner-${runId}@example.test`,
      fullName: "Plan Downgrade Owner",
      companyName: "Plan Downgrade Test",
      password: "Test-only-password-123!",
      role: "owner",
    });
    const companyId = owner.company.id;
    const companyService = new CompanyService(adapter!);

    await companyService.updateCompanySettings(companyId, { subscriptionPlanId: "business_plus" }, "superadmin");
    for (let i = 0; i < 3; i += 1) {
      await adapter!.createTeamMemberWithInvite({
        companyId,
        companyName: owner.company.name,
        inviterId: owner.user.id,
        email: `plan-downgrade-member-${i}-${runId}@example.test`,
        fullName: `Plan Downgrade Member ${i}`,
        role: "technician",
        passwordHash: "test-hash",
        salt: "test-salt",
        tokenHash: randomUUID(),
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      });
    }

    const beforeDowngrade = await adapter!.getUsersByCompany(companyId);
    expect(beforeDowngrade.filter((member) => member.isActive && member.role !== "superadmin")).toHaveLength(4);

    const previousPaymentStatus = owner.company.stripeSubscriptionStatus;
    const downgraded = await companyService.updateCompanySettings(companyId, { subscriptionPlanId: "starter" }, "superadmin");
    expect(downgraded.subscriptionPlanId).toBe("starter");
    expect(downgraded.maxUsers).toBe(3);
    expect(downgraded.stripeSubscriptionStatus).toBe(previousPaymentStatus);

    const afterDowngrade = await adapter!.getUsersByCompany(companyId);
    expect(afterDowngrade.filter((member) => member.isActive && member.role !== "superadmin")).toHaveLength(4);

    await expect(adapter!.createTeamMemberWithInvite({
      companyId,
      companyName: owner.company.name,
      inviterId: owner.user.id,
      email: `plan-downgrade-over-cap-${runId}@example.test`,
      fullName: "Over Cap Member",
      role: "technician",
      passwordHash: "test-hash",
      salt: "test-salt",
      tokenHash: randomUUID(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    })).rejects.toThrow(/limite utenti raggiunto/i);

    const afterRejectedInvite = await adapter!.getUsersByCompany(companyId);
    expect(afterRejectedInvite.filter((member) => member.isActive && member.role !== "superadmin")).toHaveLength(4);
  }, 30_000);
});
