import { describe, expect, it } from "vitest";
import { Route } from "./verify-email";

describe("verify-email route token parsing", () => {
  const validateSearch = Route.options.validateSearch as (search: Record<string, unknown>) => {
    token: string;
  };

  it("retains a valid string token for the explicit verification action", () => {
    expect(validateSearch({ token: "fake-verification-token" })).toEqual({
      token: "fake-verification-token",
    });
  });

  it("accepts tokens up to the backend maximum length", () => {
    expect(validateSearch({ token: "a".repeat(256) }).token).toHaveLength(256);
  });

  it.each([{}, { token: undefined }, { token: 123 }, { token: ["unexpected"] }, { token: null }])(
    "rejects missing or non-string token input: %o",
    (search) => {
      expect(validateSearch(search)).toEqual({ token: "" });
    },
  );
});
