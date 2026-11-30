import { describe, expect, it } from "vitest";
import { getDisposablePostgresTestUrl } from "./disposable-postgres-url";

describe("getDisposablePostgresTestUrl", () => {
  it("allows local PostgreSQL test databases only", () => {
    for (const url of [
      "postgres://postgres:test-password@localhost:5432/basegrid_test",
      "postgresql://postgres:test-password@127.0.0.1:5432/basegrid_migrator_test",
      "postgres://postgres:test-password@[::1]:5432/basegrid_test",
    ]) {
      expect(getDisposablePostgresTestUrl(url)).toBe(url);
    }
  });

  it("skips opt-in integration suites when no test database is configured", () => {
    expect(getDisposablePostgresTestUrl(undefined)).toBeUndefined();
    expect(getDisposablePostgresTestUrl("")).toBeUndefined();
  });

  it.each([
    "not-a-url",
    "https://localhost/basegrid_test",
    "postgres://user:pass@db.example.com:5432/basegrid_test",
    "postgres://user:pass@localhost:5432/production",
    "postgres://user:pass@localhost:5432/basegrid",
  ])("rejects unsafe or invalid target %s before a connection is opened", (url) => {
    expect(() => getDisposablePostgresTestUrl(url)).toThrow(/loopback PostgreSQL database.*ends with _test/i);
  });
});
