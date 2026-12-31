import { afterEach, describe, expect, it, vi } from "vitest";
import { requestPasswordReset, resetPassword, resendVerificationEmail, verifyEmail } from "./auth";

function stubFetch(ok: boolean, body: unknown) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok,
    json: async () => body,
  } as unknown as Response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("authentication email-flow API clients", () => {
  it("posts a verification token to the verification endpoint", async () => {
    const fetchMock = stubFetch(true, { message: "verified" });
    await expect(verifyEmail("fake-verification-token")).resolves.toMatchObject({
      success: true,
      message: "verified",
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/auth/verify-email",
      expect.objectContaining({
        method: "POST",
        credentials: "include",
        body: JSON.stringify({ token: "fake-verification-token" }),
      }),
    );
  });

  it("returns a safe fallback when verification fails with a non-string detail", async () => {
    stubFetch(false, { detail: { internal: "unexpected object" } });
    await expect(verifyEmail("fake-token")).resolves.toMatchObject({
      success: false,
      error: "Token di verifica non valido o scaduto.",
    });
  });

  it("posts the email address to the resend endpoint", async () => {
    const fetchMock = stubFetch(true, { message: "queued" });
    await expect(resendVerificationEmail("user@example.com")).resolves.toMatchObject({
      success: true,
      message: "queued",
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/auth/resend-verification",
      expect.objectContaining({
        method: "POST",
        credentials: "include",
        body: JSON.stringify({ email: "user@example.com" }),
      }),
    );
  });

  it("posts a password recovery request without exposing account state in the client contract", async () => {
    const fetchMock = stubFetch(true, {
      message: "If the account exists, instructions were sent.",
    });
    await expect(requestPasswordReset("user@example.com")).resolves.toMatchObject({
      success: true,
      message: "If the account exists, instructions were sent.",
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/auth/forgot-password",
      expect.objectContaining({
        method: "POST",
        credentials: "include",
        body: JSON.stringify({ email: "user@example.com" }),
      }),
    );
  });

  it("posts the new password and reset token to the reset endpoint", async () => {
    const fetchMock = stubFetch(true, { message: "password changed" });
    await expect(resetPassword("fake-reset-token", "NewPassword123!")).resolves.toMatchObject({
      success: true,
      message: "password changed",
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/auth/reset-password",
      expect.objectContaining({
        method: "POST",
        credentials: "include",
        body: JSON.stringify({
          token: "fake-reset-token",
          new_password: "NewPassword123!",
        }),
      }),
    );
  });

  it("returns the backend error for a rejected reset request", async () => {
    stubFetch(false, { detail: "Token scaduto." });
    await expect(resetPassword("expired-token", "NewPassword123!")).resolves.toMatchObject({
      success: false,
      error: "Token scaduto.",
    });
  });

  it("uses a safe fallback when a failed email-flow response has a non-string detail", async () => {
    stubFetch(false, { detail: { internal: "sensitive upstream object" } });
    await expect(resetPassword("expired-token", "NewPassword123!")).resolves.toMatchObject({
      success: false,
      error: "Impossibile reimpostare la password.",
    });
  });

  it("uses a safe fallback when a successful email-flow response has a non-string message", async () => {
    stubFetch(true, { message: { debug: "unexpected object" } });
    await expect(requestPasswordReset("user@example.com")).resolves.toMatchObject({
      success: true,
      message: "Istruzioni di recupero password inviate.",
    });
  });

  it("normalizes a null email-flow response to the documented fallback", async () => {
    stubFetch(false, null);
    await expect(resendVerificationEmail("user@example.com")).resolves.toMatchObject({
      success: false,
      message: "",
      error: "Impossibile inviare l'email di verifica.",
    });
  });
});
