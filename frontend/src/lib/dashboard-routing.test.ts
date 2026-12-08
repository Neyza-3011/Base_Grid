import { describe, expect, it } from "vitest";
import { shouldCheckCompanySetup } from "./dashboard-routing";

describe("dashboard setup routing", () => {
  it("does not route the platform CEO through tenant onboarding", () => {
    expect(shouldCheckCompanySetup("ceo")).toBe(false);
  });

  it("keeps tenant onboarding required for ordinary company users", () => {
    expect(shouldCheckCompanySetup(null)).toBe(true);
    expect(shouldCheckCompanySetup(undefined)).toBe(true);
  });
});
