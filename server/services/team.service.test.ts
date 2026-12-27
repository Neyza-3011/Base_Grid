import { describe, expect, it, vi } from "vitest";
import { TeamService } from "./team.service";
import { ConflictError } from "../errors";

function makeDb(createError: unknown) {
  return {
    findUserByEmail: vi.fn().mockResolvedValue(null),
    createTeamMemberWithInvite: vi.fn().mockRejectedValue(createError),
  };
}

describe("TeamService invite duplicate email conflicts", () => {
  it.each([
    new Error("Questa email è già registrata nel sistema."),
    Object.assign(new Error("duplicate key value violates unique constraint"), {
      code: "23505",
      constraint: "uq_users_email",
    }),
    Object.assign(new Error("duplicate key value violates unique constraint"), {
      code: "23505",
      constraint: "users_email_key",
    }),
  ])("converts duplicate-email persistence races to a 409 conflict", async (databaseError) => {
    const db = makeDb(databaseError);
    const service = new TeamService(db as any);

    await expect(
      service.inviteTeamMember("company-1", "Company 1", "owner-1", {
        email: "new.member@example.test",
        fullName: "New Member",
        role: "technician",
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    expect(db.createTeamMemberWithInvite).toHaveBeenCalledOnce();
  });

  it("propagates user-lookup database failures and never attempts invitation creation", async () => {
    const databaseError = new Error("user lookup connection lost");
    const db = makeDb(new Error("invitation creation must not run"));
    db.findUserByEmail.mockRejectedValue(databaseError);
    const service = new TeamService(db as any);

    await expect(
      service.inviteTeamMember("company-1", "Company 1", "owner-1", {
        email: "new.member@example.test", fullName: "New Member", role: "technician",
      }),
    ).rejects.toBe(databaseError);
    expect(db.createTeamMemberWithInvite).not.toHaveBeenCalled();
  });
  it("propagates unrelated persistence errors without misclassifying them as duplicate email", async () => {
    const databaseError = new Error("Database unavailable");
    const db = makeDb(databaseError);
    const service = new TeamService(db as any);

    await expect(
      service.inviteTeamMember("company-1", "Company 1", "owner-1", {
        email: "new.member@example.test",
        fullName: "New Member",
        role: "technician",
      }),
    ).rejects.toBe(databaseError);
  });
});
