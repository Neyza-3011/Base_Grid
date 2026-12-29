import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import request from "supertest";
import { createApp } from "./app";
import { createSecurityHeadersMiddleware } from "./middleware/security-headers";
import express from "express";
import { config } from "./config";

// Mock assertValidJwtSecret and getJwtSecret so createApp can initialize cleanly in tests
vi.mock("./security", async (importOriginal) => {
  const actual = await importOriginal<any>();
  return {
    ...actual,
    assertValidJwtSecret: vi.fn(),
    getJwtSecret: vi.fn(() => "test-jwt-secret-at-least-32-chars-long"),
  };
});

describe("P0.4.4-G — HTTP Security Hardening", () => {
  const originalEnv = process.env.NODE_ENV;
  const originalRuntimeMode = process.env.BASEGRID_RUNTIME_MODE;

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
    if (originalRuntimeMode === undefined) delete process.env.BASEGRID_RUNTIME_MODE;
    else process.env.BASEGRID_RUNTIME_MODE = originalRuntimeMode;
  });

  it("does not reflect an untrusted Origin in production CORS responses", async () => {
    const originalOrigins = config.CORS_ORIGINS;
    const originalMode = process.env.BASEGRID_RUNTIME_MODE;
    const originalNodeEnv = process.env.NODE_ENV;
    config.CORS_ORIGINS = ["https://app.example.test"];
    process.env.BASEGRID_RUNTIME_MODE = "production";
    process.env.NODE_ENV = "production";
    try {
      const app = createApp();
      const allowed = await request(app).get("/health").set("Origin", "https://app.example.test");
      expect(allowed.headers["access-control-allow-origin"]).toBe("https://app.example.test");
      expect(allowed.headers["access-control-allow-credentials"]).toBe("true");

      const denied = await request(app).get("/health").set("Origin", "https://attacker.example");
      expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
      // Credentials alone do not authorize a browser origin; allow-origin must be absent.
      expect(denied.headers["access-control-allow-credentials"]).toBe("true");
    } finally {
      config.CORS_ORIGINS = originalOrigins;
      if (originalMode === undefined) delete process.env.BASEGRID_RUNTIME_MODE;
      else process.env.BASEGRID_RUNTIME_MODE = originalMode;
      if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = originalNodeEnv;
    }
  });
  it("varies production CORS responses by Origin to prevent cache cross-contamination", async () => {
    const originalOrigins = config.CORS_ORIGINS;
    const originalMode = process.env.BASEGRID_RUNTIME_MODE;
    const originalNodeEnv = process.env.NODE_ENV;
    config.CORS_ORIGINS = ["https://app.example.test"];
    process.env.BASEGRID_RUNTIME_MODE = "production";
    process.env.NODE_ENV = "production";
    try {
      const response = await request(createApp()).get("/health").set("Origin", "https://app.example.test");
      expect(response.headers.vary?.toLowerCase().split(/,\s*/)).toContain("origin");
    } finally {
      config.CORS_ORIGINS = originalOrigins;
      if (originalMode === undefined) delete process.env.BASEGRID_RUNTIME_MODE;
      else process.env.BASEGRID_RUNTIME_MODE = originalMode;
      if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = originalNodeEnv;
    }
  });
  it("does not authorize an untrusted Origin during credentialed API preflight", async () => {
    const originalOrigins = config.CORS_ORIGINS;
    const originalMode = process.env.BASEGRID_RUNTIME_MODE;
    const originalNodeEnv = process.env.NODE_ENV;
    config.CORS_ORIGINS = ["https://app.example.test"];
    process.env.BASEGRID_RUNTIME_MODE = "production";
    process.env.NODE_ENV = "production";
    try {
      const response = await request(createApp())
        .options("/api/v1/customers")
        .set("Origin", "https://attacker.example")
        .set("Access-Control-Request-Method", "POST")
        .set("Access-Control-Request-Headers", "content-type,x-csrf-token");
      expect(response.headers["access-control-allow-origin"]).toBeUndefined();
    } finally {
      config.CORS_ORIGINS = originalOrigins;
      if (originalMode === undefined) delete process.env.BASEGRID_RUNTIME_MODE;
      else process.env.BASEGRID_RUNTIME_MODE = originalMode;
      if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = originalNodeEnv;
    }
  });
  it("allows credentialed API preflight from a configured production origin", async () => {
    const originalOrigins = config.CORS_ORIGINS;
    const originalMode = process.env.BASEGRID_RUNTIME_MODE;
    const originalNodeEnv = process.env.NODE_ENV;
    config.CORS_ORIGINS = ["https://app.example.test"];
    process.env.BASEGRID_RUNTIME_MODE = "production";
    process.env.NODE_ENV = "production";
    try {
      const response = await request(createApp())
        .options("/api/v1/customers")
        .set("Origin", "https://app.example.test")
        .set("Access-Control-Request-Method", "POST")
        .set("Access-Control-Request-Headers", "content-type,x-csrf-token");

      expect(response.headers["access-control-allow-origin"]).toBe("https://app.example.test");
      expect(response.headers["access-control-allow-credentials"]).toBe("true");
      expect(response.headers["access-control-allow-methods"]).toContain("POST");
      expect(response.headers["access-control-allow-headers"]?.toLowerCase()).toContain("x-csrf-token");
    } finally {
      config.CORS_ORIGINS = originalOrigins;
      if (originalMode === undefined) delete process.env.BASEGRID_RUNTIME_MODE;
      else process.env.BASEGRID_RUNTIME_MODE = originalMode;
      if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = originalNodeEnv;
    }
  });

  describe("Unit: Security Headers Middleware", () => {

    it.each(["/health", "/ready"])(
      "prevents caching dynamic probe response %s",
      async (probePath) => {
        const app = express();
        app.use(createSecurityHeadersMiddleware({ isProduction: false }));
        app.get(probePath, (_req, res) => res.json({ status: "probe" }));

        const res = await request(app).get(probePath);

        expect(res.status).toBe(200);
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(res.headers["pragma"]).toBe("no-cache");
        expect(res.headers["expires"]).toBe("0");
      },
    );

    it("sets baseline security headers in development environment without HSTS", async () => {
      const app = express();
      app.use(createSecurityHeadersMiddleware({ isProduction: false }));
      app.get("/test", (_req, res) => res.json({ ok: true }));

      const res = await request(app).get("/test");

      expect(res.status).toBe(200);
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.headers["x-frame-options"]).toBe("DENY");
      expect(res.headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
      expect(res.headers["permissions-policy"]).toBe("camera=(), microphone=(), geolocation=(), payment=(), usb=()");
      expect(res.headers["strict-transport-security"]).toBeUndefined();
    });

    it("sets Strict-Transport-Security in production environment with max-age and includeSubDomains", async () => {
      const app = express();
      app.use(createSecurityHeadersMiddleware({ isProduction: true }));
      app.get("/test", (_req, res) => res.json({ ok: true }));

      const res = await request(app).get("/test");

      expect(res.status).toBe(200);
      expect(res.headers["strict-transport-security"]).toBe("max-age=31536000; includeSubDomains");
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.headers["x-frame-options"]).toBe("DENY");
    });
  });

  describe("Integration: Express Application API & Health Headers", () => {
    it("ensures API responses contain all required security headers (development/test mode)", async () => {
      process.env.NODE_ENV = "test";
      const app = createApp();

      // Test against an existing unauthenticated API endpoint
      const res = await request(app).get("/api/v1/auth/csrf-token");

      expect(res.status).toBe(200);
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.headers["x-frame-options"]).toBe("DENY");
      expect(res.headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
      expect(res.headers["permissions-policy"]).toBe("camera=(), microphone=(), geolocation=(), payment=(), usb=()");
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(res.headers["pragma"]).toBe("no-cache");
      expect(res.headers["expires"]).toBe("0");
      // HSTS must not be set in development / test
      expect(res.headers["strict-transport-security"]).toBeUndefined();
      // X-Powered-By must be removed
      expect(res.headers["x-powered-by"]).toBeUndefined();
    });

    it("rejects JSON API bodies above the configured 1 MB parser limit", async () => {
      process.env.NODE_ENV = "test";
      const app = createApp();

      const res = await request(app)
        .post("/api/v1/auth/google")
        .send({ credential: "x".repeat(1_100_000) });

      expect(res.status).toBe(413);
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.headers["x-frame-options"]).toBe("DENY");
      expect(res.headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
      expect(res.headers["x-powered-by"]).toBeUndefined();
    });

    it("ensures /health responds normally and includes security headers without HSTS in development", async () => {
      process.env.NODE_ENV = "development";
      const app = createApp();

      const res = await request(app).get("/health");

      expect(res.status).toBe(200);
      expect(res.body).toEqual(
        expect.objectContaining({
          status: "healthy",
          service: "BaseGrid Server-Authoritative Backend",
        })
      );
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.headers["x-frame-options"]).toBe("DENY");
      expect(res.headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
      expect(res.headers["permissions-policy"]).toBe("camera=(), microphone=(), geolocation=(), payment=(), usb=()");
      expect(res.headers["strict-transport-security"]).toBeUndefined();
    });

    it("ensures HSTS is present in production environment for API and health endpoints", async () => {
      // Test production HSTS headers without switching the rate limiter into production mode,
      // which correctly fails closed when the test process has no Redis service.
      process.env.BASEGRID_RUNTIME_MODE = "test";
      process.env.NODE_ENV = "production";
      const app = createApp();

      const resHealth = await request(app).get("/health");
      expect(resHealth.status).toBe(200);
      expect(resHealth.headers["strict-transport-security"]).toBe("max-age=31536000; includeSubDomains");
      expect(resHealth.headers["x-content-type-options"]).toBe("nosniff");
      expect(resHealth.headers["x-frame-options"]).toBe("DENY");

      const resApi = await request(app).get("/api/v1/auth/csrf-token");
      expect(resApi.status).toBe(200);
      expect(resApi.headers["strict-transport-security"]).toBe("max-age=31536000; includeSubDomains");
    });

    it("ensures existing API routes continue to function normally with tenant isolation & auth guards", async () => {
      process.env.NODE_ENV = "test";
      const app = createApp();

      // Protected route returns 401 unauthenticated with security headers intact
      const res = await request(app).get("/api/v1/reports");
      expect(res.status).toBe(401);
      expect(res.body).toHaveProperty("detail");
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.headers["x-frame-options"]).toBe("DENY");
      expect(res.headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
      expect(res.headers["permissions-policy"]).toBe("camera=(), microphone=(), geolocation=(), payment=(), usb=()");
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(res.headers["pragma"]).toBe("no-cache");
      expect(res.headers["expires"]).toBe("0");
    });

    it("ensures 404 unhandled API endpoints include security headers", async () => {
      process.env.NODE_ENV = "test";
      const app = createApp();

      const res = await request(app).get("/api/v1/non-existent-endpoint");
      expect(res.status).toBe(404);
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.headers["x-frame-options"]).toBe("DENY");
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(res.headers["pragma"]).toBe("no-cache");
      expect(res.headers["expires"]).toBe("0");
    });
  });

    it("does not apply API no-store caching headers to ordinary non-API pages", async () => {
      const app = express();
      app.use(createSecurityHeadersMiddleware({ isProduction: false }));
      app.get("/public-page", (_req, res) => res.send("public"));

      const response = await request(app).get("/public-page");

      expect(response.status).toBe(200);
      expect(response.headers["cache-control"]).toBeUndefined();
      expect(response.headers.pragma).toBeUndefined();
      expect(response.headers.expires).toBeUndefined();
    });
});
