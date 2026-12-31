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
  
  it("URL-encodes verification and reset tokens before placing them in query strings", async () => {
    const service = new DevEmailService();
    const token = "token&next=https://attacker.example/path?x=1";

    await service.sendVerificationEmail("user@example.com", token);
    const verificationEmail = service.getLastEmail();
    expect(verificationEmail?.html).toContain("token=token%26next%3Dhttps%3A%2F%2Fattacker.example%2Fpath%3Fx%3D1");
    expect(verificationEmail?.html).not.toContain("token=token&next=");

    await service.sendPasswordResetEmail("user@example.com", token);
    const resetEmail = service.getLastEmail();
    expect(resetEmail?.html).toContain("token=token%26next%3Dhttps%3A%2F%2Fattacker.example%2Fpath%3Fx%3D1");
    expect(resetEmail?.html).not.toContain("token=token&next=");
  });

});
