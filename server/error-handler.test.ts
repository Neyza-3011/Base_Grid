import { describe, it, expect, vi } from "vitest";
import request from "supertest";
import { createApp } from "./app";
import { authRouter } from "./routes/auth";

// Mock security module
vi.mock("./security", async (importOriginal) => {
  const actual = await importOriginal<any>();
  return {
    ...actual,
    assertValidJwtSecret: vi.fn(),
    getJwtSecret: vi.fn(() => "test-secret-value"),
  };
});

describe("App Express Error Handler Integration", () => {
  it("Error handler does not expose err.message for 500 internal errors and logs safely with correlation ID", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    
    // Register route on authRouter which is mounted before the error handler in createApp
    authRouter.get("/test-trigger-500", (_req, _res, next) => {
      const err: any = new Error("SUPER_SECRET_DATABASE_PASSWORD_LEAK");
      err.status = 500;
      err.name = "SENSITIVE_ERROR_NAME_WITH_SECRET";
      next(err);
    });

    const app = createApp();
    const response = await request(app).get("/api/v1/auth/test-trigger-500");
    
    expect(response.status).toBe(500);
    expect(response.body.detail).toBe("Errore interno del server.");
    expect(response.text).not.toContain("SUPER_SECRET_DATABASE_PASSWORD_LEAK");
    
    // Verify console log contains correlation ID and not the secret
    expect(consoleSpy).toHaveBeenCalledWith(
      expect.stringMatching(/\[ServerError\] Error: Internal Server Error \(ID: [0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\)/)
    );
    expect(consoleSpy).not.toHaveBeenCalledWith(
      expect.stringContaining("SUPER_SECRET_DATABASE_PASSWORD_LEAK")
    );
    expect(consoleSpy).not.toHaveBeenCalledWith(
      expect.stringContaining("SENSITIVE_ERROR_NAME_WITH_SECRET")
    );
    
    consoleSpy.mockRestore();
  });

  it("returns a generic message for malformed JSON without echoing the submitted body", async () => {
    const secretPayload = "SENSITIVE_INVALID_JSON_SENTINEL";
    const app = createApp();
    const response = await request(app)
      .post("/api/v1/auth/login")
      .set("Content-Type", "application/json")
      .send(`{"password":"${secretPayload}"`);

    expect(response.status).toBe(400);
    expect(response.body.detail).toBe("Corpo JSON non valido.");
    expect(response.text).not.toContain(secretPayload);
  });

  it("returns expected client error messages without logging client-controlled content (400)", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    
    authRouter.get("/test-trigger-400", (_req, _res, next) => {
      const err: any = new Error("Invalid payload format");
      err.status = 400;
      next(err);
    });

    const app = createApp();
    const response = await request(app).get("/api/v1/auth/test-trigger-400");
    
    expect(response.status).toBe(400);
    expect(response.body.detail).toBe("Invalid payload format");
    expect(consoleSpy).toHaveBeenCalledWith(
      "[ClientError] Error: Request rejected (status 400)"
    );
    expect(consoleSpy).not.toHaveBeenCalledWith(
      expect.stringContaining("Invalid payload format")
    );
    
    consoleSpy.mockRestore();
  });

  authRouter.get("/test-trigger-invalid-status", (req, _res, next) => {
    const err: any = new Error("INTERNAL_STATUS_TEST");
    err.status = req.query.status === "not-a-status" ? req.query.status : Number(req.query.status);
    next(err);
  });

  it.each(["200", "302", "700", "not-a-status"])(
    "normalizes invalid error status %s to a safe 500 response",
    async (rawStatus) => {
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const app = createApp();
      const response = await request(app).get(`/api/v1/auth/test-trigger-invalid-status?status=${rawStatus}`);

      expect(response.status).toBe(500);
      expect(response.body.detail).toBe("Errore interno del server.");
      expect(response.text).not.toContain("INTERNAL_STATUS_TEST");
      consoleSpy.mockRestore();
    },
  );
});
