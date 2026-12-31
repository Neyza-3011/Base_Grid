import { describe, expect, it, vi } from "vitest";
import { verifyGoogleIdToken } from "./security";

function mockGoogleClient(payload: Record<string, unknown>) {
  return {
    verifyIdToken: vi.fn().mockResolvedValue({
      getPayload: () => payload,
    }),
  } as any;
}

const validClaims = {
  iss: "https://accounts.google.com",
  aud: "basegrid-web-client",
  email: "contractor@example.com",
  email_verified: true,
  sub: "google-subject-123",
  name: "Contractor",
};

describe("Google ID token subject claim", () => {
  it.each([undefined, null, "", "   "])("rejects a missing or blank subject (%s)", async (sub) => {
    const client = mockGoogleClient({ ...validClaims, sub });
    await expect(
      verifyGoogleIdToken("signed-token", "basegrid-web-client", client),
    ).rejects.toThrow("Identificativo utente Google assente o non valido.");
  });

  it("returns the stable subject for a valid verified identity", async () => {
    const client = mockGoogleClient(validClaims);
    await expect(
      verifyGoogleIdToken("signed-token", "basegrid-web-client", client),
    ).resolves.toEqual({
      email: "contractor@example.com",
      fullName: "Contractor",
      sub: "google-subject-123",
    });
    expect(client.verifyIdToken).toHaveBeenCalledWith({
      idToken: "signed-token",
      audience: "basegrid-web-client",
    });
  });
});
