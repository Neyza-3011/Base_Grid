import * as crypto from "crypto";
import * as jwt from "jsonwebtoken";
import { OAuth2Client } from "google-auth-library";
import { JwtPayload, SafeUserSession, UserRecord } from "./types";
import { getRuntimeMode } from "./runtime-mode";

const MIN_SECRET_LENGTH = 32;
const ACCESS_TOKEN_EXPIRY = "15m";
const REFRESH_TOKEN_EXPIRY = "7d";

// Known insecure placeholder patterns that must never be allowed as production secrets
const INSECURE_PLACEHOLDERS = new Set([
  "secret",
  "changeme",
  "password",
  "jwt_secret",
  "secret_key",
  "default_secret",
  "your-secret-key-here",
  "12345678901234567890123456789012",
  "basegrid-production-secure-jwt-key-2026-auth-authoritative",
]);

// Stable local development and test fallback secret (STRICTLY PROHIBITED in production)
const DEV_TEST_FALLBACK_SECRET = "basegrid-dev-local-jwt-secret-key-minimum-32-chars-long";

// Module-scoped ephemeral secret for Google AI Studio standalone runtime
let ephemeralAiStudioSecret: string | null = null;

/**
 * Retrieves the cryptographic JWT secret.
 * - In "production": strictly requires a valid, high-entropy JWT_SECRET or SECRET_KEY (>= 32 chars, not a placeholder) and fails fast.
 * - In "ai-studio": uses valid env secret if provided; otherwise generates an ephemeral high-entropy random secret once per process.
 * - In "development" / "test": uses stable dev fallback if not provided in env.
 * - Never leaks or prints secret values in error messages or logs.
 */
export function getJwtSecret(customEnv?: NodeJS.ProcessEnv): string {
  const env = customEnv || process.env;
  const mode = getRuntimeMode(env);
  const rawSecret = env.JWT_SECRET || env.SECRET_KEY;

  if (rawSecret !== undefined && rawSecret !== null) {
    if (typeof rawSecret === "string") {
      const trimmed = rawSecret.trim();
      if (rawSecret.length > 0 && trimmed.length === 0) {
        if (mode === "production") {
          throw new Error("CRITICAL SECURITY ERROR: JWT secret is empty or whitespace-only in production.");
        }
      } else if (trimmed.length > 0) {
        if (trimmed.length < MIN_SECRET_LENGTH) {
          if (mode === "production") {
            throw new Error(
              `CRITICAL SECURITY ERROR: JWT secret is too short (${trimmed.length} chars). It must be at least ${MIN_SECRET_LENGTH} characters long in production.`
            );
          }
        } else if (INSECURE_PLACEHOLDERS.has(trimmed.toLowerCase())) {
          if (mode === "production") {
            throw new Error(
              "CRITICAL SECURITY ERROR: JWT secret is set to a known insecure placeholder in production."
            );
          }
        } else {
          return trimmed;
        }
      }
    }
  }

  if (mode === "production") {
    throw new Error(
      "CRITICAL SECURITY ERROR: JWT secret is missing or empty in production environment. Please set JWT_SECRET or SECRET_KEY."
    );
  }

  if (mode === "ai-studio") {
    if (!ephemeralAiStudioSecret) {
      ephemeralAiStudioSecret = crypto.randomBytes(32).toString("hex");
    }
    return ephemeralAiStudioSecret;
  }

  // Development and testing fallback
  return DEV_TEST_FALLBACK_SECRET;
}

/**
 * Validates JWT configuration at server startup.
 * Throws immediately if secret is not properly configured in the environment.
 */
export function assertValidJwtSecret(customEnv?: NodeJS.ProcessEnv): void {
  getJwtSecret(customEnv);
}

// Cookie durations
export const ACCESS_COOKIE_MAX_AGE = 15 * 60 * 1000; // 15 minutes
export const REFRESH_COOKIE_MAX_AGE = 7 * 24 * 60 * 60 * 1000; // 7 days
export const CSRF_COOKIE_MAX_AGE = 7 * 24 * 60 * 60 * 1000; // 7 days

