import { describe, expect, it } from "vitest";
import { loadConfig, PLATFORM_CEO_EMAIL } from "./config";

const validProductionEnv = {
  NODE_ENV: "production",
  JWT_SECRET: "secure-long-jwt-secret-key-that-is-at-least-32-chars",
  DATABASE_URL: "postgres://test_user:test_password@db.example.test:5432/basegrid",
  REDIS_URL: "redis://redis.example.test:6379",
  FRONTEND_URL: "https://basegrid.it",
  CORS_ORIGINS: "https://basegrid.it",
  SUPERADMIN_EMAIL: PLATFORM_CEO_EMAIL,
  SUPERADMIN_PASSWORD: "test-only-super-secure-password",
  EMAIL_VERIFICATION_ENABLED: "false",
  GOOGLE_AUTH_ENABLED: "false",
};

describe("Production URL credential validation", () => {
  it("rejects credentials embedded in FRONTEND_URL", () => {
    expect(() =>
      loadConfig({
        ...validProductionEnv,
        FRONTEND_URL: "https://user:password@basegrid.it",
      } as any),
    ).toThrow(/FRONTEND_URL must be a valid HTTPS URL/i);
  });

  it("rejects credentials embedded in CORS_ORIGINS", () => {
    expect(() =>
      loadConfig({
        ...validProductionEnv,
        CORS_ORIGINS: "https://user:password@basegrid.it",
      } as any),
    ).toThrow(/CORS_ORIGINS entry must be an HTTPS origin/i);
  });
});
