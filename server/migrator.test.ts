import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "fs";
import path from "path";
import {
  runMigrations,
  loadMigrationsFromDir,
  calculateChecksum,
  MigrationFile,
  getDefaultMigrationsDir,
} from "./migrator";
import { PostgresAdapter } from "./db-postgres";

describe("PostgreSQL Versioned Migration Runner (server/migrator.ts)", () => {
  let mockClient: any;
  let mockPool: any;
  let executedQueries: { sql: string; params?: any[] }[];
  let appliedRowsInDb: any[];
  let queryErrorTrigger: ((sql: string) => Error | null) | null = null;
  let lockResponses: boolean[] = [];
  let forceLockUnavailable = false;

  beforeEach(() => {
    executedQueries = [];
    appliedRowsInDb = [];
    queryErrorTrigger = null;
    lockResponses = [];
    forceLockUnavailable = false;

    mockClient = {
      query: vi.fn().mockImplementation(async (sql: string, params?: any[]) => {
        executedQueries.push({ sql, params });

        if (queryErrorTrigger) {
          const err = queryErrorTrigger(sql);
          if (err) throw err;
        }

        if (sql.includes("pg_try_advisory_lock")) {
          const next = lockResponses.length > 0 ? lockResponses.shift()! : true;
          return { rows: [{ acquired: !forceLockUnavailable && next }] };
        }
        if (sql.includes("pg_advisory_unlock")) {
          return { rows: [{ released: true }] };
        }
        if (sql.includes("FROM schema_migrations") && sql.includes("SELECT")) {
          return { rows: [...appliedRowsInDb] };
        }
        return { rows: [], rowCount: 1 };
      }),
      release: vi.fn(),
    };

    mockPool = {
      query: (...args: any[]) => mockClient.query(...args),
      connect: vi.fn().mockResolvedValue(mockClient),
    };
  });

  it("rejects duplicate migration versions before acquiring a database connection", async () => {
    const migrations: MigrationFile[] = [
      { version: "001", name: "001_first.sql", sql: "SELECT 1;", checksum: "hash1" },
      { version: "001", name: "001_duplicate.sql", sql: "SELECT 2;", checksum: "hash2" },
    ];

    await expect(runMigrations(mockPool, { migrations })).rejects.toThrow(/duplicate migration version/i);
    expect(mockPool.connect).not.toHaveBeenCalled();
    expect(executedQueries).toHaveLength(0);
  });

  it("rejects numeric migration versions that differ only by leading zeroes", async () => {
    const migrations: MigrationFile[] = [
      { version: "001", name: "001_first.sql", sql: "SELECT 1;", checksum: "hash1" },
      { version: "1", name: "1_duplicate.sql", sql: "SELECT 2;", checksum: "hash2" },
    ];

    await expect(runMigrations(mockPool, { migrations })).rejects.toThrow(/duplicate migration version/i);
    expect(mockPool.connect).not.toHaveBeenCalled();
    expect(executedQueries).toHaveLength(0);
  });

  it("rejects a migration file that collides with an already-applied numeric version", async () => {
    appliedRowsInDb = [
      { version: "1", name: "1_initial.sql", applied_at: "2026-01-01", checksum: "hash1" },
    ];
    const migrations: MigrationFile[] = [
      { version: "001", name: "001_initial.sql", sql: "SELECT 1;", checksum: "hash1" },
    ];

    await expect(runMigrations(mockPool, { migrations })).rejects.toThrow(
      /collides with already-applied database migration version/i,
    );
    expect(executedQueries.some(({ sql }) => sql === "BEGIN")).toBe(false);
    expect(executedQueries.some(({ sql }) => sql.includes("SELECT 1;"))).toBe(false);
    expect(mockClient.release).toHaveBeenCalled();
  });

  it("rejects ambiguous numeric versions already present in migration history", async () => {
    appliedRowsInDb = [
      { version: "001", name: "001_initial.sql", applied_at: "2026-01-01", checksum: "hash1" },
      { version: "1", name: "1_duplicate.sql", applied_at: "2026-01-02", checksum: "hash2" },
    ];
    const migrations: MigrationFile[] = [
      { version: "001", name: "001_initial.sql", sql: "SELECT 1;", checksum: "hash1" },
    ];

    await expect(runMigrations(mockPool, { migrations })).rejects.toThrow(
      /applied migration history contains duplicate numeric versions/i,
    );
    expect(executedQueries.some(({ sql }) => sql === "BEGIN")).toBe(false);
    expect(executedQueries.some(({ sql }) => sql.includes("SELECT 1;"))).toBe(false);
  });

  it("fails closed when applied migration history references a missing source file", async () => {
    appliedRowsInDb = [
      { version: "001", name: "001_removed.sql", applied_at: "2026-01-01", checksum: "hash1" },
    ];
    const migrations: MigrationFile[] = [
      { version: "002", name: "002_next.sql", sql: "CREATE TABLE t2 (id int);", checksum: "hash2" },
    ];

    await expect(runMigrations(mockPool, { migrations })).rejects.toThrow(
      /Applied migration version "001" \("001_removed\.sql"\) is missing from the available migration files/i,
    );

    expect(executedQueries.some(({ sql }) => sql === "BEGIN")).toBe(false);
    expect(executedQueries.some(({ sql }) => sql.includes("CREATE TABLE t2"))).toBe(false);
    expect(executedQueries.some(({ sql }) => sql.includes("INSERT INTO schema_migrations"))).toBe(false);
    expect(executedQueries.some(({ sql }) => sql.includes("pg_advisory_unlock"))).toBe(true);
  });

  describe("Directory & Migration File Loader", () => {

    it("throws explicitly when the required migrations directory is missing", () => {
      const missingDir = path.join(process.cwd(), "missing-migrations-dir-for-regression-test");
      expect(() => loadMigrationsFromDir(missingDir)).toThrow(/Required migrations directory.*missing or unreadable/i);
    });

    it("rejects a path that exists but is not a directory", () => {
      const sqlFile = path.join(getDefaultMigrationsDir(), "001_initial_schema.sql");
      expect(() => loadMigrationsFromDir(sqlFile)).toThrow(/Required migrations directory.*not a directory/i);
    });

    it("throws explicitly when a directory cannot be read", () => {
      const tempDir = fs.mkdtempSync(path.join(process.cwd(), ".tmp-unreadable-migrations-"));
      const accessSpy = vi.spyOn(fs, "accessSync").mockImplementationOnce(() => {
        throw new Error("permission denied");
      });
      try {
        expect(() => loadMigrationsFromDir(tempDir)).toThrow(/missing or unreadable.*permission denied/i);
      } finally {
        accessSpy.mockRestore();
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    });

    it("rejects an empty migration directory instead of reporting a successful no-op", () => {
      const tempDir = fs.mkdtempSync(path.join(process.cwd(), ".tmp-empty-migrations-"));
      try {
        expect(() => loadMigrationsFromDir(tempDir)).toThrow(/No SQL migration files found/i);
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    });

    it("loads and deterministically orders migrations from disk", () => {
      const dir = getDefaultMigrationsDir();
      expect(fs.existsSync(dir)).toBe(true);

      const migrations = loadMigrationsFromDir(dir);
      expect(migrations.length).toBeGreaterThan(0);
      expect(migrations[0].version).toBe("001");
      expect(migrations[0].name).toBe("001_initial_schema.sql");
      expect(migrations[0].checksum).toBe(calculateChecksum(migrations[0].sql));
    });

    it("uses valid PostgreSQL dollar-quote delimiters in tenant lifecycle migration 018", () => {
      const filePath = path.join(getDefaultMigrationsDir(), "018_company_deletion_lifecycle.sql");
      const sql = fs.readFileSync(filePath, "utf-8");
      const delimiter = String.fromCharCode(36).repeat(2);

      expect(sql).toContain("DO " + delimiter);
      expect(sql).toContain("END " + delimiter + ";");
      expect(sql).not.toMatch(/DO \$(?:\r?\n|\s*BEGIN)/);
      expect(sql).not.toMatch(/END \$(?:\r?\n|\s*CREATE)/);
    });

    it("verifies 001_initial_schema.sql matches canonical production schema", () => {
      const dir = getDefaultMigrationsDir();
      const filePath = path.join(dir, "001_initial_schema.sql");
      const sql = fs.readFileSync(filePath, "utf-8");

      // Verify core domain tables exist
      expect(sql).toContain("CREATE TABLE IF NOT EXISTS companies");
      expect(sql).toContain("CREATE TABLE IF NOT EXISTS users");
      expect(sql).toContain("CREATE TABLE IF NOT EXISTS reports");
      expect(sql).toContain("CREATE TABLE IF NOT EXISTS auth_tokens");

      // Verify foreign keys & constraints
      expect(sql).toContain("fk_users_company");
      expect(sql).toContain("fk_reports_company");
      expect(sql).toContain("fk_auth_tokens_user");
      expect(sql).toContain("uq_users_email");
      expect(sql).toContain("uq_auth_tokens_token_hash");

      // Verify indexes
      expect(sql).toContain("idx_users_company_id");
      expect(sql).toContain("idx_reports_company_id");
      expect(sql).toContain("idx_auth_tokens_user_type");
    });

    it("verifies 003_customers_and_locations.sql defines UNIQUE (id, companyId) before composite FK", () => {
      const dir = getDefaultMigrationsDir();
      const filePath = path.join(dir, "003_customers_and_locations.sql");
      const sql = fs.readFileSync(filePath, "utf-8");

      // Verify customers and locations tables exist
      expect(sql).toContain("CREATE TABLE IF NOT EXISTS customers");
      expect(sql).toContain("CREATE TABLE IF NOT EXISTS locations");

      // Verify constraint names
      expect(sql).toContain("uq_customers_id_company");
      expect(sql).toContain("fk_locations_tenant_consistency");

      // Verify order: UNIQUE on customers(id, companyId) MUST precede the composite FK on locations
      const customersIdx = sql.indexOf("CREATE TABLE IF NOT EXISTS customers");
      const uqIdx = sql.indexOf("uq_customers_id_company");
      const locationsIdx = sql.indexOf("CREATE TABLE IF NOT EXISTS locations");
      const compositeFkIdx = sql.indexOf("fk_locations_tenant_consistency");

      expect(customersIdx).toBeGreaterThan(-1);
      expect(uqIdx).toBeGreaterThan(customersIdx);
      expect(locationsIdx).toBeGreaterThan(uqIdx);
      expect(compositeFkIdx).toBeGreaterThan(locationsIdx);

      // Verify foreign keys to customers and locations in reports
      expect(sql).toContain('ALTER TABLE reports ADD COLUMN IF NOT EXISTS "customerId" VARCHAR(255) REFERENCES customers(id) ON DELETE SET NULL');
      expect(sql).toContain('ALTER TABLE reports ADD COLUMN IF NOT EXISTS "locationId" VARCHAR(255) REFERENCES locations(id) ON DELETE SET NULL');

      // Verify indexes
      expect(sql).toContain("idx_customers_company_id");
      expect(sql).toContain("idx_locations_company_id");
      expect(sql).toContain("idx_locations_customer_id");
      expect(sql).toContain("idx_reports_customer_id");
      expect(sql).toContain("idx_reports_location_id");
    });
  });


    it("acquires the session advisory lock before checking migrations and releases it afterward", async () => {
      appliedRowsInDb = [
        { version: "001", name: "001_first.sql", applied_at: "2026-01-01", checksum: "hash1" },
      ];
      const migrations: MigrationFile[] = [
        { version: "001", name: "001_first.sql", sql: "SELECT 1;", checksum: "hash1" },
      ];

      await runMigrations(mockPool, { migrations });

      const sqls = executedQueries.map((query) => query.sql);
      expect(sqls[0]).toContain("pg_try_advisory_lock");
      expect(sqls.indexOf("SELECT pg_advisory_unlock($1, $2) AS released")).toBeGreaterThan(
        sqls.findIndex((sql) => sql.includes("FROM schema_migrations") && sql.includes("SELECT")),
      );
      expect(mockClient.release).toHaveBeenCalledWith(undefined);
    });

    it("waits for the advisory lock and continues when it becomes available", async () => {
      lockResponses = [false, false, true];
      const migrations: MigrationFile[] = [
        { version: "001", name: "001_first.sql", sql: "SELECT 1;", checksum: "hash1" },
      ];

      const result = await runMigrations(mockPool, {
        migrations,
        lockTimeoutMs: 100,
        lockPollIntervalMs: 1,
      });

      expect(result.applied).toEqual(["001_first.sql"]);
      expect(executedQueries.filter((query) => query.sql.includes("pg_try_advisory_lock"))).toHaveLength(3);
      expect(executedQueries.some((query) => query.sql.includes("pg_advisory_unlock"))).toBe(true);
    });

    it("fails closed on lock timeout and destroys the uncertain pool connection", async () => {
      forceLockUnavailable = true;
      const migrations: MigrationFile[] = [
        { version: "001", name: "001_first.sql", sql: "SELECT 1;", checksum: "hash1" },
      ];

      await expect(
        runMigrations(mockPool, { migrations, lockTimeoutMs: 3, lockPollIntervalMs: 1 }),
      ).rejects.toThrow(/Timed out.*migration advisory lock/i);

      expect(executedQueries.some((query) => query.sql.includes("CREATE TABLE IF NOT EXISTS schema_migrations"))).toBe(false);
      expect(executedQueries.some((query) => query.sql === "SELECT 1;")).toBe(false);
      expect(executedQueries.some((query) => query.sql.includes("pg_advisory_unlock"))).toBe(false);
      expect(mockClient.release).toHaveBeenCalledWith(expect.any(Error));
    });

  describe("Migration Execution & Ordering", () => {
    it("creates schema_migrations tracking table and applies migrations in numerical order", async () => {
      const mockMigrations: MigrationFile[] = [
        { version: "001", name: "001_first.sql", sql: "CREATE TABLE t1 (id int);", checksum: "hash1" },
        { version: "002", name: "002_second.sql", sql: "CREATE TABLE t2 (id int);", checksum: "hash2" },
      ];

      const result = await runMigrations(mockPool, { migrations: mockMigrations });

      expect(result.applied).toEqual(["001_first.sql", "002_second.sql"]);
      expect(result.alreadyApplied).toEqual([]);
      expect(result.total).toBe(2);

      // Verify tracking table creation
      const ddlQuery = executedQueries.find((q) => q.sql.includes("CREATE TABLE IF NOT EXISTS schema_migrations"));
      expect(ddlQuery).toBeDefined();

      // Verify transaction sequence for 001
      const q1Index = executedQueries.findIndex((q) => q.sql === "CREATE TABLE t1 (id int);");
      expect(q1Index).toBeGreaterThan(0);
      expect(executedQueries[q1Index - 1].sql).toBe("BEGIN");
      expect(executedQueries[q1Index + 1].sql).toContain("INSERT INTO schema_migrations");
      expect(executedQueries[q1Index + 1].params).toEqual(["001", "001_first.sql", "hash1"]);
      expect(executedQueries[q1Index + 2].sql).toBe("COMMIT");

      // Verify transaction sequence for 002 follows 001
      const q2Index = executedQueries.findIndex((q) => q.sql === "CREATE TABLE t2 (id int);");
      expect(q2Index).toBeGreaterThan(q1Index);
      expect(executedQueries[q2Index - 1].sql).toBe("BEGIN");
      expect(executedQueries[q2Index + 1].sql).toContain("INSERT INTO schema_migrations");
      expect(executedQueries[q2Index + 1].params).toEqual(["002", "002_second.sql", "hash2"]);
      expect(executedQueries[q2Index + 2].sql).toBe("COMMIT");
    });

    it("is strictly idempotent: does not re-apply previously applied migrations", async () => {
      // Pre-seed applied migration in schema_migrations
      appliedRowsInDb = [
        { version: "001", name: "001_first.sql", applied_at: "2026-01-01", checksum: "hash1" },
      ];

      const mockMigrations: MigrationFile[] = [
        { version: "001", name: "001_first.sql", sql: "CREATE TABLE t1 (id int);", checksum: "hash1" },
      ];

      const result = await runMigrations(mockPool, { migrations: mockMigrations });

      expect(result.applied).toEqual([]);
      expect(result.alreadyApplied).toEqual(["001_first.sql"]);
      expect(result.total).toBe(1);

      // Verify no BEGIN or COMMIT or migration SQL was executed
      const beginCall = executedQueries.find((q) => q.sql === "BEGIN");
      expect(beginCall).toBeUndefined();
    });

    it("applies only new pending migrations when earlier migrations exist", async () => {
      appliedRowsInDb = [
        { version: "001", name: "001_first.sql", applied_at: "2026-01-01", checksum: "hash1" },
      ];

      const mockMigrations: MigrationFile[] = [
        { version: "001", name: "001_first.sql", sql: "CREATE TABLE t1 (id int);", checksum: "hash1" },
        { version: "002", name: "002_second.sql", sql: "CREATE TABLE t2 (id int);", checksum: "hash2" },
      ];

      const result = await runMigrations(mockPool, { migrations: mockMigrations });

      expect(result.applied).toEqual(["002_second.sql"]);
      expect(result.alreadyApplied).toEqual(["001_first.sql"]);
      expect(result.total).toBe(2);

      // Verify only t2 was executed
      const t1Query = executedQueries.find((q) => q.sql.includes("CREATE TABLE t1"));
      const t2Query = executedQueries.find((q) => q.sql.includes("CREATE TABLE t2"));
      expect(t1Query).toBeUndefined();
      expect(t2Query).toBeDefined();
    });
  });

  describe("Checksum Integrity & Immutability Verification", () => {
    it("verifies and accepts already-applied migration when checksum matches identically", async () => {
      appliedRowsInDb = [
        { version: "001", name: "001_first.sql", applied_at: "2026-01-01", checksum: "valid_hash_001" },
      ];

      const mockMigrations: MigrationFile[] = [
        { version: "001", name: "001_first.sql", sql: "CREATE TABLE t1 (id int);", checksum: "valid_hash_001" },
      ];

      const result = await runMigrations(mockPool, { migrations: mockMigrations });

      expect(result.alreadyApplied).toEqual(["001_first.sql"]);
      expect(result.applied).toEqual([]);

      // No migration SQL or modification query was executed
      const updateCall = executedQueries.find((q) => q.sql.includes("UPDATE schema_migrations"));
      expect(updateCall).toBeUndefined();
    });

    it("fails execution with explicit error when applied migration checksum differs from current SQL file", async () => {
      appliedRowsInDb = [
        { version: "001", name: "001_first.sql", applied_at: "2026-01-01", checksum: "original_recorded_hash" },
      ];

      const mockMigrations: MigrationFile[] = [
        { version: "001", name: "001_first.sql", sql: "MODIFIED SQL AFTER APPLICATION;", checksum: "tampered_modified_hash" },
        { version: "002", name: "002_second.sql", sql: "CREATE TABLE t2 (id int);", checksum: "hash2" },
      ];

      await expect(
        runMigrations(mockPool, { migrations: mockMigrations })
      ).rejects.toThrow(
        /Migration checksum mismatch for version 001 \(001_first.sql\): recorded checksum "original_recorded_hash", current file checksum "tampered_modified_hash"/i
      );

      // Ensure no transaction was started
      const beginCall = executedQueries.find((q) => q.sql === "BEGIN");
      expect(beginCall).toBeUndefined();

      // Ensure migration SQL was not executed
      const sqlCall = executedQueries.find((q) => q.sql.includes("MODIFIED SQL"));
      expect(sqlCall).toBeUndefined();

      // Ensure schema_migrations was NOT modified
      const insertCall = executedQueries.find((q) => q.sql.includes("INSERT INTO schema_migrations"));
      const updateCall = executedQueries.find((q) => q.sql.includes("UPDATE schema_migrations"));
      expect(insertCall).toBeUndefined();
      expect(updateCall).toBeUndefined();
    });
  });

  it("fails closed when an already-applied migration has a missing checksum", async () => {
    appliedRowsInDb = [
      { version: "001", name: "001_first.sql", applied_at: "2026-01-01", checksum: "" },
    ];

    const mockMigrations: MigrationFile[] = [
      { version: "001", name: "001_first.sql", sql: "MODIFIED SQL WITH UNVERIFIED HISTORY;", checksum: "valid_hash_001" },
    ];

    await expect(
      runMigrations(mockPool, { migrations: mockMigrations })
    ).rejects.toThrow(
      /Migration checksum mismatch for version 001 \(001_first.sql\): recorded checksum "", current file checksum "valid_hash_001"/i
    );

    expect(executedQueries.some((query) => query.sql === "BEGIN")).toBe(false);
    expect(executedQueries.some((query) => query.sql.includes("MODIFIED SQL WITH UNVERIFIED HISTORY"))).toBe(false);
  });

  describe("Failure Handling & Rollback Safety", () => {
    it("rolls back transaction and does NOT record migration on failure", async () => {
      queryErrorTrigger = (sql: string) => {
        if (sql.includes("SYNTAX ERROR")) {
          return new Error("syntax error at or near 'SYNTAX'");
        }
        return null;
      };

      const mockMigrations: MigrationFile[] = [
        { version: "001", name: "001_fail.sql", sql: "SYNTAX ERROR IN SQL;", checksum: "badhash" },
        { version: "002", name: "002_never_reached.sql", sql: "CREATE TABLE t2 (id int);", checksum: "hash2" },
      ];

      await expect(
        runMigrations(mockPool, { migrations: mockMigrations })
      ).rejects.toThrow(/Migration 001_fail.sql \(version 001\) failed: syntax error/i);

      // Verify ROLLBACK was executed
      const rollbackCall = executedQueries.find((q) => q.sql === "ROLLBACK");
      expect(rollbackCall).toBeDefined();

      // Verify INSERT into schema_migrations was NOT called for failed migration
      const insertCall = executedQueries.find((q) => q.sql.includes("INSERT INTO schema_migrations"));
      expect(insertCall).toBeUndefined();

      // Verify migration 002 was never started
      const t2Query = executedQueries.find((q) => q.sql.includes("CREATE TABLE t2"));
      expect(t2Query).toBeUndefined();
    });

    it("releases client on pool connection even when migration throws", async () => {
      queryErrorTrigger = (sql: string) => {
        if (sql.includes("FAILING SQL")) {
          return new Error("Table constraint violation");
        }
        return null;
      };

      const mockMigrations: MigrationFile[] = [
        { version: "001", name: "001_fail.sql", sql: "FAILING SQL;", checksum: "hash" },
      ];

      await expect(
        runMigrations(mockPool, { migrations: mockMigrations })
      ).rejects.toThrow(/Table constraint violation/);

      expect(mockClient.release).toHaveBeenCalled();
    });
  });


    it("can recover and apply the same migration after a failed attempt rolls back", async () => {
      queryErrorTrigger = (sql: string) => sql.includes("TEMPORARY FAILURE") ? new Error("temporary database error") : null;
      const migrations: MigrationFile[] = [
        { version: "001", name: "001_retry.sql", sql: "TEMPORARY FAILURE;", checksum: "retry-hash" },
      ];

      await expect(runMigrations(mockPool, { migrations })).rejects.toThrow(/temporary database error/i);
      expect(executedQueries.some((query) => query.sql === "ROLLBACK")).toBe(true);
      expect(executedQueries.some((query) => query.sql.includes("pg_advisory_unlock"))).toBe(true);

      queryErrorTrigger = null;
      executedQueries = [];
      const retry = await runMigrations(mockPool, { migrations });
      expect(retry.applied).toEqual(["001_retry.sql"]);
      expect(executedQueries.some((query) => query.sql === "COMMIT")).toBe(true);
    });

  it("releases the migration client when acquiring the advisory lock throws", async () => {
    const lockError = new Error("database connection lost while acquiring migration lock");
    mockClient.query.mockRejectedValueOnce(lockError);
    const migrations: MigrationFile[] = [
      { version: "001", name: "001_never-run.sql", sql: "CREATE TABLE must_not_run (id int);", checksum: "never-run-hash" },
    ];

    await expect(runMigrations(mockPool, { migrations })).rejects.toBe(lockError);
    expect(mockClient.release).toHaveBeenCalledOnce();
    expect(executedQueries.some((query) => query.sql.includes("CREATE TABLE must_not_run"))).toBe(false);
  });

  describe("Runtime DDL Separation (Single Schema Evolution Authority)", () => {
    it("guarantees PostgresAdapter.initDatabase() contains zero schema evolution DDL statements", async () => {
      const adapter = new PostgresAdapter(mockPool);
      await adapter.initDatabase();

      // Inspect every query executed during initDatabase
      const executedSqls = executedQueries.map((q) => q.sql);

      // Verify master data insert is present
      const hasMasterCompanyInsert = executedSqls.some((sql) => sql.includes("INSERT INTO companies"));
      expect(hasMasterCompanyInsert).toBe(true);

      // Verify NO DDL statements are executed
      for (const sql of executedSqls) {
        expect(sql).not.toContain("CREATE TABLE");
        expect(sql).not.toContain("ALTER TABLE");
        expect(sql).not.toContain("CREATE INDEX");
        expect(sql).not.toContain("DROP TABLE");
        expect(sql).not.toContain("DO $$");
      }
    });
  });
});

describe("Trial persistence migration contract", () => {
  it("keeps the unique trial grant key index and valid trial window constraint", async () => {
    const fs = await import("fs");
    const path = await import("path");
    const migration = fs.readFileSync(
      path.resolve(__dirname, "migrations", "019_company_trial_persistence.sql"),
      "utf8",
    );

    expect(migration).toContain(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_companies_trial_grant_key_unique',
    );
    expect(migration).toContain('ON companies ("trialGrantKey")');
    expect(migration).toContain('WHERE "trialGrantKey" IS NOT NULL');
    expect(migration).toContain("companies_trial_window_valid");
    expect(migration).toContain('"trialEndsAt" > "trialStartedAt"');
  });
});
