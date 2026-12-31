import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createSecurityHeadersMiddleware } from "./middleware/security-headers";

describe("HTTP security headers middleware", () => {
  function appWithHeaders(isProduction: boolean) {
    const app = express();
    app.use(createSecurityHeadersMiddleware({ isProduction }));
    app.get("/api/v1/private", (_req, res) => res.status(200).json({ ok: true }));
    app.get("/api/v1/failure", (_req, res) => res.status(500).json({ detail: "Errore interno del server." }));
    app.get("/public", (_req, res) => res.status(200).json({ ok: true }));
    return app;
  }

  it("sets baseline hardening headers and disables caching for API responses", async () => {
    const response = await request(appWithHeaders(false)).get("/api/v1/private");

    expect(response.status).toBe(200);
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["x-frame-options"]).toBe("DENY");
    expect(response.headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(response.headers["permissions-policy"]).toBe(
      "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    );
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers.pragma).toBe("no-cache");
    expect(response.headers.expires).toBe("0");
    expect(response.headers["strict-transport-security"]).toBeUndefined();
  });

  it("keeps API cache protections and baseline headers on 500 responses", async () => {
    const response = await request(appWithHeaders(false)).get("/api/v1/failure");

    expect(response.status).toBe(500);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers.pragma).toBe("no-cache");
    expect(response.headers.expires).toBe("0");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["x-frame-options"]).toBe("DENY");
  });

  it("adds HSTS only when production HTTPS handling is explicitly enabled", async () => {
    const development = await request(appWithHeaders(false)).get("/public");
    const production = await request(appWithHeaders(true)).get("/public");

    expect(development.headers["strict-transport-security"]).toBeUndefined();
    expect(production.headers["strict-transport-security"]).toBe(
      "max-age=31536000; includeSubDomains",
    );
    expect(development.headers["cache-control"]).toBeUndefined();
    expect(production.headers["cache-control"]).toBeUndefined();
  });
});
