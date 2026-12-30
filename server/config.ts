import crypto from "crypto";
import { getJwtSecret } from "./security";
import { getRuntimeMode } from "./runtime-mode";
import { isLocalOrUnspecifiedHost } from "./postgres-connection-options";

export interface ServerConfig {
  NODE_ENV: "development" | "production" | "test";
  JWT_SECRET: string;
  DATABASE_URL?: string;
  DATABASE_SSL_CA?: string;
  REDIS_URL?: string;
  REDIS_HOST: string;
  REDIS_PORT: number;
  PORT: number;
  FRONTEND_URL: string;
  CORS_ORIGINS: string[];
  SUPERADMIN_EMAIL: string;
  SUPERADMIN_PASSWORD: string;
  SUPERADMIN_COMPANY_NAME: string;
  EMAIL_PROVIDER: string;
  EMAIL_FROM: string;
  EMAIL_API_KEY?: string;
  SMTP_HOST?: string;
  SMTP_PORT?: number;
  SMTP_USER?: string;
  SMTP_PASS?: string;
  EMAIL_VERIFICATION_ENABLED: boolean;
  GOOGLE_AUTH_ENABLED: boolean;
  GOOGLE_CLIENT_ID?: string;
}

export const PLATFORM_CEO_EMAIL = "jack.cardinali15@gmail.com";

