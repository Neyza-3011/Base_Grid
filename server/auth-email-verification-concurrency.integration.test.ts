import { randomUUID } from "crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresAdapter } from "./db-postgres";
import { runMigrations } from "./migrator";
import { getDisposablePostgresTestUrl } from "./test-utils/disposable-postgres-url";

const databaseUrl = getDisposablePostgresTestUrl(process.env.MIGRATOR_TEST_DATABASE_URL);
const describePostgres = databaseUrl ? describe : describe.skip;

describePostgres("PostgreSQL email-verification token concurrency", () => {
  let adminPool: Pool | undefined;
  let testPool: Pool | undefined;
  let adapter: PostgresAdapter | undefined;
  let schemaName = "";

  beforeAll(async () => {
    adminPool = new Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 5000 });
    schemaName = "bg_email_verify_race_" + randomUUID().replace(/-/g, "");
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

  it("confirms the account and consumes a verification token only once under concurrent requests", async () => {
    const created = await adapter!.createUser({
      email: "verify-race-" + randomUUID() + "@example.test",
      fullName: "Email Verification Race",
      password: "Initial-password-123!",
      companyName: "Email Verification Race Test",
    });
    await testPool!.query('UPDATE users SET "emailConfirmed" = false WHERE id = $1', [created.user.id]);

    const tokenHash = "verify-" + randomUUID();
    await adapter!.createAuthToken({
      userId: created.user.id,
      tokenHash,
      type: "email_verification",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });

    const results = await Promise.all([
      adapter!.verifyEmailWithToken(tokenHash),
      adapter!.verifyEmailWithToken(tokenHash),
    ]);

    expect(results.filter((result) => result.success)).toHaveLength(1);
    expect(results.filter((result) => !result.success && result.error === "already_used")).toHaveLength(1);

    const stored = await testPool!.query(
      'SELECT u."emailConfirmed", t.consumed FROM users u JOIN auth_tokens t ON t."userId" = u.id WHERE u.id = $1 AND t."tokenHash" = $2',
      [created.user.id, tokenHash],
    );
    expect(stored.rows[0]).toEqual({ emailConfirmed: true, consumed: true });
  });
  it("does not confirm an account when a verification token is unknown", async () => {
    const created = await adapter!.createUser({
      email: "verify-invalid-" + randomUUID() + "@example.test",
      fullName: "Invalid Verification Token",
      password: "Initial-password-123!",
      companyName: "Invalid Verification Token Test",
    });
    await testPool!.query('UPDATE users SET "emailConfirmed" = false WHERE id = $1', [created.user.id]);

    const result = await adapter!.verifyEmailWithToken("unknown-" + randomUUID());

    expect(result).toMatchObject({ success: false });
    const stored = await testPool!.query('SELECT "emailConfirmed" FROM users WHERE id = $1', [created.user.id]);
    expect(stored.rows[0]).toEqual({ emailConfirmed: false });
  });

});
