import { describe, expect, it } from "vitest";
import { DevEmailService, escapeHtml } from "./email-service";

describe("transactional email HTML safety", () => {
  it("escapes all HTML metacharacters", () => {
    expect(escapeHtml("&<>\"'")).toBe("&amp;&lt;&gt;&quot;&#39;");
  });

  it("escapes an untrusted display name in verification email HTML", async () => {
    const service = new DevEmailService();
    const hostileName = '<img src=x onerror="alert(1)">';

    await service.sendVerificationEmail("user@example.com", "fake-token", hostileName);

    const email = service.getLastEmail();
    expect(email?.html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(email?.html).not.toContain(hostileName);
  });

  it("escapes an untrusted display name in password-reset email HTML", async () => {
    const service = new DevEmailService();
    const hostileName = "<script>alert(1)</script>";

    await service.sendPasswordResetEmail("user@example.com", "fake-token", hostileName);

    const email = service.getLastEmail();
    expect(email?.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(email?.html).not.toContain(hostileName);
  });
});
