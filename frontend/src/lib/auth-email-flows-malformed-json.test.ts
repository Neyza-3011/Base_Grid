import { afterEach, describe, expect, it, vi } from "vitest";
import { requestPasswordReset, resetPassword, resendVerificationEmail, verifyEmail } from "./auth";

function stubMalformedJsonResponse(ok: boolean) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok,
    json: vi.fn().mockRejectedValue(new SyntaxError("upstream parser detail")),
  } as unknown as Response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("authentication email flows with malformed JSON responses", () => {
  it("uses a safe verification fallback for a non-JSON error response", async () => {
    stubMalformedJsonResponse(false);
    await expect(verifyEmail("token")).resolves.toEqual({
      success: false,
      error: "Token di verifica non valido o scaduto.",
    });
  });

  it("uses a safe resend fallback for a non-JSON error response", async () => {
    stubMalformedJsonResponse(false);
    await expect(resendVerificationEmail("user@example.com")).resolves.toEqual({
      success: false,
      message: "",
      error: "Impossibile inviare l'email di verifica.",
    });
  });

  it("does not turn a non-JSON password-reset error into a success", async () => {
    stubMalformedJsonResponse(false);
    await expect(requestPasswordReset("user@example.com")).resolves.toEqual({
      success: false,
      message: "",
      error: "Impossibile elaborare la richiesta.",
    });
  });

  it("uses a safe fallback when reset succeeds but returns no JSON body", async () => {
    stubMalformedJsonResponse(true);
    await expect(resetPassword("token", "NewPassword123!")).resolves.toEqual({
      success: true,
      message: "Password reimpostata con successo.",
    });
  });
});
