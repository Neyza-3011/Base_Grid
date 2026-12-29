import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import http from "http";
import { createApp } from "./app";
import { db } from "./db";
import { generateTokens } from "./security";
import { tokenStore } from "./token-store";

let server: http.Server;
let baseUrl: string;

const TEST_JWT_SECRET = "test-cryptographic-jwt-secret-key-must-be-32-chars-long-secure!";

beforeEach(async () => {
  process.env.JWT_SECRET = TEST_JWT_SECRET;
  const { config, PLATFORM_CEO_EMAIL } = await import("./config");
  config.EMAIL_VERIFICATION_ENABLED = false;
  config.SUPERADMIN_EMAIL = PLATFORM_CEO_EMAIL;
  db.seedInitialData();

  await new Promise<void>((resolve) => {
    server = http.createServer(createApp());
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as { port: number };
      baseUrl = `http://127.0.0.1:${address.port}`;
      resolve();
    });
  });
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function getWithUser(path: string, email: string) {
  const user = await db.findUserByEmail(email);
  if (!user) throw new Error(`Missing seeded test user: ${email}`);
  const { accessToken } = generateTokens(user);
  const response = await fetch(`${baseUrl}${path}`, {
    headers: { cookie: `access_token=${accessToken}` },
  });

  let body: any = null;
  try {
    body = await response.json();
  } catch {
    // A non-JSON response is still represented by its HTTP status.
  }
  return { status: response.status, body };
}

async function putWithUser(path: string, email: string, payload: unknown) {
  const user = await db.findUserByEmail(email);
  if (!user) throw new Error(`Missing seeded test user: ${email}`);
  const { accessToken } = generateTokens(user);
  const response = await fetch(`${baseUrl}${path}`, {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      cookie: `access_token=${accessToken}; csrf_token=test-csrf-token`,
      "x-csrf-token": "test-csrf-token",
    },
    body: JSON.stringify(payload),
  });
  let body: any = null;
  try {
    body = await response.json();
  } catch {
    // Preserve HTTP status when the response is not JSON.
  }
  return { status: response.status, body };
}


async function postWithUser(path: string, email: string, payload?: unknown) {
  const user = await db.findUserByEmail(email);
  if (!user) throw new Error(`Missing seeded test user: ${email}`);
  const { accessToken } = generateTokens(user);
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: {
      ...(payload === undefined ? {} : { "content-type": "application/json" }),
      cookie: `access_token=${accessToken}; csrf_token=test-csrf-token`,
      "x-csrf-token": "test-csrf-token",
    },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  });
  let body: any = null;
  try { body = await response.json(); } catch { /* Keep status for non-JSON responses. */ }
  return { status: response.status, body };
}

async function getWithoutUser(path: string) {
  const response = await fetch(`${baseUrl}${path}`);
  let body: any = null;
  try {
    body = await response.json();
  } catch {
    // A non-JSON response is still represented by its HTTP status.
  }
  return { status: response.status, body };
}

