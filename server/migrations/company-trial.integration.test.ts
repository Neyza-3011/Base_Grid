import { randomUUID } from "crypto";
import path from "path";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { loadMigrationsFromDir, runMigrations } from "../migrator";

// Runs only against the disposable loopback *_test PostgreSQL database configured in CI.
const postgresDescribe = process.env.MIGRATOR_TEST_DATABASE_URL ? describe : describe.skip;

postgresDescribe("PostgreSQL company trial migration", () => {
  const databaseUrl = process.env.MIGRATOR_TEST_DATABASE_URL!;
  const adminPool = new Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 5000 });
  let schemaName = "";
  let testPool: Pool | undefined;

  afterAll(async () => {
    if (testPool) await testPool.end();
    if (schemaName) await adminPool.query('DROP SCHEMA IF EXISTS "' + schemaName + '" CASCADE');
    await adminPool.end();
  });

  it("preserves legacy companies and enforces a one-time grant and valid trial window", async () => {
    const parsedUrl = new URL(databaseUrl);
    if (
      !["localhost", "127.0.0.1", "::1"].includes(parsedUrl.hostname) ||
      !parsedUrl.pathname.replace(/^\//, "").endsWith("_test")
    ) {
      throw new Error("Company trial migration tests require a loopback *_test database URL.");
    }

    schemaName = "bg_company_trial_" + randomUUID().replace(/-/g, "");
    await adminPool.query('CREATE SCHEMA "' + schemaName + '"');
    testPool = new Pool({
      connectionString: databaseUrl,
      options: "-c search_path=" + schemaName,
      max: 2,
      connectionTimeoutMillis: 5000,
    });

    const migrations = loadMigrationsFromDir(path.resolve(__dirname));
    const target = migrations.find((migration) => migration.version === "019");
    if (!target) throw new Error("Migration 019 company trial persistence was not found.");

    await runMigrations(testPool, { migrations: migrations.filter((migration) => migration.version !== "019") });
    await testPool.query('INSERT INTO companies (id, name) VALUES ($1, $2)', ["company-trial-legacy", "Legacy tenant"]);
    await runMigrations(testPool, { migrations });

    const legacy = await testPool.query(
      'SELECT "trialStartedAt", "trialEndsAt", "trialGrantKey" FROM companies WHERE id = $1',
      ["company-trial-legacy"],
    );
    expect(legacy.rows).toHaveLength(1);
    expect(legacy.rows[0]).toEqual({ trialStartedAt: null, trialEndsAt: null, trialGrantKey: null });

    const grantKey = "a".repeat(64);
    await testPool.query(
      'INSERT INTO companies (id, name, "trialStartedAt", "trialEndsAt", "trialGrantKey") VALUES ($1, $2, $3, $4, $5)',
      ["company-trial-first", "Trial tenant", "2026-12-25T10:00:00.000Z", "2027-01-08T10:00:00.000Z", grantKey],
    );

    await expect(
      testPool.query(
        'INSERT INTO companies (id, name, "trialStartedAt", "trialEndsAt", "trialGrantKey") VALUES ($1, $2, $3, $4, $5)',
        ["company-trial-duplicate", "Duplicate trial", "2026-12-25T10:00:00.000Z", "2027-01-08T10:00:00.000Z", grantKey],
      ),
    ).rejects.toMatchObject({ code: "23505" });

    await expect(
      testPool.query(
        'UPDATE companies SET "trialEndsAt" = $1 WHERE id = $2',
        ["2026-12-24T10:00:00.000Z", "company-trial-first"],
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });
});
