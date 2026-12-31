import { randomUUID } from "crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresAdapter } from "./db-postgres";
import { runMigrations } from "./migrator";
import { getDisposablePostgresTestUrl } from "./test-utils/disposable-postgres-url";

const databaseUrl = getDisposablePostgresTestUrl(process.env.MIGRATOR_TEST_DATABASE_URL);
const describePostgres = databaseUrl ? describe : describe.skip;

describePostgres("PostgreSQL password-reset token concurrency", () => {
  let adminPool: Pool | undefined;
  let testPool: Pool | undefined;
  let adapter: PostgresAdapter | undefined;
  let schemaName = "";

  beforeAll(async () => {
    adminPool = new Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 5000 });
    schemaName = "bg_password_reset_race_" + randomUUID().replace(/-/g, "");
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

  it("allows only one concurrent password reset to consume the same token", async () => {
    const created = await adapter!.createUser({
      email: "reset-race-" + randomUUID() + "@example.test",
      fullName: "Password Reset Race",
      password: "Initial-password-123!",
      companyName: "Password Reset Race Test",
    });
    const tokenHash = "reset-" + randomUUID();
    await adapter!.createAuthToken({
      userId: created.user.id,
      tokenHash,
      type: "password_reset",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });

    const results = await Promise.all([
      adapter!.resetPasswordWithToken(tokenHash, "new-password-hash-a", "new-salt-a"),
      adapter!.resetPasswordWithToken(tokenHash, "new-password-hash-b", "new-salt-b"),
    ]);

    expect(results.filter((result) => result.success)).toHaveLength(1);
    expect(results.filter((result) => !result.success && result.error === "already_used")).toHaveLength(1);

    const stored = await testPool!.query(
      'SELECT "authVersion", "passwordHash" FROM users WHERE id = $1',
      [created.user.id],
    );
    expect(Number(stored.rows[0].authVersion)).toBe(1);
    expect(["new-password-hash-a", "new-password-hash-b"]).toContain(stored.rows[0].passwordHash);
  });
});
