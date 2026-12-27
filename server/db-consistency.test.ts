import { randomUUID } from "crypto";
import { describe, expect, it, vi } from "vitest";
import { DatabaseStore } from "./db";

describe("In-memory user creation concurrency contract", () => {
  it("allows at most one concurrent registration for the same normalized email", async () => {
    const db = new DatabaseStore();
    const email = `race-${randomUUID()}@example.test`;
    const params = {
      email,
      fullName: "Concurrent Registration",
      password: "TestPassword123!",
      companyName: "Concurrency Test",
    };

    const results = await Promise.allSettled([
      db.createUser(params),
      db.createUser({ ...params, email: ` ${email.toUpperCase()} ` }),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect(await db.findUserByEmail(email)).not.toBeNull();
  });

  it("allows at most one concurrent team invite for the same normalized email", async () => {
    const db = new DatabaseStore();
    const email = `invite-race-${randomUUID()}@example.test`;
    const params = {
      companyId: "comp-rossi-001",
      companyName: "Rossi Impianti Srl",
      inviterId: "usr-rossi-admin",
      email,
      fullName: "Concurrent Invite",
      role: "technician" as const,
      passwordHash: "test-hash",
      salt: "test-salt",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };

    const results = await Promise.allSettled([
      db.createTeamMemberWithInvite({ ...params, tokenHash: randomUUID() }),
      db.createTeamMemberWithInvite({ ...params, email: ` ${email.toUpperCase()} `, tokenHash: randomUUID() }),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect(await db.findUserByEmail(email)).not.toBeNull();
  });

  it("serializes concurrent team invitations against the company's active-user limit", async () => {
    const db = new DatabaseStore();
    const { user: owner, company } = await db.createUser({
      email: `seat-owner-${randomUUID()}@example.test`,
      fullName: "Seat Limit Owner",
      password: "TestPassword123!",
      companyName: "Seat Limit Test",
    });
    await db.updateCompany(company.id, { maxUsers: 2 });

    const inviteParams = {
      companyId: company.id,
      companyName: company.name,
      inviterId: owner.id,
      fullName: "Seat Limit Technician",
      role: "technician" as const,
      passwordHash: "test-hash",
      salt: "test-salt",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    const results = await Promise.allSettled([
      db.createTeamMemberWithInvite({ ...inviteParams, email: `seat-a-${randomUUID()}@example.test`, tokenHash: randomUUID() }),
      db.createTeamMemberWithInvite({ ...inviteParams, email: `seat-b-${randomUUID()}@example.test`, tokenHash: randomUUID() }),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    const activeUsers = (await db.getUsersByCompany(company.id)).filter((member) => member.isActive);
    expect(activeUsers).toHaveLength(2);
  });

  it("rejects reactivating a team member when the company is already at its active-user limit", async () => {
    const db = new DatabaseStore();
    const { user: owner, company } = await db.createUser({
      email: `seat-reactivation-owner-${randomUUID()}@example.test`,
      fullName: "Seat Reactivation Owner",
      password: "TestPassword123!",
      companyName: "Seat Reactivation Test",
    });
    await db.updateCompany(company.id, { maxUsers: 2 });

    const inviteParams = {
      companyId: company.id,
      companyName: company.name,
      inviterId: owner.id,
      fullName: "Seat Limit Technician",
      role: "technician" as const,
      passwordHash: "test-hash",
      salt: "test-salt",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    const first = await db.createTeamMemberWithInvite({
      ...inviteParams,
      email: `seat-first-${randomUUID()}@example.test`,
      tokenHash: randomUUID(),
    });
    await db.updateTeamMember(first.user.id, company.id, { isActive: false }, { incrementAuthVersion: true });
    await db.createTeamMemberWithInvite({
      ...inviteParams,
      email: `seat-second-${randomUUID()}@example.test`,
      tokenHash: randomUUID(),
    });

    await expect(
      db.updateTeamMember(first.user.id, company.id, { isActive: true }, { incrementAuthVersion: true }),
    ).rejects.toThrow(/limite utenti raggiunto/i);
    expect((await db.getUserByIdAndCompany(first.user.id, company.id))?.isActive).toBe(false);
  });

  it("reuses the same Google user for concurrent sign-ins with the same normalized email", async () => {
    const db = new DatabaseStore();
    const email = `google-race-${randomUUID()}@example.test`;
    const params = { email, fullName: "Concurrent Google User" };

    const [first, second] = await Promise.all([
      db.createGoogleUser(params),
      db.createGoogleUser({ ...params, email: ` ${email.toUpperCase()} ` }),
    ]);

    expect(first.user.id).toBe(second.user.id);
    expect(await db.findUserByEmail(email)).toMatchObject({
      id: first.user.id,
      provider: "google",
    });
  });

  it("rejects an email-verification token at its exact expiry timestamp", async () => {
    const db = new DatabaseStore();
    const expiresAt = new Date("2026-11-04T12:00:00.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(expiresAt);
    try {
      const user = await db.findUserByEmail("admin@rossi.it");
      expect(user).not.toBeNull();
      const emailConfirmedBefore = user!.emailConfirmed;
      await db.createAuthToken({
        userId: user!.id,
        tokenHash: "exact-expiry-verification-token",
        type: "email_verification",
        expiresAt: expiresAt.toISOString(),
      });

      await expect(
        db.verifyEmailWithToken("exact-expiry-verification-token"),
      ).resolves.toMatchObject({
        success: false,
        error: "expired_token",
      });
      expect((await db.findUserById(user!.id))?.emailConfirmed).toBe(emailConfirmedBefore);
    } finally {
      vi.useRealTimers();
    }
  });
  it("does not exceed the active-user limit when invite and reactivation race", async () => {
    const db = new DatabaseStore();
    const { user: owner, company } = await db.createUser({
      email: `seat-race-owner-${randomUUID()}@example.test`,
      fullName: "Seat Race Owner",
      password: "TestPassword123!",
      companyName: "Seat Race Test",
    });
    await db.updateCompany(company.id, { maxUsers: 2 });

    const common = {
      companyId: company.id,
      companyName: company.name,
      inviterId: owner.id,
      fullName: "Seat Race Technician",
      role: "technician" as const,
      passwordHash: "test-hash",
      salt: "test-salt",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    const inactive = await db.createTeamMemberWithInvite({
      ...common, email: `seat-race-inactive-${randomUUID()}@example.test`, tokenHash: randomUUID(),
    });
    await db.updateTeamMember(inactive.user.id, company.id, { isActive: false }, { incrementAuthVersion: true });

    const results = await Promise.allSettled([
      db.updateTeamMember(inactive.user.id, company.id, { isActive: true }, { incrementAuthVersion: true }),
      db.createTeamMemberWithInvite({
        ...common, email: `seat-race-new-${randomUUID()}@example.test`, tokenHash: randomUUID(),
      }),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    const activeUsers = (await db.getUsersByCompany(company.id)).filter((member) => member.isActive);
    expect(activeUsers).toHaveLength(2);
  });
});