export function loadConfig(env = process.env): ServerConfig {
  const mode = getRuntimeMode(env);
  
  // Feature flag for temporary email-independent mode
  // We default to false per requirements, allowing deployment without email service
  const EMAIL_VERIFICATION_ENABLED = env.EMAIL_VERIFICATION_ENABLED === "true";

  // Google OAuth configuration: default false, requires GOOGLE_CLIENT_ID in prod if enabled
  const GOOGLE_AUTH_ENABLED = env.GOOGLE_AUTH_ENABLED === "true";
  const GOOGLE_CLIENT_ID = env.GOOGLE_CLIENT_ID?.trim() || undefined;

  // JWT Secret is handled strictly by security.ts according to runtime mode
  const JWT_SECRET = getJwtSecret(env);

  let FRONTEND_URL = env.FRONTEND_URL;
  let CORS_ORIGINS_RAW = env.CORS_ORIGINS;
  let DATABASE_URL = env.DATABASE_URL;
  // Optional PEM CA bundle for PostgreSQL providers whose CA is not in Node.js's default trust store.
  const DATABASE_SSL_CA = env.DATABASE_SSL_CA?.replace(/\\n/g, "\n").trim() || undefined;
  let REDIS_URL = env.REDIS_URL;
  const REDIS_HOST = env.REDIS_HOST || "127.0.0.1";
  const REDIS_PORT = Number(env.REDIS_PORT) || 6379;

  let SUPERADMIN_EMAIL = env.SUPERADMIN_EMAIL;
  let SUPERADMIN_PASSWORD = env.SUPERADMIN_PASSWORD;
  const SUPERADMIN_COMPANY_NAME = env.SUPERADMIN_COMPANY_NAME || "BaseGrid Master Platform";

  const EMAIL_PROVIDER = env.EMAIL_PROVIDER || (mode === "production" ? (EMAIL_VERIFICATION_ENABLED ? "" : "none") : "dev");
  const EMAIL_FROM = env.EMAIL_FROM || (mode === "production" ? (EMAIL_VERIFICATION_ENABLED || EMAIL_PROVIDER === "resend" ? "" : "no-reply@basegrid.io") : "no-reply@basegrid.io");
  const EMAIL_API_KEY = env.EMAIL_API_KEY;
  const SMTP_HOST = env.SMTP_HOST;
  const SMTP_PORT = env.SMTP_PORT ? Number(env.SMTP_PORT) : undefined;
  const SMTP_USER = env.SMTP_USER;
  const SMTP_PASS = env.SMTP_PASS;

  if (mode === "production") {
    if (!SUPERADMIN_EMAIL || !SUPERADMIN_PASSWORD) {
      throw new Error(
        "CRITICAL CONFIG ERROR: SUPERADMIN_EMAIL and SUPERADMIN_PASSWORD must be set in production to secure the master tenant."
      );
    }

    if (SUPERADMIN_EMAIL.trim().toLowerCase() !== PLATFORM_CEO_EMAIL) {
      throw new Error(
        "CRITICAL CONFIG ERROR: SUPERADMIN_EMAIL must match the trusted platform CEO identity."
      );
    }
    
    if (SUPERADMIN_PASSWORD.length < 12) {
      throw new Error(
        "CRITICAL CONFIG ERROR: SUPERADMIN_PASSWORD must be at least 12 characters long."
      );
    }

    if (!REDIS_URL) {
      throw new Error(
        "CRITICAL CONFIG ERROR: REDIS_URL must be provided in production for distributed token storage."
      );
    }

    if (!DATABASE_URL) {
      throw new Error(
        "CRITICAL CONFIG ERROR: DATABASE_URL must be provided in production for PostgreSQL persistence."
      );
    }

    if (!FRONTEND_URL) {
      throw new Error(
        "CRITICAL CONFIG ERROR: FRONTEND_URL must be provided in production."
      );
    }

    if (!CORS_ORIGINS_RAW) {
      throw new Error(
        "CRITICAL CONFIG ERROR: CORS_ORIGINS must be explicitly provided in production."
      );
    }
    
    if (CORS_ORIGINS_RAW.includes("*")) {
      throw new Error(
        "CRITICAL CONFIG ERROR: CORS_ORIGINS cannot contain wildcard '*' in production."
      );
    }

    // Production browser sessions use secure cookies; reject plaintext HTTP origins.
    let frontendUrl: URL;
    try {
      frontendUrl = new URL(FRONTEND_URL);
    } catch {
      throw new Error("CRITICAL CONFIG ERROR: FRONTEND_URL must be a valid HTTPS URL in production.");
    }
    if (isLocalOrUnspecifiedHost(frontendUrl.hostname)) {
      throw new Error(
        "CRITICAL CONFIG ERROR: FRONTEND_URL cannot contain localhost or loopback hosts in production."
      );
    }
    if (frontendUrl.protocol !== "https:" || frontendUrl.username || frontendUrl.password) {
      throw new Error("CRITICAL CONFIG ERROR: FRONTEND_URL must be a valid HTTPS URL in production.");
    }

    const configuredCorsOrigins = CORS_ORIGINS_RAW.split(",").map((origin) => origin.trim()).filter(Boolean);
    if (configuredCorsOrigins.length === 0) {
      throw new Error("CRITICAL CONFIG ERROR: CORS_ORIGINS must contain at least one valid HTTPS origin in production.");
    }
    for (const origin of configuredCorsOrigins) {
      let parsedOrigin: URL;
      try {
        parsedOrigin = new URL(origin);
      } catch {
        throw new Error("CRITICAL CONFIG ERROR: every CORS_ORIGINS entry must be a valid HTTPS origin in production.");
      }
      if (isLocalOrUnspecifiedHost(parsedOrigin.hostname)) {
        throw new Error(
          "CRITICAL CONFIG ERROR: CORS_ORIGINS cannot contain localhost or loopback origins in production."
        );
      }
      if (parsedOrigin.protocol !== "https:" || parsedOrigin.origin !== origin || parsedOrigin.username || parsedOrigin.password) {
        throw new Error("CRITICAL CONFIG ERROR: every CORS_ORIGINS entry must be an HTTPS origin without a path in production.");
      }
    }

    if (EMAIL_VERIFICATION_ENABLED && !EMAIL_PROVIDER) {
      throw new Error(
        "CRITICAL CONFIG ERROR: EMAIL_PROVIDER must be provided in production when EMAIL_VERIFICATION_ENABLED is true."
      );
    }
    if (EMAIL_VERIFICATION_ENABLED && EMAIL_PROVIDER !== "resend") {
      throw new Error(
        "CRITICAL CONFIG ERROR: EMAIL_PROVIDER must be 'resend' in production when EMAIL_VERIFICATION_ENABLED is true."
      );
    }
    // Password recovery can send transactional mail even when new-account verification
    // is disabled, so an explicitly configured Resend provider must always be complete.
    if (EMAIL_PROVIDER === "resend") {
      if (!EMAIL_API_KEY) {
        throw new Error(
          "CRITICAL CONFIG ERROR: EMAIL_API_KEY must be provided in production when EMAIL_PROVIDER=resend."
        );
      }
      if (!EMAIL_FROM) {
        throw new Error(
          "CRITICAL CONFIG ERROR: EMAIL_FROM must be provided in production when EMAIL_PROVIDER=resend."
        );
      }
    }

    if (GOOGLE_AUTH_ENABLED && !GOOGLE_CLIENT_ID) {
      throw new Error(
        "CRITICAL CONFIG ERROR: GOOGLE_CLIENT_ID must be provided in production when GOOGLE_AUTH_ENABLED is true."
      );
    }
  } else if (mode === "ai-studio") {
    // Standalone Google AI Studio Cloud Run container mode
    if (!SUPERADMIN_EMAIL) SUPERADMIN_EMAIL = PLATFORM_CEO_EMAIL;
    if (!SUPERADMIN_PASSWORD) SUPERADMIN_PASSWORD = crypto.randomBytes(16).toString("hex") + "Aa1!";
    if (!FRONTEND_URL) FRONTEND_URL = "http://localhost:" + (Number(env.PORT) || 3000);
    if (!CORS_ORIGINS_RAW) CORS_ORIGINS_RAW = FRONTEND_URL;
  } else {
    // Development / Test defaults
    if (!SUPERADMIN_EMAIL) SUPERADMIN_EMAIL = PLATFORM_CEO_EMAIL;
    if (!SUPERADMIN_PASSWORD) SUPERADMIN_PASSWORD = "SuperAdmin2026!";
    if (!FRONTEND_URL) FRONTEND_URL = "http://localhost:5173";
    if (!CORS_ORIGINS_RAW) CORS_ORIGINS_RAW = FRONTEND_URL;
  }

  const CORS_ORIGINS = CORS_ORIGINS_RAW.split(",").map((s) => s.trim()).filter(Boolean);

  return {
    NODE_ENV: (env.NODE_ENV as any) || (mode === "production" ? "production" : "development"),
    JWT_SECRET,
    DATABASE_URL,
    DATABASE_SSL_CA,
    REDIS_URL,
    REDIS_HOST,
    REDIS_PORT,
    PORT: Number(env.PORT) || 3000,
    FRONTEND_URL,
    CORS_ORIGINS,
    SUPERADMIN_EMAIL,
    SUPERADMIN_PASSWORD,
    SUPERADMIN_COMPANY_NAME,
    EMAIL_PROVIDER,
    EMAIL_FROM,
    EMAIL_API_KEY,
    SMTP_HOST,
    SMTP_PORT,
    SMTP_USER,
    SMTP_PASS,
    EMAIL_VERIFICATION_ENABLED,
    GOOGLE_AUTH_ENABLED,
    GOOGLE_CLIENT_ID,
  };
}

export const config = loadConfig();
