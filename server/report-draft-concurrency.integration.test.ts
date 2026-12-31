import { randomUUID } from "crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresAdapter } from "./db-postgres";
import { runMigrations } from "./migrator";
import { getDisposablePostgresTestUrl } from "./test-utils/disposable-postgres-url";

const databaseUrl = getDisposablePostgresTestUrl(process.env.MIGRATOR_TEST_DATABASE_URL);
const describePostgres = databaseUrl ? describe : describe.skip;

describePostgres("PostgreSQL report draft submit/edit concurrency", () => {
  let adminPool: Pool | undefined;
  let testPool: Pool | undefined;
  let adapter: PostgresAdapter | undefined;
  let schemaName = "";

  beforeAll(async () => {
    adminPool = new Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 5000 });
    schemaName = "bg_report_draft_race_" + randomUUID().replace(/-/g, "");
    await adminPool.query('CREATE SCHEMA "' + schemaName + '"');
    testPool = new Pool({
      connectionString: databaseUrl,
      options: "-c search_path=" + schemaName,
      max: 4,
      connectionTimeoutMillis: 5000,
    });
    await runMigrations(testPool);
    adapter = new PostgresAdapter(testPool);
  });

  afterAll(async () => {
    if (testPool) await testPool.end();
    if (schemaName && adminPool) {
      await adminPool.query('DROP SCHEMA IF EXISTS "' + schemaName + '" CASCADE');
    }
    if (adminPool) await adminPool.end();
  });

  it("does not allow a concurrent edit to revert a report after submission", async () => {
    const created = await adapter!.createUser({
      email: "report-race-" + randomUUID() + "@example.test",
      fullName: "Report Draft Race",
      password: "Initial-password-123!",
      companyName: "Report Draft Race Test",
    });
    const report = await adapter!.createReport(created.company.id, {
      date: "2026-12-31",
      time: "09:00",
      workHours: 1,
      travelHours: 0,
      status: "draft",
      client: { name: "Test customer" },
      technician: { fullName: "Test technician" },
      materialsStatus: "none",
      materialsUsed: [],
      notes: "initial",
    });

    const results = await Promise.all([
      adapter!.updateDraftReport(created.company.id, report.id, {
        status: "submitted",
        notes: "submitted-final",
      }),
      adapter!.updateDraftReport(created.company.id, report.id, {
        notes: "late-edit",
      }),
    ]);

    expect(results.some((result) => result.status === "updated")).toBe(true);
    const stored = await testPool!.query(
      'SELECT status, notes FROM reports WHERE id = $1 AND "companyId" = $2',
      [report.id, created.company.id],
    );
    expect(stored.rows).toEqual([{ status: "submitted", notes: "submitted-final" }]);
  });
});
