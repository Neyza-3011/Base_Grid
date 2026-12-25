import { describe, expect, it } from "vitest";
import { buildProfileUpdatePayload } from "./profile-form";

describe("profile identity field normalization", () => {
  it("trims surrounding whitespace from name and email without changing case", () => {
    expect(
      buildProfileUpdatePayload({
        fullName: "  Mario Rossi  ",
        email: "  Mario@Example.it  ",
        phone: "  +39 333 123  ",
        newPassword: "",
        currentPassword: "",
      }),
    ).toEqual({
      full_name: "Mario Rossi",
      email: "Mario@Example.it",
      phone_number: "+39 333 123",
    });
  });
});
