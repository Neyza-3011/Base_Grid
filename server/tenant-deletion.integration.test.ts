import { randomUUID } from "crypto";
import path from "path";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresAdapter } from "./db-postgres";
import { loadMigrationsFromDir, runMigrations } from "./migrator";

const testDatabaseUrl = process.env.MIGRATOR_TEST_DATABASE_URL;
const postgresDescribe = testDatabaseUrl ? describe : describe.skip;

postgresDescribe("CEO tenant deletion lifecycle PostgreSQL integration", () => {
  let adminPool: Pool | undefined;
  let testPool: Pool | undefined;
  let adapter: PostgresAdapter | undefined;
  let schemaName = "";
  const runId = randomUUID().replace(/-/g, "");
  const platformCompanyId = `tenant-delete-platform-${runId}`;
  const tenantCompanyId = `tenant-delete-company-${runId}`;
  const ceoUserId = `tenant-delete-ceo-${runId}`;
  const tenantUserId = `tenant-delete-user-${runId}`;
  const customerId = `tenant-delete-customer-${runId}`;
  const locationId = `tenant-delete-location-${runId}`;
  const assetId = `tenant-delete-asset-${runId}`;
  const interventionId = `tenant-delete-intervention-${runId}`;
  const reportId = `tenant-delete-report-${runId}`;
  const authTokenId = `tenant-delete-auth-token-${runId}`;
  const inviteTokenId = `tenant-delete-invite-token-${runId}`;

  beforeAll(async () => {
    if (!testDatabaseUrl) return;
    const parsedUrl = new URL(testDatabaseUrl);
    const databaseName = parsedUrl.pathname.replace(/^\//, "");
    if (!["localhost", "127.0.0.1", "::1"].includes(parsedUrl.hostname) || !databaseName.endsWith("_test")) {
      throw new Error("Tenant deletion integration tests require a loopback *_test database URL.");
    }

    adminPool = new Pool({ connectionString: testDatabaseUrl, max: 2 });
    schemaName = "bg_tenant_delete_" + runId;
    await adminPool.query(`CREATE SCHEMA "${schemaName}"`);
    testPool = new Pool({
      connectionString: testDatabaseUrl,
      options: `-c search_path=${schemaName}`,
      max: 4,
      connectionTimeoutMillis: 5000,
    });
    const migrations = loadMigrationsFromDir(path.resolve(__dirname, "migrations"));
    await runMigrations(testPool, { migrations });
    adapter = new PostgresAdapter(testPool);

    await testPool.query("INSERT INTO companies (id, name) VALUES ($1, $2), ($3, $4)", [
      platformCompanyId,
      "Test platform identity",
      tenantCompanyId,
      "Tenant scheduled for erasure",
    ]);
    await testPool.query(
      `INSERT INTO users
        (id, email, "fullName", role, "platformRole", "companyId", "companyName", "passwordHash", salt,
         "isActive", provider, "emailConfirmed", "phoneNumber", "createdAt", "updatedAt")
       VALUES
        ($1, $2, 'Test CEO', 'superadmin', 'ceo', $3, 'Test platform identity', 'test-hash', 'test-salt', true, 'local', true, '', NOW(), NOW()),
        ($4, $5, 'Tenant User', 'admin', NULL, $6, 'Tenant scheduled for erasure', 'test-hash', 'test-salt', true, 'local', true, '', NOW(), NOW())`,
      [
        ceoUserId,
        `ceo-${runId}@example.test`,
        platformCompanyId,
        tenantUserId,
        `tenant-${runId}@example.test`,
        tenantCompanyId,
      ],
    );

    await testPool.query(
      `INSERT INTO customers (id, "companyId", "displayName", "isActive", "createdAt", "updatedAt")
       VALUES ($1, $2, 'Customer to erase', true, NOW(), NOW())`,
      [customerId, tenantCompanyId],
    );
    await testPool.query(
      `INSERT INTO locations (id, "companyId", "customerId", name, address, city, "isActive", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, 'Site to erase', 'Via Test 1', 'Roma', true, NOW(), NOW())`,
      [locationId, tenantCompanyId, customerId],
    );
    await testPool.query(
      `INSERT INTO assets (id, "companyId", "customerId", "locationId", "assetType", name, status, "isActive", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, 'quadro', 'Asset to erase', 'operativo', true, NOW(), NOW())`,
      [assetId, tenantCompanyId, customerId, locationId],
    );
    await testPool.query(
      `INSERT INTO interventions
        (id, "companyId", "customerId", "locationId", "assetId", description, priority, status,
         "technicianId", "createdBy", "updatedBy", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, 'Intervention to erase', 'media', 'nuovo', $6, $6, $6, NOW(), NOW())`,
      [interventionId, tenantCompanyId, customerId, locationId, assetId, tenantUserId],
    );
    await testPool.query(
      `INSERT INTO reports
        (id, "companyId", "customerId", "locationId", "interventionId", date, time, "workHours",
         "travelHours", status, client, technician, "materialsStatus", "materialsUsed", notes, "signatureBase64", "createdAt")
       VALUES ($1, $2, $3, $4, $5, '2026-12-01', '10:00', 1, 0, 'submitted',
         $6::jsonb, $7::jsonb, 'used', $8::jsonb, 'Notes to erase', 'signature-payload', NOW())`,
      [
        reportId, tenantCompanyId, customerId, locationId, interventionId,
        JSON.stringify({ name: "Customer to erase", address: "Via Test 1", city: "Roma" }),
        JSON.stringify({ fullName: "Tenant User" }),
        JSON.stringify([{ name: "Cable", quantity: 1 }]),
      ],
    );
    await testPool.query(
      `INSERT INTO auth_tokens (id, "userId", "tokenHash", type, "expiresAt", "createdAt")
       VALUES ($1, $2, $3, 'password_reset', NOW() + INTERVAL '1 day', NOW())`,
      [authTokenId, tenantUserId, `auth-token-${runId}`],
    );
    await testPool.query(
      `INSERT INTO invite_tokens
        (id, "companyId", "invitedEmail", "tokenHash", role, "fullName", "invitedBy", "expiresAt", "createdAt")
       VALUES ($1, $2, $3, $4, 'technician', 'Invited User', $5, NOW() + INTERVAL '1 day', NOW())`,
      [inviteTokenId, tenantCompanyId, `invitee-${runId}@example.test`, `invite-token-${runId}`, tenantUserId],
    );
  }, 60_000);

  afterAll(async () => {
    if (testPool) await testPool.end();
    if (adminPool && schemaName) await adminPool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
    if (adminPool) await adminPool.end();
  }, 15_000);

  it("locks the recovery window, erases tenant rows transactionally, and retains CEO audit events", async () => {
    const scheduled = await adapter!.scheduleCompanyDeletionWithAudit(tenantCompanyId, {
      actorUserId: ceoUserId,
      action: "tenant.deletion.scheduled",
      targetType: "company",
      targetId: tenantCompanyId,
    });
    expect(scheduled?.changed).toBe(true);
    expect(scheduled?.company.isActive).toBe(false);
    expect(scheduled?.company.purgeAfter).toBeTruthy();

    await expect(adapter!.permanentlyEraseCompanyWithAudit(tenantCompanyId, tenantCompanyId, {
      actorUserId: ceoUserId,
      action: "tenant.purge.completed",
      targetType: "company",
      targetId: tenantCompanyId,
    })).rejects.toThrow(/finestra di recupero/i);

    await testPool!.query(
      'UPDATE companies SET "deletionScheduledAt" = NOW() - INTERVAL \'31 days\', "purgeAfter" = NOW() - INTERVAL \'1 second\' WHERE id = $1',
      [tenantCompanyId],
    );
    const impact = await adapter!.permanentlyEraseCompanyWithAudit(tenantCompanyId, tenantCompanyId, {
      actorUserId: ceoUserId,
      action: "tenant.purge.completed",
      targetType: "company",
      targetId: tenantCompanyId,
    });

    expect(impact).toMatchObject({
      users: 1,
      customers: 1,
      locations: 1,
      assets: 1,
      interventions: 1,
      reports: 1,
    });
    expect(await adapter!.findCompanyById(tenantCompanyId)).toBeNull();
    expect(await adapter!.findUserById(tenantUserId)).toBeNull();
    expect(await adapter!.findUserById(ceoUserId)).toBeTruthy();
    const remainingRows = await Promise.all([
      testPool!.query('SELECT COUNT(*)::int AS count FROM customers WHERE "companyId" = $1', [tenantCompanyId]),
      testPool!.query('SELECT COUNT(*)::int AS count FROM locations WHERE "companyId" = $1', [tenantCompanyId]),
      testPool!.query('SELECT COUNT(*)::int AS count FROM assets WHERE "companyId" = $1', [tenantCompanyId]),
      testPool!.query('SELECT COUNT(*)::int AS count FROM interventions WHERE "companyId" = $1', [tenantCompanyId]),
      testPool!.query('SELECT COUNT(*)::int AS count FROM reports WHERE "companyId" = $1', [tenantCompanyId]),
      testPool!.query('SELECT COUNT(*)::int AS count FROM auth_tokens WHERE "userId" = $1', [tenantUserId]),
      testPool!.query('SELECT COUNT(*)::int AS count FROM invite_tokens WHERE "companyId" = $1', [tenantCompanyId]),
    ]);
    expect(remainingRows.map((result) => result.rows[0].count)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(await adapter!.getAdminAuditEvents(20)).toEqual(expect.arrayContaining([
      expect.objectContaining({
        actorUserId: ceoUserId,
        action: "tenant.deletion.scheduled",
        targetId: tenantCompanyId,
      }),
      expect.objectContaining({
        actorUserId: ceoUserId,
        action: "tenant.purge.started",
        targetId: tenantCompanyId,
      }),
      expect.objectContaining({
        actorUserId: ceoUserId,
        action: "tenant.purge.completed",
        targetId: tenantCompanyId,
      }),
    ]));
  });
});
