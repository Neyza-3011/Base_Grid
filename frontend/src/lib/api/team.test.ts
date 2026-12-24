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
  it.each([
    ["update", updateTeamMember, "PUT", "/api/v1/users/team/member%2Fwith%3Freserved"],
    ["activate", activateTeamMember, "POST", "/api/v1/users/team/member%2Fwith%3Freserved/activate"],
    ["deactivate", deactivateTeamMember, "POST", "/api/v1/users/team/member%2Fwith%3Freserved/deactivate"],
  ])("encodes reserved characters in %s member IDs", async (_name, operation, method, url) => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => member,
    } as Response);

    if (operation === updateTeamMember) {
      await updateTeamMember(member.id, { fullName: "Test Member" });
    } else {
      await operation(member.id);
    }

    expect(globalThis.fetch).toHaveBeenCalledWith(
      url,
      expect.objectContaining({ method, credentials: "include" }),
    );
  });
});
