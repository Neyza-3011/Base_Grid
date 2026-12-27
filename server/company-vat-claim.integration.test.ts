import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { randomUUID } from "crypto";
import path from "path";
import { PostgresAdapter } from "./db-postgres";
import { loadMigrationsFromDir, runMigrations } from "./migrator";
import { createCompanyVatTrialGrantKey } from "./company-trial-identity";

const testDatabaseUrl = process.env.MIGRATOR_TEST_DATABASE_URL;
const describePostgres = testDatabaseUrl ? describe : describe.skip;

describePostgres("PostgreSQL one-time VAT trial claim under concurrency", () => {
  let adminPool: Pool | undefined;
  let testPool: Pool | undefined;
  let adapter: PostgresAdapter | undefined;
  let schemaName = "";

  beforeAll(async () => {
    if (!testDatabaseUrl) return;

    const parsedUrl = new URL(testDatabaseUrl);
    const databaseName = parsedUrl.pathname.replace(/^\//, "");
    if (
      !["localhost", "127.0.0.1", "::1"].includes(parsedUrl.hostname) ||
      !databaseName.endsWith("_test")
    ) {
      throw new Error("VAT claim concurrency tests require a loopback *_test database URL.");
    }

    adminPool = new Pool({ connectionString: testDatabaseUrl, max: 2, connectionTimeoutMillis: 5000 });
    schemaName = "bg_vat_claim_" + randomUUID().replace(/-/g, "");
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
    if (adminPool && schemaName) {
      await adminPool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
    }
    if (adminPool) await adminPool.end();
  }, 15_000);

  it("allows only one of two concurrent claims and preserves matching VAT/key values", async () => {
    const owner = await adapter!.createUser({
      email: `vat-claim-owner-${randomUUID()}@example.test`,
      fullName: "VAT Claim Owner",
      companyName: "VAT Claim Concurrency Test",
      password: "Test-only-password-123!",
      role: "owner",
    });
    const companyId = owner.company.id;
    const claims = [
      { vatNumber: "IT12345678901", grantKey: createCompanyVatTrialGrantKey("IT12345678901") },
      { vatNumber: "10987654321", grantKey: createCompanyVatTrialGrantKey("10987654321") },
    ];

    const outcomes = await Promise.all(
      claims.map(({ vatNumber, grantKey }) =>
        adapter!.updateCompany(companyId, { vatNumber, trialGrantKey: grantKey }),
      ),
    );

    expect(outcomes.filter((outcome) => outcome !== null)).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome === null)).toHaveLength(1);

    const persisted = await adapter!.findCompanyById(companyId);
    const winner = claims.find((claim) => claim.grantKey === persisted?.trialGrantKey);
    expect(winner).toBeDefined();
    expect(persisted?.vatNumber).toBe(winner?.vatNumber);
    expect(persisted?.trialGrantKey).toBe(winner?.grantKey);
  }, 30_000);
});
