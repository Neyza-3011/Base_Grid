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

  it("allows exactly one winner when two VAT claims race for the same in-memory company", async () => {
    const store = Object.create(DatabaseStore.prototype) as any;
    store.companies = new Map([
      ["comp-atomic-vat-race", {
        id: "comp-atomic-vat-race",
        name: "Trial Company",
        vatNumber: "",
        trialGrantKey: "legacy-unclaimed-key",
        updatedAt: "2026-12-27T00:00:00.000Z",
      }],
    ]);

    const claims = [
      { vatNumber: "IT12345678901", grantKey: createCompanyVatTrialGrantKey("IT12345678901") },
      { vatNumber: "10987654321", grantKey: createCompanyVatTrialGrantKey("10987654321") },
    ];
    const results = await Promise.allSettled(
      claims.map(({ vatNumber, grantKey }) =>
        store.updateCompany("comp-atomic-vat-race", { vatNumber, trialGrantKey: grantKey }),
      ),
    );

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    const persisted = await store.findCompanyById("comp-atomic-vat-race");
    const winner = claims.find((claim) => claim.grantKey === persisted?.trialGrantKey);
    expect(winner).toBeDefined();
    expect(persisted?.vatNumber).toBe(winner?.vatNumber);
    expect(persisted?.trialGrantKey).toBe(winner?.grantKey);
  });


  it("allows only one company to claim the same VAT grant key in the in-memory adapter", async () => {
    const store = Object.create(DatabaseStore.prototype) as any;
    store.companies = new Map([
      ["comp-vat-global-a", {
        id: "comp-vat-global-a",
        name: "Company A",
        vatNumber: "",
        trialGrantKey: "legacy-unclaimed-a",
        updatedAt: "2026-12-27T00:00:00.000Z",
      }],
      ["comp-vat-global-b", {
        id: "comp-vat-global-b",
        name: "Company B",
        vatNumber: "",
        trialGrantKey: "legacy-unclaimed-b",
        updatedAt: "2026-12-27T00:00:00.000Z",
      }],
    ]);

    const vatNumber = "IT12345678901";
    const grantKey = createCompanyVatTrialGrantKey(vatNumber);
    const outcomes = await Promise.allSettled([
      store.updateCompany("comp-vat-global-a", { vatNumber, trialGrantKey: grantKey }),
      store.updateCompany("comp-vat-global-b", { vatNumber, trialGrantKey: grantKey }),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.status === "rejected")).toHaveLength(1);
    expect((outcomes.find((outcome) => outcome.status === "rejected") as PromiseRejectedResult).reason)
      .toBeInstanceOf(ConflictError);

    const claimed = [...store.companies.values()].filter((company: any) => company.trialGrantKey === grantKey);
    expect(claimed).toHaveLength(1);
    expect(claimed[0].vatNumber).toBe(vatNumber);
  });

});