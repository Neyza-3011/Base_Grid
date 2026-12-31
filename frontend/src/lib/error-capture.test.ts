import { describe, expect, it } from "vitest";
import { describeError } from "./error-capture";

describe("SSR error description bounds", () => {
  it("includes a bounded cause chain without traversing beyond five errors", () => {
    let cause: Error = new Error("level-6");
    for (let level = 5; level >= 1; level -= 1) {
      const current = new Error(`level-${level}`);
      Object.defineProperty(current, "cause", { value: cause, configurable: true });
      cause = current;
    }

    const description = describeError(cause);

    expect(description).toContain("level-1");
    expect(description).toContain("level-5");
    expect(description).not.toContain("level-6");
    expect(description.match(/caused by:/g)).toHaveLength(4);
  });

  it("caps long stack descriptions to 8000 characters", () => {
    const error = new Error("x".repeat(12_000));
    expect(describeError(error)).toHaveLength(8000);
  });

  it("safely describes circular non-Error values without throwing", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(describeError(circular)).toBe("[object Object]");
  });
});
