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

describe("Resend provider failure handling", () => {
  it("returns a generic network error without exposing provider exception details", async () => {
    configureResend();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("authorization bearer secret from upstream")),
    );

    await expect(
      new ProductionEmailService().sendEmail({
        to: "user@example.com",
        subject: "Verification",
        text: "Verify",
        html: "<p>Verify</p>",
      }),
    ).resolves.toEqual({ success: false, error: "provider_network_error" });
  });

  it("maps provider aborts to a generic timeout error", async () => {
    configureResend();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new DOMException("sensitive timeout details", "AbortError")),
    );

    await expect(
      new ProductionEmailService().sendEmail({
        to: "user@example.com",
        subject: "Reset password",
        text: "Reset",
        html: "<p>Reset</p>",
      }),
    ).resolves.toEqual({ success: false, error: "provider_timeout" });
  });
});
