import path from "path";
import { randomUUID } from "crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../migrator";
import { getDisposablePostgresTestUrl } from "../test-utils/disposable-postgres-url";

const databaseUrl = getDisposablePostgresTestUrl(process.env.MIGRATOR_TEST_DATABASE_URL);
const describePostgres = databaseUrl ? describe : describe.skip;

describePostgres("PostgreSQL public-role privilege hardening", () => {
  let adminPool: Pool | undefined;
  let testPool: Pool | undefined;
  let schemaName = "";
  const rolesCreated: string[] = [];

  beforeAll(async () => {
    adminPool = new Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 5000 });
    for (const role of ["anon", "authenticated"]) {
      const existing = await adminPool.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [role]);
      if (existing.rowCount === 0) {
        await adminPool.query('CREATE ROLE "' + role + '"');
        rolesCreated.push(role);
      }
    }

    schemaName = "bg_public_role_grants_" + randomUUID().replace(/-/g, "");
    await adminPool.query('CREATE SCHEMA "' + schemaName + '"');
    testPool = new Pool({
      connectionString: databaseUrl,
      options: "-c search_path=" + schemaName,
      max: 2,
      connectionTimeoutMillis: 5000,
    });
    await runMigrations(testPool, { migrationsDir: path.resolve(__dirname, "..", "migrations") });
  });

  afterAll(async () => {
    if (testPool) await testPool.end();
    if (schemaName && adminPool) {
      await adminPool.query('DROP SCHEMA IF EXISTS "' + schemaName + '" CASCADE');
    }
    if (adminPool) {
      for (const role of rolesCreated.reverse()) {
        await adminPool.query('DROP ROLE IF EXISTS "' + role + '"');
      }
      await adminPool.end();
    }
  });

  it("removes existing table privileges from anon and authenticated", async () => {
    const relation = schemaName + ".companies";
    const result = await testPool!.query(
      "SELECT " +
        "has_table_privilege('anon', $1, 'SELECT') AS anon_select, " +
        "has_table_privilege('anon', $1, 'TRUNCATE') AS anon_truncate, " +
        "has_table_privilege('authenticated', $1, 'SELECT') AS authenticated_select, " +
        "has_table_privilege('authenticated', $1, 'TRUNCATE') AS authenticated_truncate",
      [relation],
    );
    expect(result.rows[0]).toEqual({
      anon_select: false,
      anon_truncate: false,
      authenticated_select: false,
      authenticated_truncate: false,
    });
  });

  it("applies the privilege hardening migration after the tenant-index migration", async () => {
    const result = await testPool!.query(
      "SELECT version FROM schema_migrations WHERE version IN ('021', '022') ORDER BY version",
    );
    expect(result.rows.map((row) => row.version)).toEqual(["021", "022"]);
  });

  it("keeps broad table and sequence privileges revoked for new objects", async () => {
    await testPool!.query("CREATE TABLE privilege_probe (id INTEGER)");
    await testPool!.query("CREATE SEQUENCE privilege_probe_seq");
    const result = await testPool!.query(
      "SELECT " +
        "has_table_privilege('anon', $1, 'TRUNCATE') AS anon_table_truncate, " +
        "has_table_privilege('authenticated', $1, 'INSERT') AS authenticated_table_insert, " +
        "has_sequence_privilege('anon', $2, 'USAGE') AS anon_sequence_usage, " +
        "has_sequence_privilege('authenticated', $2, 'USAGE') AS authenticated_sequence_usage",
      [schemaName + ".privilege_probe", schemaName + ".privilege_probe_seq"],
    );
    expect(result.rows[0]).toEqual({
      anon_table_truncate: false,
      authenticated_table_insert: false,
      anon_sequence_usage: false,
      authenticated_sequence_usage: false,
    });
  });
});
