import { describe, expect, it } from "vitest";
import { createCompanyVatTrialGrantKey } from "./company-trial-identity";

describe("company VAT trial grant identity", () => {
  it("derives different grant keys for different VAT identities", () => {
    expect(createCompanyVatTrialGrantKey("IT12345678901")).not.toBe(
      createCompanyVatTrialGrantKey("IT12345678902"),
    );
  });

  it("normalizes Italian VAT formatting before deriving the grant key", () => {
    expect(createCompanyVatTrialGrantKey("IT 123.456.78901")).toBe(
      createCompanyVatTrialGrantKey("it12345678901"),
    );
    expect(createCompanyVatTrialGrantKey("12345678901")).toBe(
      createCompanyVatTrialGrantKey("IT 12345678901"),
    );
  });

  it("stores only a hashed VAT identity in the grant key", () => {
    const key = createCompanyVatTrialGrantKey("IT12345678901");
    expect(key).toMatch(/^vat:[a-f0-9]{64}$/);
    expect(key).not.toContain("12345678901");
  });

  it("rejects malformed VAT identities", () => {
    expect(() => createCompanyVatTrialGrantKey("")).toThrow();
    expect(() => createCompanyVatTrialGrantKey("12345")).toThrow();
    expect(() => createCompanyVatTrialGrantKey("IT123456789012")).toThrow();
  });
});
