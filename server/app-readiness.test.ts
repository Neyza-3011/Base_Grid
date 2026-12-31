import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "./app";
import { db } from "./db";
import { tokenStore } from "./token-store";
import { rateLimiter } from "./rate-limiter";

const TEST_JWT_SECRET = "test-cryptographic-jwt-secret-key-must-be-32-chars-long-secure!";

describe("application readiness dependency checks", () => {
  const previousRuntimeMode = process.env.BASEGRID_RUNTIME_MODE;
  const previousJwtSecret = process.env.JWT_SECRET;

  beforeEach(() => {
    process.env.BASEGRID_RUNTIME_MODE = "test";
    process.env.JWT_SECRET = TEST_JWT_SECRET;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (previousRuntimeMode === undefined) delete process.env.BASEGRID_RUNTIME_MODE;
    else process.env.BASEGRID_RUNTIME_MODE = previousRuntimeMode;
    if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousJwtSecret;
  });

  function mockDependencies(dbReady = true, redisReady = true, limiterReady = true) {
    vi.spyOn(db, "ping").mockResolvedValue(dbReady);
    vi.spyOn(tokenStore, "ping").mockResolvedValue(redisReady);
    vi.spyOn(rateLimiter, "ping").mockResolvedValue(limiterReady);
  }

  it("reports ready only when PostgreSQL, Redis, and the distributed limiter are healthy", async () => {
    mockDependencies();

    const response = await request(createApp()).get("/ready");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ready" });
    expect(db.ping).toHaveBeenCalledWith(2000);
    expect(tokenStore.ping).toHaveBeenCalledWith(2000);
    expect(rateLimiter.ping).toHaveBeenCalledWith(2000);
  });

  it.each([
    ["PostgreSQL", false, true, true],
    ["Redis", true, false, true],
    ["distributed rate limiter", true, true, false],
  ] as const)(
    "fails closed with 503 when %s is unavailable",
    async (_dependency, dbReady, redisReady, limiterReady) => {
      mockDependencies(dbReady, redisReady, limiterReady);

      const response = await request(createApp()).get("/ready");

      expect(response.status).toBe(503);
      expect(response.body).toEqual({ status: "not_ready" });
    },
  );

  it("fails closed when a dependency health check throws", async () => {
    vi.spyOn(db, "ping").mockRejectedValue(new Error("private database detail"));
    vi.spyOn(tokenStore, "ping").mockResolvedValue(true);
    vi.spyOn(rateLimiter, "ping").mockResolvedValue(true);

    const response = await request(createApp()).get("/ready");

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ status: "not_ready" });
    expect(JSON.stringify(response.body)).not.toMatch(/private database detail|stack|postgres/i);
  });
});
