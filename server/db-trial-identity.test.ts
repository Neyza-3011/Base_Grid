import { describe, expect, it } from "vitest";
import { DatabaseStore } from "./db";
import { ConflictError } from "./errors";
import { createCompanyVatTrialGrantKey } from "./company-trial-identity";

describe("in-memory adapter trial VAT claim integrity", () => {
  it("does not allow a stale concurrent claim to replace an already-claimed VAT identity", async () => {
    const store = Object.create(DatabaseStore.prototype) as any;
    store.companies = new Map([
      ["comp-atomic-vat", {
        id: "comp-atomic-vat",
        name: "Trial Company",
        vatNumber: "",
        trialGrantKey: "a".repeat(64),
        updatedAt: "2026-12-26T00:00:00.000Z",
      }],
    ]);

    const firstGrantKey = createCompanyVatTrialGrantKey("IT12345678901");
    const secondGrantKey = createCompanyVatTrialGrantKey("10987654321");
    await store.updateCompany("comp-atomic-vat", {
      vatNumber: "IT12345678901",
      trialGrantKey: firstGrantKey,
    });

    await expect(
      store.updateCompany("comp-atomic-vat", {
        vatNumber: "10987654321",
        trialGrantKey: secondGrantKey,
      }),
    ).rejects.toThrow(ConflictError);

    await expect(
      store.updateCompany("comp-atomic-vat", { vatNumber: "10987654321" }),
    ).rejects.toThrow(ConflictError);

    const persisted = await store.findCompanyById("comp-atomic-vat");
    expect(persisted?.trialGrantKey).toBe(firstGrantKey);
    expect(persisted?.vatNumber).toBe("IT12345678901");
  });
});