describe("Platform admin endpoint authorization", () => {
  it.each([
    "/api/v1/admin/stats",
    "/api/v1/admin/tenants",
    "/api/v1/admin/tenants/comp-rossi-001",
  ])("rejects unauthenticated access to %s", async (path) => {
    const response = await getWithoutUser(path);

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ detail: "Non autenticato o sessione scaduta." });
  });

  it.each(["/api/v1/admin/stats", "/api/v1/admin/tenants"])(
    "denies a company admin access to %s",
    async (path) => {
      const response = await getWithUser(path, "admin@rossi.it");

      expect(response.status).toBe(403);
      expect(response.body).toEqual({
        detail: "Accesso negato: permessi piattaforma insufficienti.",
      });
    },
  );

  it("allows the CEO to read a tenant profile and safe user summaries without credential material", async () => {
    const response = await getWithUser(
      "/api/v1/admin/tenants/comp-rossi-001",
      "jack.cardinali15@gmail.com",
    );

    expect(response.status).toBe(200);
    expect(response.body.company).toMatchObject({
      id: "comp-rossi-001",
      name: "Rossi Impianti Srl",
      setup_complete: true,
    });
    expect(response.body.user_count).toBe(2);
    expect(response.body.users).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          email: "admin@rossi.it",
          role: "admin",
          is_active: true,
        }),
      ]),
    );
    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toContain("passwordHash");
    expect(serialized).not.toContain("salt");
    expect(serialized).not.toContain("authVersion");
    expect(serialized).not.toContain("tokenHash");
  });

  it("denies company admins access to tenant detail even with a known company ID", async () => {
    const response = await getWithUser(
      "/api/v1/admin/tenants/comp-rossi-001",
      "admin@rossi.it",
    );
    expect(response.status).toBe(403);
  });


  it("rejects CEO tenant-profile mutation without CSRF and preserves company and audit state", async () => {
    const ceo = await db.findUserByEmail("jack.cardinali15@gmail.com");
    expect(ceo).toBeTruthy();
    if (!ceo) throw new Error("Missing seeded platform CEO");
    const accessToken = generateTokens(ceo).accessToken;
    const beforeCompany = await db.findCompanyById("comp-rossi-001");
    const beforeAudit = await db.getAdminAuditEvents(10);

    const response = await fetch(`${baseUrl}/api/v1/admin/tenants/comp-rossi-001/profile`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: `access_token=${accessToken}` },
      body: JSON.stringify({ name: "CSRF Must Not Persist" }),
    });

    expect(response.status).toBe(403);
    expect(await db.findCompanyById("comp-rossi-001")).toEqual(beforeCompany);
    expect(await db.getAdminAuditEvents(10)).toEqual(beforeAudit);
  });
  it("rejects CEO tenant-user profile mutation without CSRF and preserves user and audit state", async () => {
    const ceo = await db.findUserByEmail("jack.cardinali15@gmail.com");
    const target = await db.findUserByEmail("tech@rossi.it");
    expect(ceo).toBeTruthy();
    expect(target).toBeTruthy();
    if (!ceo || !target) throw new Error("Missing seeded platform CEO or technician");
    const accessToken = generateTokens(ceo).accessToken;
    const beforeUser = await db.findUserById(target.id);
    const beforeAudit = await db.getAdminAuditEvents(10);

    const response = await fetch(`${baseUrl}/api/v1/admin/tenants/comp-rossi-001/users/${target.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: `access_token=${accessToken}` },
      body: JSON.stringify({ full_name: "CSRF Must Not Persist" }),
    });

    expect(response.status).toBe(403);
    expect(await db.findUserById(target.id)).toEqual(beforeUser);
    expect(await db.getAdminAuditEvents(10)).toEqual(beforeAudit);
  });
  it("allows the CEO to update only validated tenant profile fields and persists the change", async () => {
    const before = await db.findCompanyById("comp-rossi-001");
    expect(before).toBeTruthy();

    const response = await putWithUser(
      "/api/v1/admin/tenants/comp-rossi-001/profile",
      "jack.cardinali15@gmail.com",
      {
        name: "Rossi Impianti Aggiornata",
        address: "Via Roma 25, Milano",
        default_hourly_rate: 72.5,
        report_footer_notes: "Note aggiornate dal pannello CEO",
      },
    );

    expect(response.status).toBe(200);
    expect(response.body.company).toMatchObject({
      id: "comp-rossi-001",
      name: "Rossi Impianti Aggiornata",
      address: "Via Roma 25, Milano",
      default_hourly_rate: 72.5,
      report_footer_notes: "Note aggiornate dal pannello CEO",
      setup_complete: true,
    });
    const after = await db.findCompanyById("comp-rossi-001");
    expect(after?.name).toBe("Rossi Impianti Aggiornata");
    expect(after?.address).toBe("Via Roma 25, Milano");
    expect(after?.defaultHourlyRate).toBe(72.5);
    expect(after?.reportFooterNotes).toBe("Note aggiornate dal pannello CEO");
    expect(after?.stripeSubscriptionStatus).toBe(before?.stripeSubscriptionStatus);
    expect(after?.maxUsers).toBe(before?.maxUsers);
    expect(after?.featurePdfExport).toBe(before?.featurePdfExport);
    const auditEvents = await db.getAdminAuditEvents(10);
    const audit = auditEvents.find((event) => event.action === "tenant.profile.updated");
    expect(audit?.targetId).toBe("comp-rossi-001");
    expect(audit?.metadata).toEqual({ changedFields: "name,address,defaultHourlyRate,reportFooterNotes" });
    expect(JSON.stringify(audit)).not.toContain("Via Roma 25");
  });

  it("returns server-authoritative setup completeness after a CEO profile update", async () => {
    await db.updateCompany("comp-rossi-001", {
      contactEmail: "",
      contactPhone: "",
      serviceArea: "",
      serviceCategories: [],
    });

    const response = await putWithUser(
      "/api/v1/admin/tenants/comp-rossi-001/profile",
      "jack.cardinali15@gmail.com",
      { name: "Rossi Impianti Incompleta" },
    );

    expect(response.status).toBe(200);
    expect(response.body.company.setup_complete).toBe(false);

    const tenants = await getWithUser("/api/v1/admin/tenants", "jack.cardinali15@gmail.com");
    expect(tenants.status).toBe(200);
    expect(tenants.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "comp-rossi-001", setup_complete: false }),
      ]),
    );
  });

  it("does not emit an audit event for an unchanged company profile value", async () => {
    const response = await putWithUser(
      "/api/v1/admin/tenants/comp-rossi-001/profile",
      "jack.cardinali15@gmail.com",
      { name: "Rossi Impianti Srl" },
    );
    expect(response.status).toBe(200);
    expect(await db.getAdminAuditEvents(10)).toHaveLength(0);
  });

  it("denies tenant admins from updating another tenant through the platform profile endpoint", async () => {
    const before = await db.findCompanyById("comp-rossi-001");
    const response = await putWithUser(
      "/api/v1/admin/tenants/comp-rossi-001/profile",
      "admin@rossi.it",
      { name: "Unauthorized update" },
    );

    expect(response.status).toBe(403);
    expect((await db.findCompanyById("comp-rossi-001"))?.name).toBe(before?.name);
  });

  it("rejects out-of-range CEO hourly rates without partially updating the profile or emitting audit events", async () => {
    const before = await db.findCompanyById("comp-rossi-001");
    expect(before).toBeTruthy();

    const negative = await putWithUser(
      "/api/v1/admin/tenants/comp-rossi-001/profile",
      "jack.cardinali15@gmail.com",
      { name: "Must Not Persist", default_hourly_rate: -1 },
    );
    const excessive = await putWithUser(
      "/api/v1/admin/tenants/comp-rossi-001/profile",
      "jack.cardinali15@gmail.com",
      { name: "Must Also Not Persist", default_hourly_rate: 10001 },
    );

    expect(negative.status).toBe(400);
    expect(excessive.status).toBe(400);
    const after = await db.findCompanyById("comp-rossi-001");
    expect(after?.name).toBe(before?.name);
    expect(after?.address).toBe(before?.address);
    expect(after?.defaultHourlyRate).toBe(before?.defaultHourlyRate);
    expect(await db.getAdminAuditEvents(10)).toHaveLength(0);
  });

  it("rejects unsupported admin profile fields and malformed values without changing persisted data", async () => {
    const before = await db.findCompanyById("comp-rossi-001");
    const unsupported = await putWithUser(
      "/api/v1/admin/tenants/comp-rossi-001/profile",
      "jack.cardinali15@gmail.com",
      { stripe_subscription_status: "canceled" },
    );
    const malformed = await putWithUser(
      "/api/v1/admin/tenants/comp-rossi-001/profile",
      "jack.cardinali15@gmail.com",
      { name: { nested: "not a string" } },
    );

    expect(unsupported.status).toBe(400);
    expect(malformed.status).toBe(400);
    const after = await db.findCompanyById("comp-rossi-001");
    expect(after?.name).toBe(before?.name);
    expect(after?.stripeSubscriptionStatus).toBe(before?.stripeSubscriptionStatus);
  });


  it("allows the CEO to update a tenant user's profile and role with persisted changes", async () => {
    const target = await db.findUserByEmail("tech@rossi.it");
    expect(target).toBeTruthy();
    const response = await putWithUser(
      `/api/v1/admin/tenants/comp-rossi-001/users/${target!.id}`,
      "jack.cardinali15@gmail.com",
      { full_name: "Luca Tecnico Aggiornato", phone_number: "+39 333 0000000", role: "dispatcher" },
    );
    expect(response.status).toBe(200);
    expect(response.body.user).toMatchObject({
      id: target!.id,
      full_name: "Luca Tecnico Aggiornato",
      phone_number: "+39 333 0000000",
      role: "dispatcher",
    });
    const persisted = await db.findUserById(target!.id);
    expect(persisted).toMatchObject({
      fullName: "Luca Tecnico Aggiornato",
      phoneNumber: "+39 333 0000000",
      role: "dispatcher",
    });
    expect(JSON.stringify(response.body)).not.toContain("passwordHash");
    expect(JSON.stringify(response.body)).not.toContain("authVersion");
  });

  it("fails closed when session revocation is unavailable and leaves the target role unchanged", async () => {
    const target = await db.findUserByEmail("tech@rossi.it");
    expect(target).toBeTruthy();
    const before = await db.findUserById(target!.id);
    const availabilitySpy = vi.spyOn(tokenStore, "isAvailable").mockReturnValue(false);

    try {
      const response = await putWithUser(
        `/api/v1/admin/tenants/comp-rossi-001/users/${target!.id}`,
        "jack.cardinali15@gmail.com",
        { role: "dispatcher" },
      );

      expect(response.status).toBe(503);
      expect(response.body.detail).toMatch(/sessioni non disponibile/i);
      expect(await db.findUserById(target!.id)).toMatchObject({
        role: before!.role,
        isActive: before!.isActive,
      });
    } finally {
      availabilitySpy.mockRestore();
    }
  });

  it("fails closed when session revocation is unavailable and leaves the target active", async () => {
    const target = await db.findUserByEmail("tech@rossi.it");
    expect(target).toBeTruthy();
    const before = await db.findUserById(target!.id);
    const availabilitySpy = vi.spyOn(tokenStore, "isAvailable").mockReturnValue(false);

    try {
      const response = await postWithUser(
        `/api/v1/admin/tenants/comp-rossi-001/users/${target!.id}/deactivate`,
        "jack.cardinali15@gmail.com",
      );

      expect(response.status).toBe(503);
      expect(response.body.detail).toMatch(/sessioni non disponibile/i);
      expect(await db.findUserById(target!.id)).toMatchObject({
        role: before!.role,
        isActive: true,
      });
      expect(await db.getAdminAuditEvents(10)).toHaveLength(0);
    } finally {
      availabilitySpy.mockRestore();
    }
  });

  it("allows the CEO to change a tenant owner's role when another active admin remains", async () => {
    const target = await db.findUserByEmail("tech@rossi.it");
    expect(target).toBeTruthy();
    await db.updateUser(target!.id, { role: "owner" });

    const response = await putWithUser(
      `/api/v1/admin/tenants/comp-rossi-001/users/${target!.id}`,
      "jack.cardinali15@gmail.com",
      { role: "dispatcher" },
    );

    expect(response.status).toBe(200);
    expect(response.body.user).toMatchObject({ id: target!.id, role: "dispatcher" });
    expect((await db.findUserById(target!.id))?.role).toBe("dispatcher");
    expect((await db.findUserByEmail("admin@rossi.it"))?.isActive).toBe(true);
  });

  it("allows the CEO to demote an inactive last admin without changing its inactive status", async () => {
    const target = await db.findUserByEmail("admin@rossi.it");
    expect(target).toBeTruthy();
    await db.updateUser(target!.id, { isActive: false });
    expect(await db.countAdminOwnersByCompany("comp-rossi-001")).toBe(0);

    const response = await putWithUser(
      `/api/v1/admin/tenants/comp-rossi-001/users/${target!.id}`,
      "jack.cardinali15@gmail.com",
      { role: "dispatcher" },
    );

    expect(response.status).toBe(200);
    expect(response.body.user).toMatchObject({
      id: target!.id,
      role: "dispatcher",
      is_active: false,
    });
    expect(await db.findUserById(target!.id)).toMatchObject({
      role: "dispatcher",
      isActive: false,
    });
    expect(await db.countAdminOwnersByCompany("comp-rossi-001")).toBe(0);
  });

  it("allows the CEO to deactivate and reactivate a tenant owner when another active admin remains", async () => {
    const target = await db.findUserByEmail("tech@rossi.it");
    expect(target).toBeTruthy();
    await db.updateUser(target!.id, { role: "owner" });

    const deactivated = await postWithUser(
      `/api/v1/admin/tenants/comp-rossi-001/users/${target!.id}/deactivate`,
      "jack.cardinali15@gmail.com",
    );
    expect(deactivated.status).toBe(200);
    expect(deactivated.body.user.is_active).toBe(false);
    expect((await db.findUserById(target!.id))?.isActive).toBe(false);

    const activated = await postWithUser(
      `/api/v1/admin/tenants/comp-rossi-001/users/${target!.id}/activate`,
      "jack.cardinali15@gmail.com",
    );
    expect(activated.status).toBe(200);
    expect(activated.body.user.is_active).toBe(true);
    expect((await db.findUserById(target!.id))?.isActive).toBe(true);
  });

  it("denies tenant admins from using CEO user-management endpoints without changing data", async () => {
    const target = await db.findUserByEmail("tech@rossi.it");
    expect(target).toBeTruthy();
    const before = await db.findUserById(target!.id);
    const update = await putWithUser(
      `/api/v1/admin/tenants/comp-rossi-001/users/${target!.id}`,
      "admin@rossi.it",
      { full_name: "Unauthorized" },
    );
    const deactivate = await postWithUser(
      `/api/v1/admin/tenants/comp-rossi-001/users/${target!.id}/deactivate`,
      "admin@rossi.it",
    );
    expect(update.status).toBe(403);
    expect(deactivate.status).toBe(403);
    expect(await db.findUserById(target!.id)).toMatchObject({
      fullName: before!.fullName,
      isActive: before!.isActive,
    });
    expect(await db.getAdminAuditEvents(10)).toHaveLength(0);
  });

  it("lets the CEO deactivate and reactivate a tenant user with persisted status changes", async () => {
    const target = await db.findUserByEmail("tech@rossi.it");
    expect(target).toBeTruthy();
    const deactivated = await postWithUser(
      `/api/v1/admin/tenants/comp-rossi-001/users/${target!.id}/deactivate`,
      "jack.cardinali15@gmail.com",
    );
    expect(deactivated.status).toBe(200);
    expect(deactivated.body.user.is_active).toBe(false);
    expect((await db.findUserById(target!.id))?.isActive).toBe(false);
    expect(await db.getAdminAuditEvents(10)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: "user.deactivated",
          targetType: "user",
          targetId: target!.id,
          metadata: { companyId: "comp-rossi-001", isActive: false },
        }),
      ]),
    );

    const activated = await postWithUser(
      `/api/v1/admin/tenants/comp-rossi-001/users/${target!.id}/activate`,
      "jack.cardinali15@gmail.com",
    );
    expect(activated.status).toBe(200);
    expect(activated.body.user.is_active).toBe(true);
    expect((await db.findUserById(target!.id))?.isActive).toBe(true);
    expect(await db.getAdminAuditEvents(10)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: "user.activated",
          targetType: "user",
          targetId: target!.id,
          metadata: { companyId: "comp-rossi-001", isActive: true },
        }),
      ]),
    );
  });


  it("does not deactivate the last tenant administrator", async () => {
    const target = await db.findUserByEmail("admin@rossi.it");
    expect(target).toBeTruthy();
    const response = await postWithUser(
      `/api/v1/admin/tenants/comp-rossi-001/users/${target!.id}/deactivate`,
      "jack.cardinali15@gmail.com",
    );
    expect(response.status).toBe(403);
    expect((await db.findUserById(target!.id))?.isActive).toBe(true);
    expect(await db.getAdminAuditEvents(10)).toHaveLength(0);
  });

  it("rejects attempts to modify or deactivate the CEO platform identity", async () => {
    const ceo = await db.findUserByEmail("jack.cardinali15@gmail.com");
    expect(ceo).toBeTruthy();
    const update = await putWithUser(
      `/api/v1/admin/tenants/${ceo!.companyId}/users/${ceo!.id}`,
      "jack.cardinali15@gmail.com",
      { full_name: "Renamed CEO" },
    );
    expect(update.status).toBe(403);
    expect((await db.findUserById(ceo!.id))?.fullName).toBe(ceo!.fullName);
  });

  it("rejects malformed CEO user updates without mutating persisted state", async () => {
    const target = await db.findUserByEmail("tech@rossi.it");
    expect(target).toBeTruthy();
    const before = await db.findUserById(target!.id);
    const response = await putWithUser(
      `/api/v1/admin/tenants/comp-rossi-001/users/${target!.id}`,
      "jack.cardinali15@gmail.com",
      { full_name: { invalid: true } },
    );
    expect(response.status).toBe(400);
    expect(await db.findUserById(target!.id)).toMatchObject({
      fullName: before!.fullName,
      role: before!.role,
    });
  });


  it("suspends and reactivates a tenant with atomic audit and session-version invalidation", async () => {
    const technician = await db.findUserByEmail("tech@rossi.it");
    expect(technician).toBeTruthy();
    const originalAuthVersion = technician!.authVersion;

    const suspended = await postWithUser(
      "/api/v1/admin/tenants/comp-rossi-001/suspend",
      "jack.cardinali15@gmail.com",
    );
    expect(suspended.status).toBe(200);
    expect(suspended.body).toMatchObject({
      company: { id: "comp-rossi-001", is_active: false },
      changed: true,
    });
    expect((await db.findCompanyById("comp-rossi-001"))?.isActive).toBe(false);
    expect((await db.findUserById(technician!.id))?.authVersion).toBe(originalAuthVersion + 1);

    const tenantRequest = await getWithUser("/api/v1/company/settings", "admin@rossi.it");
    expect(tenantRequest.status).toBe(403);
    expect(tenantRequest.body.code).toBe("COMPANY_SUSPENDED");

    const eventsAfterSuspend = await db.getAdminAuditEvents(10);
    expect(eventsAfterSuspend).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: "tenant.suspended",
          targetType: "company",
          targetId: "comp-rossi-001",
          metadata: expect.objectContaining({ isActive: false }),
        }),
      ]),
    );

    const reactivated = await postWithUser(
      "/api/v1/admin/tenants/comp-rossi-001/reactivate",
      "jack.cardinali15@gmail.com",
    );
    expect(reactivated.status).toBe(200);
    expect(reactivated.body.company.is_active).toBe(true);
    expect((await db.findCompanyById("comp-rossi-001"))?.isActive).toBe(true);
    expect((await db.findUserById(technician!.id))?.authVersion).toBe(originalAuthVersion + 2);
    expect(await db.getAdminAuditEvents(10)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: "tenant.reactivated",
          targetType: "company",
          targetId: "comp-rossi-001",
          metadata: expect.objectContaining({ isActive: true }),
        }),
      ]),
    );
  });

  it("does not allow suspending the platform company or creating audit side effects for it", async () => {
    const response = await postWithUser(
      "/api/v1/admin/tenants/comp-master-001/suspend",
      "jack.cardinali15@gmail.com",
    );
    expect(response.status).toBe(403);
    expect((await db.findCompanyById("comp-master-001"))?.isActive).not.toBe(false);
    expect(await db.getAdminAuditEvents(10)).toHaveLength(0);
  });


  it("exposes a bounded safe audit feed only to the CEO", async () => {
    const ceo = await db.findUserByEmail("jack.cardinali15@gmail.com");
    expect(ceo).toBeTruthy();
    await db.createAdminAuditEvent({
      actorUserId: ceo!.id,
      action: "tenant.suspended",
      targetType: "company",
      targetId: "comp-rossi-001",
      metadata: { isActive: false },
    });
    const response = await getWithUser("/api/v1/admin/audit-events?limit=1", "jack.cardinali15@gmail.com");
    expect(response.status).toBe(200);
    expect(response.body.events).toHaveLength(1);
    expect(response.body.events[0]).toMatchObject({
      actor_user_id: ceo!.id,
      action: "tenant.suspended",
      target_type: "company",
      target_id: "comp-rossi-001",
      metadata: { isActive: false },
    });
    expect(JSON.stringify(response.body)).not.toContain("passwordHash");

    const tenantAdmin = await getWithUser("/api/v1/admin/audit-events", "admin@rossi.it");
    expect(tenantAdmin.status).toBe(403);
    const invalidLimits = await Promise.all([
      getWithUser("/api/v1/admin/audit-events?limit=0", "jack.cardinali15@gmail.com"),
      getWithUser("/api/v1/admin/audit-events?limit=201", "jack.cardinali15@gmail.com"),
      getWithUser("/api/v1/admin/audit-events?limit=1e2", "jack.cardinali15@gmail.com"),
      getWithUser("/api/v1/admin/audit-events?limit=50&limit=50", "jack.cardinali15@gmail.com"),
      getWithUser("/api/v1/admin/audit-events?limit=1.5", "jack.cardinali15@gmail.com"),
    ]);
    expect(invalidLimits.map((result) => result.status)).toEqual([400, 400, 400, 400, 400]);
  });

  it("returns 404 for a nonexistent tenant ID", async () => {
    const response = await getWithUser(
      "/api/v1/admin/tenants/nonexistent-company",
      "jack.cardinali15@gmail.com",
    );
    expect(response.status).toBe(404);
  });

  it("allows the canonical platform CEO to read global stats and tenant summaries", async () => {
    const stats = await getWithUser("/api/v1/admin/stats", "jack.cardinali15@gmail.com");
    const tenants = await getWithUser("/api/v1/admin/tenants", "jack.cardinali15@gmail.com");

    expect(stats.status).toBe(200);
    expect(stats.body.total_tenants).toBeGreaterThan(0);
    expect(stats.body.total_users).toBeGreaterThan(0);

    expect(tenants.status).toBe(200);
    expect(Array.isArray(tenants.body)).toBe(true);
    expect(tenants.body.some((tenant: { id: string }) => tenant.id === "comp-rossi-001")).toBe(true);
  });

  it("rejects overlong tenant company IDs before attempting a profile update", async () => {
    const response = await putWithUser(
      `/api/v1/admin/tenants/${"x".repeat(101)}/profile`,
      "jack.cardinali15@gmail.com",
      { name: "Should not update" },
    );
    expect(response.status).toBe(400);
    expect(response.body.detail).toMatch(/ID azienda non valido/i);
  });

  it("allows the CEO to schedule tenant deletion, blocks access, and restores the previous state within 30 days", async () => {
    const targetUser = await db.findUserByEmail("admin@rossi.it");
    expect(targetUser).toBeTruthy();
    const originalAuthVersion = targetUser!.authVersion;

    const scheduled = await postWithUser(
      "/api/v1/admin/tenants/comp-rossi-001/schedule-deletion",
      "jack.cardinali15@gmail.com",
    );
    expect(scheduled.status).toBe(200);
    expect(scheduled.body).toMatchObject({
      company: { id: "comp-rossi-001", is_active: false },
      changed: true,
    });
    expect(scheduled.body.company.deletion_scheduled_at).toBeTruthy();
    expect(new Date(scheduled.body.company.purge_after).getTime()).toBeGreaterThan(Date.now());
    expect((await db.findCompanyById("comp-rossi-001"))).toMatchObject({
      isActive: false,
      deletionPreviousIsActive: true,
    });
    expect((await db.findUserById(targetUser!.id))?.authVersion).toBe(originalAuthVersion + 1);
    expect((await getWithUser("/api/v1/company/settings", "admin@rossi.it")).status).toBe(403);

    const restored = await postWithUser(
      "/api/v1/admin/tenants/comp-rossi-001/restore-deletion",
      "jack.cardinali15@gmail.com",
    );
    expect(restored.status).toBe(200);
    expect(restored.body).toMatchObject({
      company: { id: "comp-rossi-001", is_active: true, deletion_scheduled_at: null, purge_after: null },
      changed: true,
    });
    expect((await db.findCompanyById("comp-rossi-001"))).toMatchObject({
      isActive: true,
      deletionScheduledAt: null,
      purgeAfter: null,
      deletionPreviousIsActive: null,
    });
    expect((await db.findUserById(targetUser!.id))?.authVersion).toBe(originalAuthVersion + 2);
    expect(await db.getAdminAuditEvents(10)).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: "tenant.deletion.scheduled", targetId: "comp-rossi-001" }),
      expect.objectContaining({ action: "tenant.deletion.restored", targetId: "comp-rossi-001" }),
    ]));
  });

  it("denies non-CEO tenant deletion scheduling without mutating tenant or audit state", async () => {
    const before = await db.findCompanyById("comp-rossi-001");
    const response = await postWithUser(
      "/api/v1/admin/tenants/comp-rossi-001/schedule-deletion",
      "admin@rossi.it",
    );
    expect(response.status).toBe(403);
    expect(await db.findCompanyById("comp-rossi-001")).toEqual(before);
    expect(await db.getAdminAuditEvents(10)).toHaveLength(0);
  });

  it("rejects restore after the recovery deadline and preserves the scheduled state", async () => {
    const scheduled = await postWithUser(
      "/api/v1/admin/tenants/comp-rossi-001/schedule-deletion",
      "jack.cardinali15@gmail.com",
    );
    expect(scheduled.status).toBe(200);
    await db.updateCompany("comp-rossi-001", {
      purgeAfter: new Date(Date.now() - 1000).toISOString(),
    });

    const response = await postWithUser(
      "/api/v1/admin/tenants/comp-rossi-001/restore-deletion",
      "jack.cardinali15@gmail.com",
    );
    expect(response.status).toBe(409);
    expect(response.body.detail).toMatch(/periodo di recupero.*scaduto/i);
    expect(await db.findCompanyById("comp-rossi-001")).toMatchObject({
      isActive: false,
      deletionScheduledAt: expect.any(String),
    });
  });


  it("exposes a reliable tenant deletion impact preview and rejects a mismatched permanent-erasure confirmation", async () => {
    const details = await getWithUser("/api/v1/admin/tenants/comp-rossi-001", "jack.cardinali15@gmail.com");
    expect(details.status).toBe(200);
    expect(details.body.deletion_impact).toMatchObject({
      users: 2,
      customers: 0,
      locations: 0,
      assets: 0,
      interventions: 0,
      reports: 0,
    });

    await postWithUser(
      "/api/v1/admin/tenants/comp-rossi-001/schedule-deletion",
      "jack.cardinali15@gmail.com",
    );
    await db.updateCompany("comp-rossi-001", {
      purgeAfter: new Date(Date.now() - 1000).toISOString(),
    });
    const rejected = await postWithUser(
      "/api/v1/admin/tenants/comp-rossi-001/permanently-erase",
      "jack.cardinali15@gmail.com",
      { confirmation_company_id: "wrong-company-id" },
    );
    expect(rejected.status).toBe(409);
    expect(rejected.body.detail).toMatch(/file esterni.*backup.*non sono verificati/i);
    expect(await db.findCompanyById("comp-rossi-001")).toBeTruthy();
    expect(await db.findUserByEmail("admin@rossi.it")).toBeTruthy();
    expect(await db.getAdminAuditEvents(10)).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ action: "tenant.purge.started", targetId: "comp-rossi-001" }),
    ]));
  });

  it("blocks permanent erasure until external-file inventory and backup retention are verified", async () => {
    await postWithUser(
      "/api/v1/admin/tenants/comp-rossi-001/schedule-deletion",
      "jack.cardinali15@gmail.com",
    );
    await db.updateCompany("comp-rossi-001", {
      purgeAfter: new Date(Date.now() - 1000).toISOString(),
    });

    const response = await postWithUser(
      "/api/v1/admin/tenants/comp-rossi-001/permanently-erase",
      "jack.cardinali15@gmail.com",
      { confirmation_company_id: "comp-rossi-001" },
    );
    expect(response.status).toBe(409);
    expect(response.body.detail).toMatch(/file esterni.*backup.*non sono verificati/i);
    expect(await db.findCompanyById("comp-rossi-001")).toMatchObject({
      deletionScheduledAt: expect.any(String),
      purgeAfter: expect.any(String),
    });
    expect(await db.findUserByEmail("admin@rossi.it")).toBeTruthy();
    expect(await db.findUserByEmail("tech@rossi.it")).toBeTruthy();
    expect(await db.getAdminAuditEvents(20)).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ action: "tenant.purge.started", targetId: "comp-rossi-001" }),
      expect.objectContaining({ action: "tenant.purge.completed", targetId: "comp-rossi-001" }),
    ]));
  });



  it("rejects tenant suspension without CSRF and preserves company, sessions, and audit state", async () => {
    const ceo = await db.findUserByEmail("jack.cardinali15@gmail.com");
    const technician = await db.findUserByEmail("tech@rossi.it");
    expect(ceo).toBeTruthy();
    expect(technician).toBeTruthy();

    const companyBefore = await db.findCompanyById("comp-rossi-001");
    const technicianBefore = await db.findUserById(technician!.id);
    const auditBefore = await db.getAdminAuditEvents(10);
    const { accessToken } = generateTokens(ceo!);

    const response = await fetch(`${baseUrl}/api/v1/admin/tenants/comp-rossi-001/suspend`, {
      method: "POST",
      headers: { cookie: `access_token=${accessToken}` },
    });
    const body = await response.json();

    expect(response.status).toBe(403);
    expect(body.detail).toMatch(/CSRF/i);
    expect(await db.findCompanyById("comp-rossi-001")).toEqual(companyBefore);
    expect(await db.findUserById(technician!.id)).toEqual(technicianBefore);
    expect(await db.getAdminAuditEvents(10)).toEqual(auditBefore);
  });


});
