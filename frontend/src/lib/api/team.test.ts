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
