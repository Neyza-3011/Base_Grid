import { describe, expect, it } from "vitest";
import { Route } from "./reset-password";

describe("reset-password route token parsing", () => {
  const validateSearch = Route.options.validateSearch as (
    search: Record<string, unknown>,
  ) => { token: string };

  it("retains a valid string token for the reset form", () => {
    expect(validateSearch({ token: "fake-reset-token" })).toEqual({
      token: "fake-reset-token",
    });
  });

  it.each([{}, { token: undefined }, { token: 123 }, { token: ["unexpected"] }, { token: null }])(
    "rejects missing or non-string reset token input: %o",
    (search) => {
      expect(validateSearch(search)).toEqual({ token: "" });
    },
  );
});
