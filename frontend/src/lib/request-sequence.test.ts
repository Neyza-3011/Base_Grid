import { describe, expect, it } from "vitest";
import { RequestSequence } from "./request-sequence";

describe("RequestSequence", () => {
  it("only accepts results from the most recent request", () => {
    const sequence = new RequestSequence();
    const firstRequest = sequence.begin();
    const secondRequest = sequence.begin();

    expect(sequence.isCurrent(firstRequest)).toBe(false);
    expect(sequence.isCurrent(secondRequest)).toBe(true);
  });

  it("invalidates pending results when a request owner is cleaned up", () => {
    const sequence = new RequestSequence();
    const request = sequence.begin();

    sequence.invalidate();

    expect(sequence.isCurrent(request)).toBe(false);
  });
});
