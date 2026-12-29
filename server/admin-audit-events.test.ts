import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { DatabaseStore } from "./db";

describe("Platform admin audit event persistence contract", () => {
  it("persists safe event metadata and returns events newest-first with a bounded limit", async () => {
    const store = new DatabaseStore();
    const actor = await store.findUserById("usr-superadmin-001");
    expect(actor).toBeTruthy();

    const first = await store.createAdminAuditEvent({
      actorUserId: actor!.id,
      action: "tenant.profile.updated",
      targetType: "company",
      targetId: "comp-rossi-001",
      metadata: { fields: "name,address", changed_count: 2 },
    });
    await store.createAdminAuditEvent({
      actorUserId: actor!.id,
      action: "tenant.user.deactivated",
      targetType: "user",
      targetId: "usr-rossi-tech",
      metadata: { reason: "admin_action" },
    });

    const limited = await store.getAdminAuditEvents(1);
    const events = await store.getAdminAuditEvents(10);
    expect(limited).toHaveLength(1);
    expect(events).toHaveLength(2);

    expect(events[0].action).toBe("tenant.user.deactivated");
    expect(events[1].action).toBe("tenant.profile.updated");
    expect(events.map((event) => event.action)).toEqual(
      expect.arrayContaining(["tenant.profile.updated", "tenant.user.deactivated"]),
    );
    expect(events.find((event) => event.id === first.id)).toMatchObject({
      actorUserId: actor!.id,
      action: "tenant.profile.updated",
      targetType: "company",
      targetId: "comp-rossi-001",
      metadata: { fields: "name,address", changed_count: 2 },
    });
    expect(JSON.stringify(events)).not.toContain("passwordHash");
    expect(JSON.stringify(events)).not.toContain("tokenHash");
  });

  it("rejects audit events with a nonexistent actor", async () => {
    const store = new DatabaseStore();
    await expect(store.createAdminAuditEvent({
      actorUserId: "missing-actor",
      action: "tenant.profile.updated",
      targetType: "company",
      targetId: "comp-rossi-001",
    })).rejects.toThrow("ADMIN_AUDIT_ACTOR_NOT_FOUND");
    expect(await store.getAdminAuditEvents()).toHaveLength(0);
  });

  it("keeps CEO user-profile audit events atomic with the persisted update", async () => {
    const store = new DatabaseStore();
    const { TeamService } = await import("./services/team.service");
    const service = new TeamService(store);
    const target = await store.getUserByIdAndCompany("usr-rossi-tech", "comp-rossi-001");
    const actor = await store.findUserById("usr-superadmin-001");
    expect(target).toBeTruthy();
    expect(actor).toBeTruthy();

    const updated = await service.updateTeamMember(
      "comp-rossi-001",
      "usr-rossi-tech",
      actor!.id,
      { fullName: "Tecnico Aggiornato" },
      {
        actorUserId: actor!.id,
        action: "user.profile.updated",
        targetType: "user",
        targetId: "usr-rossi-tech",
        metadata: { companyId: "comp-rossi-001", changedFields: "fullName" },
      },
    );

    expect(updated.fullName).toBe("Tecnico Aggiornato");
    expect(await store.getAdminAuditEvents(10)).toEqual(expect.arrayContaining([
      expect.objectContaining({
        actorUserId: actor!.id,
        action: "user.profile.updated",
        targetType: "user",
        targetId: "usr-rossi-tech",
        metadata: { companyId: "comp-rossi-001", changedFields: "fullName" },
      }),
    ]));
  });

  it("defines a durable PostgreSQL audit table with constrained target type and actor retention", () => {
    const sql = fs.readFileSync(
      path.resolve(__dirname, "migrations/012_admin_audit_events.sql"),
      "utf8",
    );
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS admin_audit_events");
    expect(sql).toContain('REFERENCES users(id) ON DELETE RESTRICT');
    expect(sql).toContain("CHECK (\"targetType\" IN ('company', 'user', 'platform'))");
    expect(sql).toContain("CHECK (jsonb_typeof(metadata) = 'object')");
    expect(sql).toContain('idx_admin_audit_events_target');
  });
  it("defines additive tenant deletion lifecycle columns and a 30-day recovery state contract", () => {
    const sql = fs.readFileSync(
      path.resolve(__dirname, "migrations/018_company_deletion_lifecycle.sql"),
      "utf8",
    );
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS "deletionScheduledAt"');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS "purgeAfter"');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS "deletionPreviousIsActive"');
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS idx_companies_purge_after');
    expect(sql).toContain('"purgeAfter" > "deletionScheduledAt"');
    expect(sql).not.toContain("DROP TABLE");
    expect(sql).not.toContain("DROP COLUMN");
  });

});
