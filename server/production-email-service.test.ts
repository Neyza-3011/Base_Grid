import { afterEach, describe, expect, it, vi } from "vitest";
import { ProductionEmailService } from "./email-service";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function configureResend() {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("EMAIL_PROVIDER", "resend");
  vi.stubEnv("EMAIL_API_KEY", "re_test_key_only");
  vi.stubEnv("EMAIL_FROM", "BaseGrid <noreply@mail.basegrid.it>");
}

describe("ProductionEmailService Resend adapter", () => {
  it("sends a bounded payload with authorization and a token-derived idempotency key", async () => {
    configureResend();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: "email_test_123" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await new ProductionEmailService().sendEmail({
      to: "user@example.com",
      subject: "Reset password",
      text: "Use the reset link.",
      html: "<p>Use the reset link.</p>",
      type: "password_reset",
      token: "fake-reset-token",
    });

    expect(result).toEqual({ success: true, messageId: "email_test_123" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({
      Authorization: "Bearer re_test_key_only",
      "Content-Type": "application/json",
    });
    const headers = init.headers as Record<string, string>;
    expect(headers["Idempotency-Key"]).toMatch(/^password_reset-[a-f0-9]{64}$/);
    expect(headers["Idempotency-Key"]).not.toContain("fake-reset-token");
    expect(JSON.parse(String(init.body))).toMatchObject({
      from: "BaseGrid <noreply@mail.basegrid.it>",
      to: ["user@example.com"],
      subject: "Reset password",
    });
  });

  it("round-trips reserved characters in production verification tokens", async () => {
    configureResend();
    vi.stubEnv("FRONTEND_URL", "https://basegrid.it/");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: "email_verification_reserved_token_test" }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const token = "token+with&reserved=chars";

    await new ProductionEmailService().sendVerificationEmail(
      "user@example.com",
      token,
      "Test User",
    );

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const payload = JSON.parse(String(init.body));
    const textLink = String(payload.text)
      .split(/[\\r\\n]+/)
      .map((value: string) => value.trim())
      .find((value: string) => value.includes("/verify-email"));
    expect(textLink).toBeDefined();
    const parsed = new URL(textLink!);
    expect(parsed.origin).toBe("https://basegrid.it");
    expect(parsed.pathname).toBe("/verify-email");
    expect(parsed.searchParams.get("token")).toBe(token);
    expect(payload.html).toContain("token%2Bwith%26reserved%3Dchars");
  });

  it("builds the production verification URL on the configured frontend origin", async () => {
    configureResend();
    vi.stubEnv("FRONTEND_URL", "https://basegrid.it/");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: "email_verification_link_test" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await new ProductionEmailService().sendVerificationEmail(
      "user@example.com",
      "verify-token-123",
      "Test User",
    );

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const payload = JSON.parse(String(init.body));
    expect(payload.text).toContain("https://basegrid.it/verify-email?token=verify-token-123");
    expect(payload.html).toContain('href="https://basegrid.it/verify-email?token=verify-token-123"');
  });

  it("returns a provider status error when Resend rejects the request", async () => {
    configureResend();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
      }),
    );

    await expect(
      new ProductionEmailService().sendEmail({
        to: "user@example.com",
        subject: "Verification",
        text: "Verify",
        html: "<p>Verify</p>",
      }),
    ).resolves.toEqual({ success: false, error: "provider_error_429" });
  });
  it("builds a reset link on the configured frontend origin with a query token", async () => {
    configureResend();
    vi.stubEnv("FRONTEND_URL", "https://basegrid.it/");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: "email_reset_link_test" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await new ProductionEmailService().sendPasswordResetEmail(
      "user@example.com",
      "reset-token-123",
      "Test User",
    );

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const payload = JSON.parse(String(init.body));
    const links = String(payload.text).split(/[\r\n]+/).map((value: string) => value.trim());
    const resetLink = links.find((value: string) => value.includes("/reset-password"));
    expect(resetLink).toBe("https://basegrid.it/reset-password?token=reset-token-123");
    expect(payload.html).toContain('href="https://basegrid.it/reset-password?token=reset-token-123"');
  });


});
