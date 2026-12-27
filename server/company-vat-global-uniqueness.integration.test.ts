import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { randomUUID } from "crypto";
import path from "path";
import { PostgresAdapter } from "./db-postgres";
import { loadMigrationsFromDir, runMigrations } from "./migrator";
import { createCompanyVatTrialGrantKey } from "./company-trial-identity";

const testDatabaseUrl = process.env.MIGRATOR_TEST_DATABASE_URL;
const describePostgres = testDatabaseUrl ? describe : describe.skip;

describePostgres("PostgreSQL global one-time VAT trial identity", () => {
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
      throw new Error("VAT identity uniqueness tests require a loopback *_test database URL.");
    }

    adminPool = new Pool({ connectionString: testDatabaseUrl, max: 2, connectionTimeoutMillis: 5000 });
    schemaName = "bg_vat_unique_" + randomUUID().replace(/-/g, "");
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

  it("allows the same VAT grant key to be claimed by only one company under concurrency", async () => {
    const ownerA = await adapter!.createUser({
      email: `vat-global-owner-a-${randomUUID()}@example.test`,
      fullName: "VAT Claim Owner A",
      companyName: "VAT Claim Company A",
      password: "Test-only-password-123!",
      role: "owner",
    });
    const ownerB = await adapter!.createUser({
      email: `vat-global-owner-b-${randomUUID()}@example.test`,
      fullName: "VAT Claim Owner B",
      companyName: "VAT Claim Company B",
      password: "Test-only-password-123!",
      role: "owner",
    });

    const vatNumber = "IT12345678901";
    const grantKey = createCompanyVatTrialGrantKey(vatNumber);
    const outcomes = await Promise.allSettled([
      adapter!.updateCompany(ownerA.company.id, { vatNumber, trialGrantKey: grantKey }),
      adapter!.updateCompany(ownerB.company.id, { vatNumber, trialGrantKey: grantKey }),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.status === "rejected")).toHaveLength(1);
    const rejected = outcomes.find((outcome) => outcome.status === "rejected") as PromiseRejectedResult;
    expect((rejected.reason as { code?: string })?.code).toBe("23505");

    const persistedA = await adapter!.findCompanyById(ownerA.company.id);
    const persistedB = await adapter!.findCompanyById(ownerB.company.id);
    const winners = [persistedA, persistedB].filter((company) => company?.trialGrantKey === grantKey);
    expect(winners).toHaveLength(1);
    expect(winners[0]?.vatNumber).toBe(vatNumber);
  }, 30_000);
});