/**
 * Normalizes email address to lower case and trimmed string
 */
export function normalizeEmail(email: string): string {
  if (!email || typeof email !== "string") return "";
  return email.trim().toLowerCase();
}

/**
 * Validate standard email format
 */
export function isValidEmail(email: string): boolean {
  const normalized = normalizeEmail(email);
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return normalized.length <= 254 && emailRegex.test(normalized);
}

/**
 * Validates password strength according to SaaS security policy
 * Requires at least 8 characters (max 128).
 */
export function validatePasswordPolicy(password: string): { valid: boolean; message?: string } {
  if (!password || typeof password !== "string") {
    return { valid: false, message: "La password è obbligatoria." };
  }
  if (password.length < 8) {
    return { valid: false, message: "La password deve contenere almeno 8 caratteri." };
  }
  if (password.length > 128) {
    return { valid: false, message: "La password non può superare i 128 caratteri." };
  }
  return { valid: true };
}

/**
 * Generates cryptographically secure 256-bit random token string (hex format)
 */
export function generateSecureToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

/**
 * Hashes password using PBKDF2 with 100,000 iterations and random salt
 */
export function hashPassword(password: string): { hash: string; salt: string } {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 64, "sha512").toString("hex");
  return { hash, salt };
}

/**
 * Verifies password using constant-time comparison to prevent timing attacks
 */
export function verifyPassword(password: string, storedHash: string, storedSalt: string): boolean {
  try {
    const hash = crypto.pbkdf2Sync(password, storedSalt, 100000, 64, "sha512").toString("hex");
    const hashBuffer = Buffer.from(hash, "hex");
    const storedBuffer = Buffer.from(storedHash, "hex");
    if (hashBuffer.length !== storedBuffer.length) {
      return false;
    }
    return crypto.timingSafeEqual(hashBuffer, storedBuffer);
  } catch {
    return false;
  }
}

/**
 * Calculates SHA-256 hash of a token string (never logs or indexes raw JWTs)
 */
export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/**
 * Generates signed Access and Refresh JWTs with unique JTI and Family ID for rotation tracking
 */
export function generateTokens(
  user: UserRecord,
  optionsOrSecret?: string | { familyId?: string; secretOverride?: string },
): { accessToken: string; refreshToken: string; jti: string; familyId: string } {
  const secretOverride =
    typeof optionsOrSecret === "string" ? optionsOrSecret : optionsOrSecret?.secretOverride;
  const familyIdOverride = typeof optionsOrSecret === "object" ? optionsOrSecret?.familyId : undefined;

  const secret = secretOverride || getJwtSecret();
  const accessJti = crypto.randomBytes(16).toString("hex");
  const refreshJti = crypto.randomBytes(16).toString("hex");
  const familyId = familyIdOverride || `fam-${crypto.randomBytes(16).toString("hex")}`;

  const accessPayload: JwtPayload = {
    sub: user.id,
    email: user.email,
    role: user.role,
    companyId: user.companyId,
    tokenType: "access",
    authVersion: user.authVersion,
    jti: accessJti,
  };

  const refreshPayload: JwtPayload = {
    sub: user.id,
    email: user.email,
    role: user.role,
    companyId: user.companyId,
    tokenType: "refresh",
    authVersion: user.authVersion,
    jti: refreshJti,
    familyId: familyId,
  };

  const accessToken = jwt.sign(accessPayload, secret, { expiresIn: ACCESS_TOKEN_EXPIRY });
  const refreshToken = jwt.sign(refreshPayload, secret, { expiresIn: REFRESH_TOKEN_EXPIRY });

  return { accessToken, refreshToken, jti: refreshJti, familyId };
}

/**
 * Verifies an Access Token
 */
