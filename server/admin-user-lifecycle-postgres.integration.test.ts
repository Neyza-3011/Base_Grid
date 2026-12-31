import { randomUUID } from "crypto";
import path from "path";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresAdapter } from "./db-postgres";
import { loadMigrationsFromDir, runMigrations } from "./migrator";

const testDatabaseUrl = process.env.MIGRATOR_TEST_DATABASE_URL;
const postgresDescribe = testDatabaseUrl ? describe : describe.skip;

postgresDescribe("PostgreSQL platform-admin user lifecycle", () => {
  let adminPool: Pool | undefined;
  let testPool: Pool | undefined;
  let adapter: PostgresAdapter | undefined;
  let schemaName = "";

  const runId = randomUUID().replace(/-/g, "");
  const companyId = `userlife-company-${runId}`;
  const adminId = `userlife-admin-${runId}`;
  const targetId = `userlife-target-${runId}`;
  const targetEmail = `userlife-target-${runId}@example.test`;

  beforeAll(async () => {
    if (!testDatabaseUrl) return;
    const parsedUrl = new URL(testDatabaseUrl);
    const databaseName = parsedUrl.pathname.replace(/^\//, "");
    if (!["localhost", "127.0.0.1", "::1"].includes(parsedUrl.hostname) || !databaseName.endsWith("_test")) {
      throw new Error("User lifecycle integration tests require a loopback *_test database URL.");
    }

    adminPool = new Pool({ connectionString: testDatabaseUrl, max: 2 });
    schemaName = `bg_user_lifecycle_${runId}`;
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

    await testPool.query("INSERT INTO companies (id, name) VALUES ($1, $2)", [
      companyId,
      "User lifecycle integration test",
    ]);
    await testPool.query(
      `INSERT INTO users
        (id, email, "fullName", role, "companyId", "companyName", "passwordHash", salt,
         "isActive", provider, "emailConfirmed", "phoneNumber", "createdAt", "updatedAt")
       VALUES
        ($1, $2, 'Lifecycle Admin', 'admin', $3, $4, 'test-hash', 'test-salt', true, 'local', true, '', NOW(), NOW()),
        ($5, $6, 'Lifecycle Target', 'technician', $3, $4, 'test-hash', 'test-salt', true, 'local', true, '', NOW(), NOW())`,
      [adminId, `userlife-admin-${runId}@example.test`, companyId, "User lifecycle integration test", targetId, targetEmail],
    );
  }, 30_000);

  afterAll(async () => {
    await testPool?.end();
    if (adminPool && schemaName) await adminPool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
    await adminPool?.end();
  });

  it("persists ban state, retains audit events, physically deletes the user, and frees the email", async () => {
    if (!adapter) throw new Error("PostgreSQL adapter was not initialized.");

    const banned = await adapter.setUserBannedWithAudit(targetId, companyId, true, "Integration test ban", {
      actorUserId: adminId,
      action: "user.banned",
      targetType: "user",
      targetId,
    });
    expect(banned).toMatchObject({ id: targetId, isBanned: true, banReason: "Integration test ban" });

    const unbanned = await adapter.setUserBannedWithAudit(targetId, companyId, false, null, {
      actorUserId: adminId,
      action: "user.unbanned",
      targetType: "user",
      targetId,
    });
    expect(unbanned).toMatchObject({ id: targetId, isBanned: false, banReason: null });

    await adapter.createAdminAuditEvent({
      actorUserId: targetId,
      action: "test.user.actor",
      targetType: "user",
      targetId,
    });
    const deletion = await adapter.deleteUserAccountWithAudit(targetId, companyId, {
      actorUserId: adminId,
      action: "user.account.permanently_deleted",
      targetType: "user",
      targetId,
    });
    expect(deletion).toBe("deleted");
    expect(await adapter.findUserById(targetId)).toBeNull();
    expect(await adapter.findUserByEmail(targetEmail)).toBeNull();

    const events = await adapter.getAdminAuditEvents(50);
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: "user.account.permanently_deleted", targetId }),
      expect.objectContaining({ action: "test.user.actor", targetId, actorUserId: null }),
    ]));

    const recreated = await adapter.createTeamMember({
      companyId,
      companyName: "User lifecycle integration test",
      email: targetEmail,
      fullName: "Recreated Target",
      role: "technician",
      phoneNumber: "",
      passwordHash: "new-test-hash",
      salt: "new-test-salt",
      provider: "local",
      isActive: true,
      emailConfirmed: true,
    });
    expect(recreated.email).toBe(targetEmail);
    expect(recreated.id).not.toBe(targetId);
  }, 30_000);

  it("refuses to delete the last active administrator", async () => {
    if (!adapter || !testPool) throw new Error("PostgreSQL adapter was not initialized.");
    const loneCompanyId = `userlife-lone-company-${runId}`;
    const loneAdminId = `userlife-lone-admin-${runId}`;
    await testPool.query("INSERT INTO companies (id, name) VALUES ($1, $2)", [
      loneCompanyId,
      "Last admin integration test",
    ]);
    await testPool.query(
      `INSERT INTO users
        (id, email, "fullName", role, "companyId", "companyName", "passwordHash", salt,
         "isActive", provider, "emailConfirmed", "phoneNumber", "createdAt", "updatedAt")
       VALUES ($1, $2, 'Lone Admin', 'owner', $3, $4, 'test-hash', 'test-salt', true, 'local', true, '', NOW(), NOW())`,
      [loneAdminId, `userlife-lone-${runId}@example.test`, loneCompanyId, "Last admin integration test"],
    );

    const result = await adapter.deleteUserAccountWithAudit(loneAdminId, loneCompanyId, {
      actorUserId: adminId,
      action: "user.account.permanently_deleted",
      targetType: "user",
      targetId: loneAdminId,
    });
    expect(result).toBe("last_admin");
    expect(await adapter.findUserById(loneAdminId)).not.toBeNull();
  }, 30_000);
});
