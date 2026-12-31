import { describe, expect, it, vi } from "vitest";
import { DatabaseStore, PostgresAdapter } from "./db";

describe("invite-token expiry enforcement", () => {
  it("does not consume expired tokens in the in-memory adapter", async () => {
    const db = new DatabaseStore();
    const tokenHash = "expired-invite-token";
    await db.createInviteToken({
      companyId: "company-expired",
      invitedEmail: "tech@example.test",
      tokenHash,
      role: "technician",
      fullName: "Expired Technician",
      invitedBy: "owner-expired",
      expiresAt: new Date(Date.now() - 1_000).toISOString(),
    });

    expect(await db.consumeInviteToken(tokenHash)).toBe(false);
    expect(await db.findInviteTokenByHash(tokenHash)).toMatchObject({ consumed: false });
  });

  it("fails closed for malformed expiry timestamps in the in-memory adapter", async () => {
    const db = new DatabaseStore();
    const tokenHash = "malformed-expiry-invite-token";
    await db.createInviteToken({
      companyId: "company-invalid",
      invitedEmail: "tech@example.test",
      tokenHash,
      role: "technician",
      fullName: "Invalid Expiry Technician",
      invitedBy: "owner-invalid",
      expiresAt: "not-a-date",
    });

    expect(await db.consumeInviteToken(tokenHash)).toBe(false);
    expect(await db.findInviteTokenByHash(tokenHash)).toMatchObject({ consumed: false });
  });

  it("enforces expiry in the PostgreSQL atomic update predicate", async () => {
    const query = vi.fn().mockResolvedValue({ rowCount: 0, rows: [] });
    const adapter = new PostgresAdapter({ query } as any);

    expect(await adapter.consumeInviteToken("expired-invite-token")).toBe(false);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('"expiresAt" > NOW()'),
      expect.arrayContaining([expect.any(String), "expired-invite-token"]),
    );
  });

  it("returns true only when PostgreSQL atomically consumes a non-expired token", async () => {
    const query = vi.fn().mockResolvedValue({ rowCount: 1, rows: [] });
    const adapter = new PostgresAdapter({ query } as any);

    expect(await adapter.consumeInviteToken("valid-invite-token")).toBe(true);
    expect(query.mock.calls[0][0]).toContain('"expiresAt" > NOW()');
  });
});