export function verifyAccessToken(token: string, secretOverride?: string): JwtPayload | null {
  try {
    const secret = secretOverride || getJwtSecret();
    const decoded = jwt.verify(token, secret) as JwtPayload;
    if (decoded.tokenType !== "access") {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

/**
 * Verifies a Refresh Token
 */
export function verifyRefreshToken(token: string, secretOverride?: string): JwtPayload | null {
  try {
    const secret = secretOverride || getJwtSecret();
    const decoded = jwt.verify(token, secret) as JwtPayload;
    if (decoded.tokenType !== "refresh") {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

/**
 * Generates a cryptographically strong CSRF token
 */
export function generateCsrfToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

/**
 * Returns cookie options for access_token, refresh_token, and csrf_token
 */
export function getCookieSettings(isProd: boolean) {
  // Use SameSite=lax for standard web requests. Secure=true in production/HTTPS.
  return {
    accessCookie: {
      httpOnly: true,
      secure: isProd,
      sameSite: "lax" as const,
      path: "/",
      maxAge: ACCESS_COOKIE_MAX_AGE,
    },
    refreshCookie: {
      httpOnly: true,
      secure: isProd,
      sameSite: "lax" as const,
      path: "/api/v1/auth",
      maxAge: REFRESH_COOKIE_MAX_AGE,
    },
    csrfCookie: {
      httpOnly: false, // Must be readable by client JS to attach in X-CSRF-Token header
      secure: isProd,
      sameSite: "lax" as const,
      path: "/",
      maxAge: CSRF_COOKIE_MAX_AGE,
    },
  };
}

/**
 * Converts internal UserRecord into a safe client UserSession (stripping secrets)
 */
export function toSafeUserSession(user: UserRecord): SafeUserSession {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    ...(user.platformRole === "ceo" ? { platformRole: "ceo" as const } : {}),
    companyId: user.companyId,
    companyName: user.companyName,
    provider: user.provider,
    emailConfirmed: user.emailConfirmed,
    phoneNumber: user.phoneNumber || "",
  };
}

export interface VerifiedGooglePayload {
  email: string;
  fullName: string;
  sub: string;
}

/**
 * Verifies a Google ID token server-authoritatively using google-auth-library.
 * Validates cryptographic signature, issuer, audience, and email_verified claim.
 */
export async function verifyGoogleIdToken(
  idToken: string,
  expectedClientId: string,
  clientOverride?: OAuth2Client,
): Promise<VerifiedGooglePayload> {
  if (!idToken || typeof idToken !== "string" || !idToken.trim()) {
    throw new Error("Google ID token mancante o non valido.");
  }
  if (!expectedClientId || typeof expectedClientId !== "string" || !expectedClientId.trim()) {
    throw new Error("GOOGLE_CLIENT_ID non configurato nel sistema.");
  }

  const client = clientOverride || new OAuth2Client(expectedClientId);
  const ticket = await client.verifyIdToken({
    idToken: idToken.trim(),
    audience: expectedClientId,
  });

  const payload = ticket.getPayload();
  if (!payload) {
    throw new Error("Token Google non valido: nessun payload restituito.");
  }

  const validIssuers = ["https://accounts.google.com", "accounts.google.com"];
  if (!payload.iss || !validIssuers.includes(payload.iss)) {
    throw new Error(`Token Google con issuer non attendibile: ${payload.iss}`);
  }

  if (payload.aud !== expectedClientId) {
    throw new Error("Token Google con audience non corrispondente.");
  }

  if (payload.email_verified !== true) {
    throw new Error("Indirizzo email Google non verificato.");
  }

  if (!payload.email || typeof payload.email !== "string") {
    throw new Error("Email assente nel payload Google.");
  }

  // The subject is the stable Google account identifier; do not return an
  // incomplete identity object if a malformed or mocked payload omits it.
  if (typeof payload.sub !== "string" || payload.sub.trim().length === 0) {
    throw new Error("Identificativo utente Google assente o non valido.");
  }

  const fullName = (payload.name || payload.given_name || payload.email.split("@")[0] || "Google User").trim();

  return {
    email: payload.email,
    fullName,
    sub: payload.sub,
  };
}

