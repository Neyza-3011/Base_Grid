import { afterEach, describe, expect, it, vi } from "vitest";
import { activateTeamMember, deactivateTeamMember, updateTeamMember } from "./team";

const originalFetch = globalThis.fetch;
const member = {
  id: "member/with?reserved",
  fullName: "Test Member",
  email: "member@example.test",
  role: "technician",
  phoneNumber: "",
  isActive: true,
  provider: "local",
  emailConfirmed: true,
  createdAt: "2026-12-24T10:00:00.000Z",
};

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe("team member API path encoding", () => {
  it("encodes reserved characters when updating a member", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => member,
    } as Response);

    await updateTeamMember(member.id, { fullName: "Test Member" });

    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/v1/users/team/member%2Fwith%3Freserved",
      expect.objectContaining({ method: "PUT", credentials: "include" }),
    );
  });

  it("encodes reserved characters when activating a member", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => member,
    } as Response);

    await activateTeamMember(member.id);

    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/v1/users/team/member%2Fwith%3Freserved/activate",
      expect.objectContaining({ method: "POST", credentials: "include" }),
    );
  });

  it("encodes reserved characters when deactivating a member", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => member,
    } as Response);

    await deactivateTeamMember(member.id);

    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/v1/users/team/member%2Fwith%3Freserved/deactivate",
      expect.objectContaining({ method: "POST", credentials: "include" }),
    );
  });
});

describe("team invitation token encoding", () => {
  it("encodes reserved characters in the invite token query value", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        valid: true,
        email: "member@example.test",
        fullName: "Test Member",
        role: "technician",
        companyName: "Test Company",
        expiresAt: "2026-12-25T10:00:00.000Z",
      }),
    } as Response);

    const { fetchInviteInfo } = await import("./team");
    await fetchInviteInfo("token/with?reserved&value");

    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/v1/auth/invite?token=token%2Fwith%3Freserved%26value",
      expect.objectContaining({ headers: { Accept: "application/json" } }),
    );
  });
});

describe("team API successful response validation", () => {
  it("rejects malformed team member payloads", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [{ id: "member-1", fullName: "" }],
    } as Response);
    const { fetchTeamMembers } = await import("./team");
    await expect(fetchTeamMembers()).rejects.toThrow("Risposta non valida dal server del team.");
  });

  it("rejects an invite response without a non-empty token", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({ member, inviteToken: " " }),
    } as Response);
    const { createTeamMember } = await import("./team");
    await expect(
      createTeamMember({
        email: member.email,
        fullName: member.fullName,
        role: "technician" as never,
      }),
    ).rejects.toThrow("Risposta non valida durante la creazione dell'invito.");
  });
});

describe("team member API role validation", () => {
  it("rejects a successful response with an unsupported role", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ...member, role: "unknown-role" }),
    } as Response);

    await expect(updateTeamMember(member.id, { fullName: "Test Member" })).rejects.toThrow(
      "Risposta non valida dal server del team.",
    );
  });
});

describe("team invitation response contract", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it.each([
    { role: "unknown-role" },
    { role: "superadmin" },
    { email: " " },
    { fullName: "" },
    { companyName: " " },
  ])("rejects invalid invite metadata (%o)", async (overrides) => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        valid: true,
        email: "member@example.test",
        fullName: "Test Member",
        role: "technician",
        companyName: "Test Company",
        expiresAt: "2026-12-31T10:00:00.000Z",
        ...overrides,
      }),
    } as Response);

    const { fetchInviteInfo } = await import("./team");
    await expect(fetchInviteInfo("invite-token")).rejects.toThrow(
      "Risposta non valida per l'invito.",
    );
  });
});

describe("team mutation runtime input validation", () => {
  it.each([
    { email: " ", fullName: "Test Member", role: "technician" },
    { email: "not-an-email", fullName: "Test Member", role: "technician" },
    { email: "member@example.test", fullName: " ", role: "technician" },
    { email: "member@example.test", fullName: "Test Member", role: "superadmin" },
    { email: "member@example.test", fullName: "Test Member", role: "technician", phoneNumber: 123 },
  ])(
    "rejects malformed create input before calling the API (%o)",
    async (input) => {
    globalThis.fetch = vi.fn();
    const { createTeamMember } = await import("./team");
    await expect(createTeamMember(input as never)).rejects.toThrow(
      "Dati del membro del team non validi.",
    );
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it.each([
    [" ", { fullName: "Test Member" }],
    ["member-1", { role: "superadmin" }],
    ["member-1", { fullName: " " }],
    ["member-1", { phoneNumber: 123 }],
  ])("rejects malformed update input before calling the API (%s, %o)", async (id, input) => {
    globalThis.fetch = vi.fn();
    await expect(updateTeamMember(id as string, input as never)).rejects.toThrow();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
