import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import request from "supertest";
import { createApp } from "./app";
import { db } from "./db";
import { tokenStore } from "./token-store";
import { config } from "./config";

describe("P0.4.4-H1 — Production Readiness & Liveness (/health vs /ready)", () => {
  const app = createApp();

  beforeEach(() => {
    // Reset availability to true before each test
    if (typeof db.setAvailability === "function") {
      db.setAvailability(true);
    }
    tokenStore.setAvailability(true);
  });

  afterEach(() => {
    if (typeof db.setAvailability === "function") {
      db.setAvailability(true);
    }
    tokenStore.setAvailability(true);
    vi.restoreAllMocks();
  });

  describe("1. /health (Liveness Probe)", () => {
    it("returns 200 OK when DB and Redis are available", async () => {
      const res = await request(app).get("/health");
      expect(res.status).toBe(200);
      expect(res.body.status).toBe("healthy");
      expect(res.body.service).toBe("BaseGrid Server-Authoritative Backend");
    });

    it("exposes the deployed commit SHA for release verification", async () => {
      const originalCommit = process.env.RENDER_GIT_COMMIT;
      process.env.RENDER_GIT_COMMIT = "test-commit-sha";
      try {
        const res = await request(app).get("/health");
        expect(res.status).toBe(200);
        expect(res.body.commit).toBe("test-commit-sha");
      } finally {
        if (originalCommit === undefined) delete process.env.RENDER_GIT_COMMIT;
        else process.env.RENDER_GIT_COMMIT = originalCommit;
      }
    });

    it("returns 200 OK even when DB is completely unavailable", async () => {
      if (typeof db.setAvailability === "function") {
        db.setAvailability(false);
      }
      const res = await request(app).get("/health");
      expect(res.status).toBe(200);
      expect(res.body.status).toBe("healthy");
    });

    it("returns 200 OK even when Redis/TokenStore is completely unavailable", async () => {
      tokenStore.setAvailability(false);
      const res = await request(app).get("/health");
      expect(res.status).toBe(200);
      expect(res.body.status).toBe("healthy");
    });

    it("returns 200 OK even when BOTH DB and Redis are down", async () => {
      if (typeof db.setAvailability === "function") {
        db.setAvailability(false);
      }
      tokenStore.setAvailability(false);
      const res = await request(app).get("/health");
      expect(res.status).toBe(200);
      expect(res.body.status).toBe("healthy");
    });

    it("includes required security headers on /health", async () => {
      const res = await request(app).get("/health");
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.headers["x-frame-options"]).toBe("DENY");
      expect(res.headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
      expect(res.headers["permissions-policy"]).toBeDefined();
      expect(res.headers["x-powered-by"]).toBeUndefined();
    });
  });

  describe("2. /ready (Readiness Probe)", () => {
    it("returns 200 with { status: 'ready' } when both PostgreSQL and Redis are available", async () => {
      const res = await request(app).get("/ready");
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ status: "ready" });
    });

    it("fails closed with 503 and { status: 'not_ready' } when DB ping fails", async () => {
      if (typeof db.setAvailability === "function") {
        db.setAvailability(false);
      }
      const res = await request(app).get("/ready");
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ status: "not_ready" });
    });

    it("fails closed with 503 and { status: 'not_ready' } when RateLimiter ping fails", async () => {
      const { rateLimiter } = await import("./rate-limiter");
      vi.spyOn(rateLimiter, "ping").mockResolvedValueOnce(false);
      const res = await request(app).get("/ready");
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ status: "not_ready" });
    });

    it("fails closed with 503 and { status: 'not_ready' } when RateLimiter ping throws an exception", async () => {
      const { rateLimiter } = await import("./rate-limiter");
      vi.spyOn(rateLimiter, "ping").mockRejectedValueOnce(new Error("RateLimiter connection lost"));
      const res = await request(app).get("/ready");
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ status: "not_ready" });
    });

    it("fails closed with 503 and { status: 'not_ready' } when DB ping throws an exception", async () => {
      vi.spyOn(db, "ping").mockRejectedValueOnce(new Error("FATAL: connection terminated unexpectedly"));
      const res = await request(app).get("/ready");
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ status: "not_ready" });
    });

    it("fails closed with 503 and { status: 'not_ready' } when Redis ping fails", async () => {
      tokenStore.setAvailability(false);
      const res = await request(app).get("/ready");
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ status: "not_ready" });
    });

    it("fails closed with 503 and { status: 'not_ready' } when Redis ping throws an exception", async () => {
      vi.spyOn(tokenStore, "ping").mockRejectedValueOnce(new Error("ECONNREFUSED 127.0.0.1:6379"));
      const res = await request(app).get("/ready");
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ status: "not_ready" });
    });

    it("fails closed with 503 when both DB and Redis are down", async () => {
      if (typeof db.setAvailability === "function") {
        db.setAvailability(false);
      }
      tokenStore.setAvailability(false);
      const res = await request(app).get("/ready");
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ status: "not_ready" });
    });

    it("includes required security headers on /ready", async () => {
      const res = await request(app).get("/ready");
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.headers["x-frame-options"]).toBe("DENY");
      expect(res.headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
      expect(res.headers["permissions-policy"]).toBeDefined();
      expect(res.headers["x-powered-by"]).toBeUndefined();
    });

    it("never leaks secrets, credentials, hostnames, passwords or internal errors in 503 responses", async () => {
      vi.spyOn(db, "ping").mockRejectedValueOnce(new Error("postgres://user:super_secret_password@db.internal:5432/proddb"));
      vi.spyOn(tokenStore, "ping").mockRejectedValueOnce(new Error("redis://:redis_secret_token@redis.internal:6379/0"));

      const res = await request(app).get("/ready");
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ status: "not_ready" });

      const text = JSON.stringify(res.body);
      expect(text).not.toContain("postgres");
      expect(text).not.toContain("super_secret_password");
      expect(text).not.toContain("redis");
      expect(text).not.toContain("redis_secret_token");
      expect(text).not.toContain("internal");
    });
  });

  describe("3. Production Environment Gate & Runtime Mode Isolation", () => {
    it("fails closed (503) in production if DATABASE_URL is missing", async () => {
      const originalMode = process.env.BASEGRID_RUNTIME_MODE;
      const originalDbUrl = config.DATABASE_URL;
      const originalRedisUrl = config.REDIS_URL;

      try {
        process.env.BASEGRID_RUNTIME_MODE = "production";
        (config as any).DATABASE_URL = "";
        (config as any).REDIS_URL = "redis://localhost:6379";

        const res = await request(app).get("/ready");
        expect(res.status).toBe(503);
        expect(res.body).toEqual({ status: "not_ready" });
      } finally {
        if (originalMode !== undefined) process.env.BASEGRID_RUNTIME_MODE = originalMode;
        else delete process.env.BASEGRID_RUNTIME_MODE;
        (config as any).DATABASE_URL = originalDbUrl;
        (config as any).REDIS_URL = originalRedisUrl;
      }
    });

    it("fails closed (503) in production if REDIS_URL is missing", async () => {
      const originalMode = process.env.BASEGRID_RUNTIME_MODE;
      const originalDbUrl = config.DATABASE_URL;
      const originalRedisUrl = config.REDIS_URL;

      try {
        process.env.BASEGRID_RUNTIME_MODE = "production";
        (config as any).DATABASE_URL = "postgres://user:pass@localhost:5432/db";
        (config as any).REDIS_URL = "";

        const res = await request(app).get("/ready");
        expect(res.status).toBe(503);
        expect(res.body).toEqual({ status: "not_ready" });
      } finally {
        if (originalMode !== undefined) process.env.BASEGRID_RUNTIME_MODE = originalMode;
        else delete process.env.BASEGRID_RUNTIME_MODE;
        (config as any).DATABASE_URL = originalDbUrl;
        (config as any).REDIS_URL = originalRedisUrl;
      }
    });

    it("does NOT enter production branch when BASEGRID_RUNTIME_MODE=ai-studio even with NODE_ENV=production and DB/Redis missing", async () => {
      const originalMode = process.env.BASEGRID_RUNTIME_MODE;
      const originalNodeEnv = process.env.NODE_ENV;
      const originalDbUrl = config.DATABASE_URL;
      const originalRedisUrl = config.REDIS_URL;

      try {
        process.env.BASEGRID_RUNTIME_MODE = "ai-studio";
        process.env.NODE_ENV = "production";
        (config as any).DATABASE_URL = "";
        (config as any).REDIS_URL = "";

        const res = await request(app).get("/ready");
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ status: "ready" });
      } finally {
        if (originalMode !== undefined) process.env.BASEGRID_RUNTIME_MODE = originalMode;
        else delete process.env.BASEGRID_RUNTIME_MODE;
        if (originalNodeEnv !== undefined) process.env.NODE_ENV = originalNodeEnv;
        else delete process.env.NODE_ENV;
        (config as any).DATABASE_URL = originalDbUrl;
        (config as any).REDIS_URL = originalRedisUrl;
      }
    });

    it("maintains existing behavior in development mode", async () => {
      const originalMode = process.env.BASEGRID_RUNTIME_MODE;
      const originalNodeEnv = process.env.NODE_ENV;
      const originalDbUrl = config.DATABASE_URL;
      const originalRedisUrl = config.REDIS_URL;

      try {
        delete process.env.BASEGRID_RUNTIME_MODE;
        process.env.NODE_ENV = "development";
        (config as any).DATABASE_URL = "";
        (config as any).REDIS_URL = "";

        const res = await request(app).get("/ready");
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ status: "ready" });
      } finally {
        if (originalMode !== undefined) process.env.BASEGRID_RUNTIME_MODE = originalMode;
        else delete process.env.BASEGRID_RUNTIME_MODE;
        if (originalNodeEnv !== undefined) process.env.NODE_ENV = originalNodeEnv;
        else delete process.env.NODE_ENV;
        (config as any).DATABASE_URL = originalDbUrl;
        (config as any).REDIS_URL = originalRedisUrl;
      }
    });
  });

  it("rejects JSON payloads above the configured 1 MB limit with a safe 413 response", async () => {
    const response = await request(app)
      .post("/api/v1/auth/login")
      .set("Content-Type", "application/json")
      .send({ padding: "x".repeat(1024 * 1024) });

    expect(response.status).toBe(413);
    expect(response.body).toEqual({ detail: "Payload troppo grande." });
    expect(JSON.stringify(response.body)).not.toMatch(/stack|node_modules|SyntaxError|entity\.too\.large/i);
  });


  it("rejects malformed JSON with a safe 400 response without exposing parser internals", async () => {
    const response = await request(app)
      .post("/api/v1/auth/login")
      .set("Content-Type", "application/json")
      .send('{"email":');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ detail: "Corpo JSON non valido." });
    expect(JSON.stringify(response.body)).not.toMatch(/stack|node_modules|SyntaxError|entity\.parse\.failed/i);
  });


  it("marks health and readiness probe responses as non-cacheable", async () => {
    for (const path of ["/health", "/ready"]) {
      const response = await request(app).get(path);
      expect(response.headers["cache-control"]).toContain("no-store");
      expect(response.headers["pragma"]).toBe("no-cache");
      expect(response.headers["expires"]).toBe("0");
    }
  });
});
