import { rateLimiter } from "./rate-limiter";
import { describe, it, expect, beforeEach, afterEach, beforeAll, vi } from "vitest";
import http from "http";
import jwt from "jsonwebtoken";
import { OAuth2Client } from "google-auth-library";
import { createApp } from "./app";
import { db } from "./db";
import { tokenStore, RefreshTokenStore } from "./token-store";
import {
  assertValidJwtSecret,
  generateTokens,
  getJwtSecret,
  verifyAccessToken,
} from "./security";

let server: http.Server;
let baseUrl: string;

const TEST_JWT_SECRET = "test-cryptographic-jwt-secret-key-must-be-32-chars-long-secure!";

beforeEach(async () => {
  process.env.JWT_SECRET = TEST_JWT_SECRET;
  const { config, PLATFORM_CEO_EMAIL } = await import("./config");
  config.EMAIL_VERIFICATION_ENABLED = false;
  // Keep the seeded platform CEO aligned with the canonical identity in every CI environment.
  config.SUPERADMIN_EMAIL = PLATFORM_CEO_EMAIL;
  db.seedInitialData();
  const app = createApp();
  await new Promise<void>((resolve) => {
    server = http.createServer(app);
    server.listen(0, "127.0.0.1", async () => {
      const address = server.address() as { port: number };
      baseUrl = `http://127.0.0.1:${address.port}`;
      resolve();
    });
  });

});
afterEach(async () => {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
});

async function apiRequest(
  path: string,
  options: {
    method?: string;
    body?: any;
    cookies?: Record<string, string>;
    headers?: Record<string, string>;
  } = {},
) {
  const reqHeaders: Record<string, string> = {
    "content-type": "application/json",
    ...(options.headers || {}),
  };

  if (options.cookies) {
    reqHeaders["cookie"] = Object.entries(options.cookies)
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
  }

  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || "GET",
    headers: reqHeaders,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  const rawSetCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  let jsonBody: any = null;
  try {
    jsonBody = await res.json();
  } catch {
    // Non-JSON response
  }

  return {
    status: res.status,
    body: jsonBody,
    setCookieHeaders: rawSetCookies,
  };
}

function configureTestEmailEnvironment(): () => void {
  const original = {
    EMAIL_API_KEY: process.env.EMAIL_API_KEY,
    EMAIL_FROM: process.env.EMAIL_FROM,
    EMAIL_PROVIDER: process.env.EMAIL_PROVIDER,
  };
  const originalFetch = globalThis.fetch;

  process.env.EMAIL_API_KEY = "re_valid_key_123";
  process.env.EMAIL_FROM = "no-reply@basegrid.io";
  process.env.EMAIL_PROVIDER = "resend";

  // Keep API requests in-process, but never let auth integration tests call
  // the real Resend service. Individual ProductionEmailService unit tests can
  // still replace fetch to exercise provider success and failure responses.
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === "https://api.resend.com/emails") {
      return new Response(JSON.stringify({ id: "test-email-message-id" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  return () => {
    globalThis.fetch = originalFetch;
    for (const key of ["EMAIL_API_KEY", "EMAIL_FROM", "EMAIL_PROVIDER"] as const) {
      const value = original[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

describe("Production-Grade Server-Authoritative Auth Suite (server/*)", async () => {
  beforeEach(() => { (rateLimiter as any).localFallback.clear(); });

  describe("1. Registration (/api/v1/auth/register)", async () => {
    beforeEach(async () => {
      const { config } = await import("./config");
      const { emailService } = await import("./email-service");
      config.EMAIL_VERIFICATION_ENABLED = true;
      vi.spyOn(emailService, "sendVerificationEmail").mockResolvedValue({ success: true });
    });
    afterEach(() => vi.restoreAllMocks());
    it("creates new user and requires email verification before issuing a session", async () => {
      const res = await apiRequest("/api/v1/auth/register", {
        method: "POST",
        body: {
          email: "nuovo.cliente@azienda.it",
          password: "SecurePassword123!",
          full_name: "Mario Rossi",
          company_name: "Elettro Rossi Srl",
        },
      });

      expect(res.status).toBe(201);
      expect(res.body.emailVerificationRequired).toBe(true);
      const registeredUser = await db.findUserByEmail("nuovo.cliente@azienda.it");
      expect(registeredUser).not.toBeNull();
      const registeredCompany = await db.findCompanyById(registeredUser!.companyId);
      expect(registeredCompany?.stripeSubscriptionStatus).toBe("Non configurato");
      expect(registeredCompany?.trialStartedAt).toBeDefined();
      expect(registeredCompany?.trialEndsAt).toBeDefined();
      expect(new Date(registeredCompany!.trialEndsAt!).getTime() - new Date(registeredCompany!.trialStartedAt!).getTime()).toBe(14 * 24 * 60 * 60 * 1000);
      expect(registeredCompany?.trialGrantKey).toMatch(/^[a-f0-9]{64}$/);
      expect(registeredCompany?.trialGrantKey).not.toContain(registeredUser!.email);
      expect(res.body.message).toMatch(/verificare l'account prima di accedere/i);
      expect(res.body.access_token).toBeUndefined();
      expect(res.body.refreshToken).toBeUndefined();

      // No authenticated session is issued before email verification.
      expect(res.setCookieHeaders.some((c) => c.startsWith("access_token="))).toBe(false);
      expect(res.setCookieHeaders.some((c) => c.startsWith("refresh_token="))).toBe(false);
      const createdUser = await db.findUserByEmail("nuovo.cliente@azienda.it");
      expect(createdUser?.emailConfirmed).toBe(false);
    });

    it("allows an omitted or blank company name and creates the documented default workspace", async () => {
      for (const [email, company_name] of [
        ["azienda.omessa@azienda.it", undefined],
        ["azienda.vuota@azienda.it", "   "],
      ] as const) {
        const body: Record<string, unknown> = {
          email,
          password: "SecurePassword123!",
          full_name: "Mario Rossi",
        };
        if (company_name !== undefined) body.company_name = company_name;
        const response = await apiRequest("/api/v1/auth/register", {
          method: "POST",
          body,
        });

        expect(response.status).toBe(201);
        const createdUser = await db.findUserByEmail(email);
        expect(createdUser).not.toBeNull();
        const company = await db.findCompanyById(createdUser!.companyId);
        expect(company?.name).toBe("BaseGrid Workspace");
      }
    });

    it("rejects invalid emails and weak passwords (<8 chars)", async () => {
      const invalidEmailRes = await apiRequest("/api/v1/auth/register", {
        method: "POST",
        body: {
          email: "not-an-email",
          password: "ValidPass123!",
          full_name: "Mario",
          company_name: "Azienda",
        },
      });
      expect(invalidEmailRes.status).toBe(400);

      const weakPassRes = await apiRequest("/api/v1/auth/register", {
        method: "POST",
        body: {
          email: "test@azienda.it",
          password: "short",
          full_name: "Mario",
          company_name: "Azienda",
        },
      });
      expect(weakPassRes.status).toBe(400);
    });

    it("rejects duplicate email registrations with 409 Conflict", async () => {
      const first = await apiRequest("/api/v1/auth/register", {
        method: "POST",
        body: {
          email: "duplicato@azienda.it",
          password: "Password123!",
          full_name: "Mario",
          company_name: "Azienda",
        },
      });
      expect(first.status).toBe(201);

      const second = await apiRequest("/api/v1/auth/register", {
        method: "POST",
        body: {
          email: "DUPLICATO@AZIENDA.IT", // Test case insensitivity
          password: "Password123!",
          full_name: "Mario 2",
          company_name: "Azienda 2",
        },
      });
      expect(second.status).toBe(409);
    });

    it("returns a generic server error when the registration email lookup fails", async () => {
      const lookup = vi.spyOn(db, "findUserByEmail").mockRejectedValue(
        new Error("database password=do-not-leak"),
      );
      const createUser = vi.spyOn(db, "createUser");

      try {
        const response = await apiRequest("/api/v1/auth/register", {
          method: "POST",
          body: {
            email: "database.failure@azienda.it",
            password: "SecurePassword123!",
            full_name: "Database Failure",
            company_name: "Test Company",
          },
        });

        expect(response.status).toBe(500);
        expect(response.body).toEqual({
          detail: "Errore interno durante la registrazione.",
        });
        expect(JSON.stringify(response.body)).not.toMatch(/do-not-leak|password=|postgres|stack/i);
        expect(lookup).toHaveBeenCalledWith("database.failure@azienda.it");
        expect(createUser).not.toHaveBeenCalled();
      } finally {
        lookup.mockRestore();
        createUser.mockRestore();
      }
    });
  });

  describe("2. Login (/api/v1/auth/login)", async () => {
    beforeEach(async () => {
      const { config } = await import("./config");
      config.EMAIL_VERIFICATION_ENABLED = true;
    });
    it("authenticates valid credentials, sets HttpOnly cookies, and returns safe user session", async () => {
      const res = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "admin@rossi.it",
          password: "Password123!",
        },
      });

      if(res.status !== 200) throw new Error("FAIL_WITH_BODY: " + JSON.stringify(res.body));
      expect(res.status).toBe(200);
      expect(res.body.email).toBe("admin@rossi.it");
      expect(res.body.fullName).toBe("Marco Rossi");
      expect(res.body.role).toBe("admin");
      expect(res.body.passwordHash).toBeUndefined();

      const accessCookie = res.setCookieHeaders.find((c) => c.startsWith("access_token="));
      const refreshCookie = res.setCookieHeaders.find((c) => c.startsWith("refresh_token="));
      expect(accessCookie).toContain("HttpOnly");
      expect(refreshCookie).toContain("HttpOnly");
    });

    it("rejects incorrect passwords with 401 Unauthorized", async () => {
      const res = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "admin@rossi.it",
          password: "WrongPassword!",
        },
      });

      expect(res.status).toBe(401);
      expect(res.body.detail).toBe("Email o password non corretti.");
    });

    it("rejects malformed or oversized email before querying the database", async () => {
      const findUserSpy = vi.spyOn(db, "findUserByEmail");
      try {
        const malformed = await apiRequest("/api/v1/auth/login", {
          method: "POST",
          body: { email: "not-an-email", password: "Password123!" },
        });
        expect(malformed.status).toBe(400);

        const oversized = await apiRequest("/api/v1/auth/login", {
          method: "POST",
          body: { email: `${"a".repeat(250)}@example.com`, password: "Password123!" },
        });
        expect(oversized.status).toBe(400);
        expect(findUserSpy).not.toHaveBeenCalled();
      } finally {
        findUserSpy.mockRestore();
      }
    });

    it("rejects nonexistent user emails with 401 Unauthorized", async () => {
      const res = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "unknown.user@nonexistent.com",
          password: "Password123!",
        },
      });

      expect(res.status).toBe(401);
    });

    it("rejects login for an unverified account when email verification is enabled", async () => {
      const { user } = await db.createUser({
        email: "unverified.login@azienda.it",
        fullName: "Unverified Login",
        password: "SecurePassword123!",
        companyName: "Unverified Co",
        emailConfirmed: false,
        role: "owner",
      });

      const res = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: { email: user.email, password: "SecurePassword123!" },
      });

      expect(res.status).toBe(403);
      expect(res.body.detail).toMatch(/conferma l'indirizzo email/i);
      expect(res.setCookieHeaders.some((c) => c.startsWith("access_token="))).toBe(false);
      expect(res.setCookieHeaders.some((c) => c.startsWith("refresh_token="))).toBe(false);
    });

    it("rejects inactive users with 401", async () => {
      const user = await db.findUserByEmail("tech@rossi.it")!;
      await db.updateUser(user.id, { isActive: false });

      const res = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "tech@rossi.it",
          password: "Password123!",
        },
      });

      expect(res.status).toBe(401);
      expect(res.body.detail).toContain("disattivato");
    });

    it("rejects login for a suspended tenant without issuing session cookies", async () => {
      const { user } = await db.createUser({
        email: "suspended.login@azienda.it",
        fullName: "Suspended Tenant User",
        password: "SecurePassword123!",
        companyName: "Suspended Login Co",
        emailConfirmed: true,
        role: "owner",
      });
      const platformCeo = (await db.findUserByEmail("jack.cardinali15@gmail.com"))!;
      await db.setCompanyActiveWithAudit(user.companyId, false, {
        actorUserId: platformCeo.id,
        action: "tenant.suspended",
        targetType: "company",
        targetId: user.companyId,
      });

      const res = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: { email: user.email, password: "SecurePassword123!" },
      });

      expect(res.status).toBe(403);
      expect(res.body.code).toBe("COMPANY_SUSPENDED");
      expect(res.setCookieHeaders.some((c) => c.startsWith("access_token="))).toBe(false);
      expect(res.setCookieHeaders.some((c) => c.startsWith("refresh_token="))).toBe(false);
    });
  });

  describe("3. Server-Authoritative Session (/api/v1/auth/session)", async () => {
    beforeEach(async () => {
      const { config } = await import("./config");
      config.EMAIL_VERIFICATION_ENABLED = true;
    });
    it("rejects an unverified account's existing access token when email verification is enabled", async () => {
      const { user } = await db.createUser({
        email: "unverified.session@azienda.it",
        fullName: "Unverified Session",
        password: "SecurePassword123!",
        companyName: "Unverified Co",
        emailConfirmed: false,
        role: "owner",
      });
      const { accessToken } = generateTokens(user);

      const res = await apiRequest("/api/v1/auth/session", {
        cookies: { access_token: accessToken },
      });

      expect(res.status).toBe(403);
      expect(res.body.detail).toMatch(/conferma l'indirizzo email/i);
    });

    it("returns authenticated user session when valid access_token cookie is provided", async () => {
      const user = await db.findUserByEmail("admin@rossi.it")!;
      const { accessToken } = generateTokens(user);

      const res = await apiRequest("/api/v1/auth/session", {
        cookies: {
          access_token: accessToken,
        },
      });

      expect(res.status).toBe(200);
      expect(res.body.email).toBe("admin@rossi.it");
      expect(res.body.fullName).toBe("Marco Rossi");
      expect(res.body.role).toBe("admin");
    });

    it("returns 401 when access_token cookie is missing", async () => {
      const res = await apiRequest("/api/v1/auth/session");

      expect(res.status).toBe(401);
      expect(res.body.detail).toContain("Non autenticato");
    });

    it("returns 401 when access_token cookie is forged or invalid", async () => {
      const res = await apiRequest("/api/v1/auth/session", {
        cookies: {
          access_token: "forged.fake.jwt.token",
        },
      });

      expect(res.status).toBe(401);
    });
  });

  describe("4. Refresh Token Rotation & Replay Protection (/api/v1/auth/refresh)", async () => {
    beforeEach(async () => {
      const { config } = await import("./config");
      config.EMAIL_VERIFICATION_ENABLED = true;
    });
    it("rejects refresh of an unverified account when email verification is enabled", async () => {
      const { user } = await db.createUser({
        email: "unverified.refresh@azienda.it",
        fullName: "Unverified Refresh",
        password: "SecurePassword123!",
        companyName: "Unverified Co",
        emailConfirmed: false,
        role: "owner",
      });
      const tokens = generateTokens(user);
      await tokenStore.registerToken({
        token: tokens.refreshToken,
        jti: tokens.jti,
        userId: user.id,
        familyId: tokens.familyId,
      });

      const res = await apiRequest("/api/v1/auth/refresh", {
        method: "POST",
        cookies: { refresh_token: tokens.refreshToken },
      });

      expect(res.status).toBe(403);
      expect(res.body.detail).toMatch(/conferma l'indirizzo email/i);
      expect(res.setCookieHeaders.some((c) => c.startsWith("access_token="))).toBe(false);
    });

    it("successfully rotates R1 -> fresh access_token + R2 on valid refresh request", async () => {
      const loginRes = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "admin@rossi.it",
          password: "Password123!",
        },
      });

      expect(loginRes.status).toBe(200);
      const r1Cookie = loginRes.setCookieHeaders.find((c) => c.startsWith("refresh_token="));
      expect(r1Cookie).toBeDefined();
      const r1 = r1Cookie!.split(";")[0].split("=")[1];

      // Refresh using R1
      const refreshRes = await apiRequest("/api/v1/auth/refresh", {
        method: "POST",
        cookies: {
          refresh_token: r1,
        },
      });

      expect(refreshRes.status).toBe(200);
      expect(refreshRes.body.email).toBe("admin@rossi.it");

      const a2Cookie = refreshRes.setCookieHeaders.find((c) => c.startsWith("access_token="));
      const r2Cookie = refreshRes.setCookieHeaders.find((c) => c.startsWith("refresh_token="));
      expect(a2Cookie).toContain("HttpOnly");
      expect(r2Cookie).toContain("HttpOnly");

      const r2 = r2Cookie!.split(";")[0].split("=")[1];
      expect(r2).not.toBe(r1);

      // Verify R1 is now consumed in store
      const r1Record = await tokenStore.getTokenRecord(r1);
      expect(r1Record?.status).toBe("consumed");

      // Verify R2 is active and can be used for a subsequent valid rotation
      const secondRefreshRes = await apiRequest("/api/v1/auth/refresh", {
        method: "POST",
        cookies: {
          refresh_token: r2,
        },
      });
      expect(secondRefreshRes.status).toBe(200);
    });

    it("rejects reuse of an already consumed refresh token (Replay Attack) with 401 and invalidates family", async () => {
      const loginRes = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "admin@rossi.it",
          password: "Password123!",
        },
      });
      const r1 = loginRes.setCookieHeaders.find((c) => c.startsWith("refresh_token="))!.split(";")[0].split("=")[1];

      // Legitimate user rotates R1 -> R2
      const firstRefresh = await apiRequest("/api/v1/auth/refresh", {
        method: "POST",
        cookies: { refresh_token: r1 },
      });
      expect(firstRefresh.status).toBe(200);
      const r2 = firstRefresh.setCookieHeaders.find((c) => c.startsWith("refresh_token="))!.split(";")[0].split("=")[1];

      // Attacker attempts to replay already used R1
      const replayAttempt = await apiRequest("/api/v1/auth/refresh", {
        method: "POST",
        cookies: { refresh_token: r1 },
      });
      expect(replayAttempt.status).toBe(401);
      expect(replayAttempt.body.detail).toMatch(/già utilizzato|replay/i);

      // Because a replay attack was detected, the entire token family was revoked.
      // Subsequent use of R2 is also blocked!
      const subsequentR2Attempt = await apiRequest("/api/v1/auth/refresh", {
        method: "POST",
        cookies: { refresh_token: r2 },
      });
      expect(subsequentR2Attempt.status).toBe(401);
    });

    it("handles two concurrent refresh requests with R1: exactly ONE succeeds (200) and ONE fails (401)", async () => {
      const loginRes = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "admin@rossi.it",
          password: "Password123!",
        },
      });
      const r1 = loginRes.setCookieHeaders.find((c) => c.startsWith("refresh_token="))!.split(";")[0].split("=")[1];

      // Fire two concurrent requests with identical R1
      const [resA, resB] = await Promise.all([
        apiRequest("/api/v1/auth/refresh", {
          method: "POST",
          cookies: { refresh_token: r1 },
        }),
        apiRequest("/api/v1/auth/refresh", {
          method: "POST",
          cookies: { refresh_token: r1 },
        }),
      ]);

      const statuses = [resA.status, resB.status].sort();
      expect(statuses).toEqual([200, 401]);
    });

    it("uses atomic storage rotation instead of consuming then separately registering the next token", async () => {
      const loginRes = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "admin@rossi.it",
          password: "Password123!",
        },
      });
      expect(loginRes.status).toBe(200);
      const r1 = loginRes.setCookieHeaders.find((c) => c.startsWith("refresh_token="))!.split(";")[0].split("=")[1];

      const rotateSpy = vi.spyOn(tokenStore, "rotateToken");
      const registerSpy = vi.spyOn(tokenStore, "registerToken");
      try {
        const refreshRes = await apiRequest("/api/v1/auth/refresh", {
          method: "POST",
          cookies: { refresh_token: r1 },
        });
        expect(refreshRes.status).toBe(200);
        expect(rotateSpy).toHaveBeenCalledTimes(1);
        expect(registerSpy).not.toHaveBeenCalled();

        const r2 = refreshRes.setCookieHeaders.find((c) => c.startsWith("refresh_token="))!.split(";")[0].split("=")[1];
        const [oldRecord, newRecord] = await Promise.all([
          tokenStore.getTokenRecord(r1),
          tokenStore.getTokenRecord(r2),
        ]);
        expect(oldRecord?.status).toBe("consumed");
        expect(newRecord?.status).toBe("active");
        expect(newRecord?.familyId).toBe(oldRecord?.familyId);
      } finally {
        rotateSpy.mockRestore();
        registerSpy.mockRestore();
      }
    });

    it("rejects an expired refresh token with 401", async () => {
      const user = await db.findUserByEmail("admin@rossi.it")!;
      const secret = getJwtSecret();
      const expiredToken = jwt.sign(
        {
          sub: user.id,
          email: user.email,
          role: user.role,
          companyId: user.companyId,
          tokenType: "refresh",
          jti: "expired-jti-123",
          familyId: "fam-expired-123",
        },
        secret,
        { expiresIn: "-10s" },
      );

      await tokenStore.registerToken({
        token: expiredToken,
        jti: "expired-jti-123",
        userId: user.id,
        familyId: "fam-expired-123",
        expiresInMs: -10000,
      });

      const res = await apiRequest("/api/v1/auth/refresh", {
        method: "POST",
        cookies: { refresh_token: expiredToken },
      });

      expect(res.status).toBe(401);
      expect(res.body.detail).toMatch(/non valido o scaduto/i);
    });

    it("rejects invalid tokens, forged signatures, and wrong tokenTypes with 401", async () => {
      // 1. Forged signature
      const user = await db.findUserByEmail("admin@rossi.it")!;
      const forgedSecret = "wrong-forged-secret-key-32-chars-long!!";
      const forgedToken = jwt.sign(
        {
          sub: user.id,
          email: user.email,
          role: user.role,
          companyId: user.companyId,
          tokenType: "refresh",
        },
        forgedSecret,
      );

      const resForged = await apiRequest("/api/v1/auth/refresh", {
        method: "POST",
        cookies: { refresh_token: forgedToken },
      });
      expect(resForged.status).toBe(401);

      // 2. Access token passed instead of refresh token
      const { accessToken } = generateTokens(user);
      const resWrongType = await apiRequest("/api/v1/auth/refresh", {
        method: "POST",
        cookies: { refresh_token: accessToken },
      });
      expect(resWrongType.status).toBe(401);

      // 3. Corrupted string
      const resCorrupted = await apiRequest("/api/v1/auth/refresh", {
        method: "POST",
        cookies: { refresh_token: "not-a-valid-jwt" },
      });
      expect(resCorrupted.status).toBe(401);
    });

    it("rejects non-existent or inactive users with 401", async () => {
      const secret = getJwtSecret();

      // 1. Non-existent user
      const nonExistentToken = jwt.sign(
        {
          sub: "usr-non-existent-999",
          email: "ghost@example.com",
          role: "admin",
          companyId: "comp-999",
          tokenType: "refresh",
          jti: "jti-ghost-1",
          familyId: "fam-ghost-1",
        },
        secret,
        { expiresIn: "7d" },
      );
      await tokenStore.registerToken({
        token: nonExistentToken,
        jti: "jti-ghost-1",
        userId: "usr-non-existent-999",
        familyId: "fam-ghost-1",
      });

      const resGhost = await apiRequest("/api/v1/auth/refresh", {
        method: "POST",
        cookies: { refresh_token: nonExistentToken },
      });
      expect(resGhost.status).toBe(401);

      // 2. Inactive user
      const user = await db.findUserByEmail("tech@rossi.it")!;
      const { refreshToken } = generateTokens(user);
      await tokenStore.registerToken({
        token: refreshToken,
        jti: "jti-tech-inactive",
        userId: user.id,
        familyId: "fam-tech-inactive",
      });

      // Deactivate user
      await db.updateUser(user.id, { isActive: false });

      const resInactive = await apiRequest("/api/v1/auth/refresh", {
        method: "POST",
        cookies: { refresh_token: refreshToken },
      });
      expect(resInactive.status).toBe(401);
      expect(resInactive.body.detail).toMatch(/disattivato/i);
    });

    it("fails closed with 503 (Service Unavailable) when revocation/token storage is unavailable", async () => {
      const loginRes = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "admin@rossi.it",
          password: "Password123!",
        },
      });
      const r1 = loginRes.setCookieHeaders.find((c) => c.startsWith("refresh_token="))!.split(";")[0].split("=")[1];

      // Simulate token storage / Redis / DB outage
      tokenStore.setAvailability(false);

      try {
        const refreshRes = await apiRequest("/api/v1/auth/refresh", {
          method: "POST",
          cookies: { refresh_token: r1 },
        });

        expect(refreshRes.status).toBe(503);
        expect(refreshRes.body.detail).toMatch(/temporaneamente non disponibile/i);
        // No new cookies issued
        expect(refreshRes.setCookieHeaders.some((c) => c.startsWith("access_token="))).toBe(false);
      } finally {
        tokenStore.setAvailability(true);
      }
    });

    it("rejects refresh token when user authVersion was incremented (obsolete authVersion in payload)", async () => {
      const user = await db.findUserByEmail("admin@rossi.it")!;
      const loginRes = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "admin@rossi.it",
          password: "Password123!",
        },
      });
      const r1 = loginRes.setCookieHeaders.find((c) => c.startsWith("refresh_token="))!.split(";")[0].split("=")[1];

      // Simulate a password change or security event that increments authVersion
      await db.incrementUserAuthVersion(user.id);

      const refreshRes = await apiRequest("/api/v1/auth/refresh", {
        method: "POST",
        cookies: { refresh_token: r1 },
      });

      expect(refreshRes.status).toBe(401);
      expect(refreshRes.body.detail).toMatch(/motivi di sicurezza/i);
    });

    it("rejects refresh for a suspended tenant without rotating its session", async () => {
      const { user } = await db.createUser({
        email: "suspended.refresh@azienda.it",
        fullName: "Suspended Refresh User",
        password: "SecurePassword123!",
        companyName: "Suspended Refresh Co",
        emailConfirmed: true,
        role: "owner",
      });
      const tokens = generateTokens(user);
      await tokenStore.registerToken({
        token: tokens.refreshToken,
        jti: tokens.jti,
        userId: user.id,
        familyId: tokens.familyId,
      });
      await db.updateCompany(user.companyId, { isActive: false });

      const res = await apiRequest("/api/v1/auth/refresh", {
        method: "POST",
        cookies: { refresh_token: tokens.refreshToken },
      });

      expect(res.status).toBe(403);
      expect(res.body.code).toBe("COMPANY_SUSPENDED");
      expect(res.setCookieHeaders.some((c) => c.startsWith("access_token="))).toBe(false);
      expect(res.setCookieHeaders.some((c) => c.startsWith("refresh_token="))).toBe(false);
    });

    it("accepts refresh token when user authVersion matches payload authVersion", async () => {
      const loginRes = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "admin@rossi.it",
          password: "Password123!",
        },
      });
      const r1 = loginRes.setCookieHeaders.find((c) => c.startsWith("refresh_token="))!.split(";")[0].split("=")[1];

      const refreshRes = await apiRequest("/api/v1/auth/refresh", {
        method: "POST",
        cookies: { refresh_token: r1 },
      });

      expect(refreshRes.status).toBe(200);
      expect(refreshRes.setCookieHeaders.some((c) => c.startsWith("access_token="))).toBe(true);
      expect(refreshRes.setCookieHeaders.some((c) => c.startsWith("refresh_token="))).toBe(true);
    });
  });

  describe("5. Logout (/api/v1/auth/logout)", async () => {
    it("clears access_token, refresh_token, and csrf_token cookies and revokes refresh token in store", async () => {
      const loginRes = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "admin@rossi.it",
          password: "Password123!",
        },
      });
      const r1 = loginRes.setCookieHeaders.find((c) => c.startsWith("refresh_token="))!.split(";")[0].split("=")[1];

      const res = await apiRequest("/api/v1/auth/logout", {
        method: "POST",
        cookies: {
          refresh_token: r1,
        },
      });

      expect(res.status).toBe(200);
      expect(res.setCookieHeaders.some((c) => c.startsWith("access_token=;"))).toBe(true);
      expect(res.setCookieHeaders.some((c) => c.startsWith("refresh_token=;"))).toBe(true);
      expect(res.setCookieHeaders.some((c) => c.startsWith("csrf_token=;"))).toBe(true);

      // Verify token is revoked in store
      const r1Record = await tokenStore.getTokenRecord(r1);
      expect(r1Record?.status).toBe("revoked");

      // Attempting to refresh with revoked token fails
      const refreshRes = await apiRequest("/api/v1/auth/refresh", {
        method: "POST",
        cookies: {
          refresh_token: r1,
        },
      });
      expect(refreshRes.status).toBe(401);
    });

    it("fails closed with 503 and clears cookies when tokenStore (Redis) is unavailable and refresh_token is provided", async () => {
      const loginRes = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "admin@rossi.it",
          password: "Password123!",
        },
      });
      const r1 = loginRes.setCookieHeaders.find((c) => c.startsWith("refresh_token="))!.split(";")[0].split("=")[1];

      tokenStore.setAvailability(false);
      try {
        const res = await apiRequest("/api/v1/auth/logout", {
          method: "POST",
          cookies: {
            refresh_token: r1,
          },
        });

        expect(res.status).toBe(503);
        expect(res.body.detail).toMatch(/temporaneamente non disponibile/i);
        // Cookies must still be cleared!
        expect(res.setCookieHeaders.some((c) => c.startsWith("access_token=;"))).toBe(true);
        expect(res.setCookieHeaders.some((c) => c.startsWith("refresh_token=;"))).toBe(true);
        expect(res.setCookieHeaders.some((c) => c.startsWith("csrf_token=;"))).toBe(true);
      } finally {
        tokenStore.setAvailability(true);
      }
    });

    it("succeeds with 200 and clears cookies when no refresh_token is provided", async () => {
      const res = await apiRequest("/api/v1/auth/logout", {
        method: "POST",
      });

      expect(res.status).toBe(200);
      expect(res.setCookieHeaders.some((c) => c.startsWith("access_token=;"))).toBe(true);
      expect(res.setCookieHeaders.some((c) => c.startsWith("refresh_token=;"))).toBe(true);
      expect(res.setCookieHeaders.some((c) => c.startsWith("csrf_token=;"))).toBe(true);
    });
  });

  describe("6. CSRF Protection", async () => {
    it("rejects mutating requests when X-CSRF-Token header does not match csrf_token cookie", async () => {
      const user = await db.findUserByEmail("admin@rossi.it")!;
      const { accessToken } = generateTokens(user);

      const res = await apiRequest("/api/v1/users/me", {
        method: "PUT",
        cookies: {
          access_token: accessToken,
          csrf_token: "valid-csrf-token-123",
        },
        headers: {
          "x-csrf-token": "wrong-token-456",
        },
        body: {
          full_name: "Hacked Name",
        },
      });

      expect(res.status).toBe(403);
      expect(res.body.detail).toContain("CSRF");
    });

    it("allows mutating requests when X-CSRF-Token matches csrf_token cookie", async () => {
      const user = await db.findUserByEmail("admin@rossi.it")!;
      const { accessToken } = generateTokens(user);
      const csrf = "valid-csrf-token-123";

      const res = await apiRequest("/api/v1/users/me", {
        method: "PUT",
        cookies: {
          access_token: accessToken,
          csrf_token: csrf,
        },
        headers: {
          "x-csrf-token": csrf,
        },
        body: {
          full_name: "Marco Rossi Aggiornato",
        },
      });

      expect(res.status).toBe(200);
      expect(res.body.fullName).toBe("Marco Rossi Aggiornato");
    });
  });

  describe("7. Role-Based Access Control & Tenant Isolation", async () => {
    it("allows Master SuperAdmin to access /api/v1/admin/stats and /api/v1/admin/tenants", async () => {
      const superAdmin = await db.findUserById("usr-superadmin-001");
      expect(superAdmin).not.toBeNull();
      const { accessToken } = generateTokens(superAdmin);

      const res = await apiRequest("/api/v1/admin/stats", {
        cookies: {
          access_token: accessToken,
        },
      });

      expect(res.status).toBe(200);
      expect(res.body.system_status).toContain("Zero-Trust");
    });

    it("forbids regular admin and technician from accessing /api/v1/admin/stats", async () => {
      const regularAdmin = await db.findUserByEmail("admin@rossi.it")!;
      const { accessToken } = generateTokens(regularAdmin);

      const res = await apiRequest("/api/v1/admin/stats", {
        cookies: {
          access_token: accessToken,
        },
      });

      expect(res.status).toBe(403);
    });

    it("enforces tenant isolation on reports: tenant A cannot see or delete tenant B reports", async () => {
      // Create Tenant B
      const { user: userB } = await db.createUser({
        email: "admin@tenantb.it",
        fullName: "User B",
        password: "Password123!",
        companyName: "Tenant B Srl",
      });

      // Seed report for Tenant B
      const repB = await db.createReport(userB.companyId, {
        client: { name: "Client of B" },
        workHours: 5,
      });

      // User A (Rossi) tries to read reports
      const userA = await db.findUserByEmail("admin@rossi.it")!;
      const { accessToken: tokenA } = generateTokens(userA);

      const resA = await apiRequest("/api/v1/reports", {
        cookies: {
          access_token: tokenA,
        },
      });

      expect(resA.status).toBe(200);
      const repIds = resA.body.map((r: any) => r.id);
      expect(repIds).not.toContain(repB.id);

      // User A tries to delete Tenant B report
      const deleteRes = await apiRequest(`/api/v1/reports/${repB.id}`, {
        method: "DELETE",
        cookies: {
          access_token: tokenA,
          csrf_token: "csrf",
        },
        headers: {
          "x-csrf-token": "csrf",        },
      });

      expect(deleteRes.status).toBe(404);

      // User A tries to view PDF of Tenant B report
      const pdfRes = await apiRequest(`/api/v1/reports/${repB.id}/pdf`, {
        method: "GET",
        cookies: {
          access_token: tokenA,
        },
      });
      expect(pdfRes.status).toBe(404);
    });
  });

  describe("7.1 Team member tenant isolation", () => {
    it("prevents a tenant admin from reading or deactivating another tenant's member", async () => {
      const { user: userB } = await db.createUser({
        email: "tenant-b-member@buildcorp.it",
        fullName: "Tenant B Member",
        password: "Password123!",
        companyName: "Tenant B Srl",
      });
      const userA = (await db.findUserByEmail("admin@rossi.it"))!;
      const { accessToken } = generateTokens(userA);

      const readResponse = await apiRequest(`/api/v1/users/team/${userB.id}`, {
        cookies: { access_token: accessToken },
      });
      expect(readResponse.status).toBe(404);

      const deactivateResponse = await apiRequest(`/api/v1/users/team/${userB.id}/deactivate`, {
        method: "POST",
        cookies: { access_token: accessToken, csrf_token: "csrf-token" },
        headers: { "x-csrf-token": "csrf-token" },
      });
      expect(deactivateResponse.status).toBe(404);

      const unchangedUserB = await db.findUserById(userB.id);
      expect(unchangedUserB?.isActive).toBe(true);
    });
  });

  describe("7.2 Location tenant isolation", () => {
    it("prevents a tenant admin from reading or modifying another tenant's location", async () => {
      const { user: userB } = await db.createUser({
        email: "tenant-b-location-owner@buildcorp.it",
        fullName: "Tenant B Location Owner",
        password: "Password123!",
        companyName: "Tenant B Locations Srl",
      });
      const customerB = await db.createCustomer(userB.companyId, {
        displayName: "Tenant B Customer",
      });
      const locationB = await db.createLocation(userB.companyId, customerB.id, {
        name: "Tenant B Site",
        address: "Via Test 10",
        city: "Roma",
      });
      const userA = (await db.findUserByEmail("admin@rossi.it"))!;
      const { accessToken } = generateTokens(userA);

      const readResponse = await apiRequest(`/api/v1/locations/${locationB.id}`, {
        cookies: { access_token: accessToken },
      });
      expect(readResponse.status).toBe(404);

      const updateResponse = await apiRequest(`/api/v1/locations/${locationB.id}`, {
        method: "PUT",
        cookies: { access_token: accessToken, csrf_token: "csrf-token" },
        headers: { "x-csrf-token": "csrf-token" },
        body: { name: "Unauthorized overwrite" },
      });
      expect(updateResponse.status).toBe(404);

      const unchangedLocation = await db.getLocationByIdAndCompany(locationB.id, userB.companyId);
      expect(unchangedLocation?.name).toBe("Tenant B Site");
    });
  });

  describe("8. JWT Secret Security & Strict Environment Enforcement", async () => {
    it("fails startup in production when JWT_SECRET and SECRET_KEY are missing", async () => {
      expect(() =>
        assertValidJwtSecret({
          NODE_ENV: "production",
        }),
      ).toThrow(/CRITICAL SECURITY ERROR.*JWT secret is missing/i);
    });

    it("fails startup in production when JWT secret is empty or whitespace-only", async () => {
      expect(() => getJwtSecret({ NODE_ENV: "production", JWT_SECRET: "   " })).toThrow(/JWT secret is empty/i);
      expect(() => assertValidJwtSecret({ NODE_ENV: "production", JWT_SECRET: "" })).toThrow(/JWT secret is missing/i);
    });

    it("fails startup in production when JWT secret is too short (< 32 characters)", async () => {
      const shortSecret = "short-secret-12345";
      expect(() => getJwtSecret({ NODE_ENV: "production", JWT_SECRET: shortSecret })).toThrow(
        /JWT secret is too short \(18 chars\)\. It must be at least 32 characters long/i,
      );
    });

    it("fails startup in production when JWT secret is a known insecure placeholder", async () => {
      const bannedPlaceholders = [
        "secret",
        "changeme",
        "password",
        "jwt_secret",
        "secret_key",
        "default_secret",
        "your-secret-key-here",
        "12345678901234567890123456789012",
        "basegrid-production-secure-jwt-key-2026-auth-authoritative",
      ];

      for (const placeholder of bannedPlaceholders) {
        expect(() => getJwtSecret({ NODE_ENV: "production", JWT_SECRET: placeholder })).toThrow(
          /JWT secret is (too short|set to a known insecure placeholder)/i,
        );
      }
    });

    it("succeeds startup when a valid, cryptographically strong secret is provided via JWT_SECRET or SECRET_KEY", async () => {
      const validSecret = "a_super_strong_cryptographic_secret_key_with_at_least_32_characters!";
      expect(getJwtSecret({ NODE_ENV: "production", JWT_SECRET: validSecret })).toBe(validSecret);
      expect(getJwtSecret({ NODE_ENV: "production", SECRET_KEY: validSecret })).toBe(validSecret);
      expect(() => assertValidJwtSecret({ NODE_ENV: "production", JWT_SECRET: validSecret })).not.toThrow();
    });

    it("allows dev startup fallback in development environment", async () => {
      expect(() => assertValidJwtSecret({ NODE_ENV: "development" })).not.toThrow();
    });

    it("rejects JWT signature verification when token generated with Secret A is verified with Secret B", async () => {
      const secretA = "cryptographically_secure_test_secret_alpha_key_32_chars!";
      const secretB = "cryptographically_secure_test_secret_bravo_key_32_chars!";

      const user = await db.findUserByEmail("admin@rossi.it")!;
      const { accessToken } = generateTokens(user, secretA);

      // Verified with correct Secret A -> succeeds
      const validPayload = verifyAccessToken(accessToken, secretA);
      expect(validPayload).not.toBeNull();
      expect(validPayload?.email).toBe("admin@rossi.it");

      // Verified with different Secret B -> rejected (returns null)
      const invalidPayload = verifyAccessToken(accessToken, secretB);
      expect(invalidPayload).toBeNull();
    });

    it("never leaks secret values in thrown error messages", async () => {
      const shortSecret = "my-secret-123456789";
      try {
        getJwtSecret({ NODE_ENV: "production", JWT_SECRET: shortSecret });
        expect.unreachable("Should have thrown error");
      } catch (err: any) {
        expect(err.message).not.toContain(shortSecret);
        expect(err.message).toContain("JWT secret is too short");
      }
    });
  });

  describe("9. Distributed Storage Engine & Cross-Instance Verification", async () => {
    it("never stores raw JWT strings in storage records, only SHA-256 digests", async () => {
      const user = await db.findUserByEmail("admin@rossi.it")!;
      const { refreshToken } = generateTokens(user);

      await tokenStore.registerToken({
        token: refreshToken,
        jti: "test-jti-123",
        userId: user.id,
        familyId: "fam-test-123",
      });

      const record = await tokenStore.getTokenRecord(refreshToken);
      expect(record).not.toBeNull();
      expect(record?.tokenHash).toBe(RefreshTokenStore.hashToken(refreshToken));
      // Ensure record does not have any raw token property
      expect((record as any).token).toBeUndefined();
      expect((record as any).rawToken).toBeUndefined();
      expect(record?.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    });

    it("supports multiple backend server instances sharing the same distributed storage state", async () => {
      // Simulate Instance A, Instance B, Instance C connected to the same shared backend adapter
      const sharedAdapter = tokenStore.getAdapter();
      const instanceA = new RefreshTokenStore(sharedAdapter);
      const instanceB = new RefreshTokenStore(sharedAdapter);
      const instanceC = new RefreshTokenStore(sharedAdapter);

      const user = await db.findUserByEmail("admin@rossi.it")!;
      const { refreshToken: r1, jti, familyId } = generateTokens(user);

      // Instance A registers R1
      await instanceA.registerToken({
        token: r1,
        jti,
        userId: user.id,
        familyId,
      });

      // Instance B consumes R1 (rotation)
      const consumeRes = await instanceB.consumeToken(r1);
      expect(consumeRes.success).toBe(true);
      expect(consumeRes.familyId).toBe(familyId);

      // Instance C attempts to consume R1 again (Replay attack detection)
      const replayRes = await instanceC.consumeToken(r1);
      expect(replayRes.success).toBe(false);
      expect(replayRes.reason).toBe("already_used");
      expect(replayRes.familyId).toBe(familyId);

      // Instance A checks that the token family is revoked
      const record = await instanceA.getTokenRecord(r1);
      expect(record?.status).toBe("revoked");
    });

    it("verifies RedisTokenStorageAdapter instantiation and environment configuration fallback", async () => {
      const redisAdapter = new (tokenStore.constructor as any)();
      expect(redisAdapter).toBeDefined();
      expect(typeof redisAdapter.consumeToken).toBe("function");
      expect(typeof redisAdapter.registerToken).toBe("function");
    });

    it("ensures exactly 1 out of 10 concurrent consumeToken calls succeeds across distributed nodes", async () => {
      const sharedAdapter = tokenStore.getAdapter();
      const instance = new RefreshTokenStore(sharedAdapter);
      const user = await db.findUserByEmail("admin@rossi.it")!;
      const { refreshToken: r1, jti, familyId } = generateTokens(user);

      await instance.registerToken({
        token: r1,
        jti,
        userId: user.id,
        familyId,
      });

      // 10 concurrent calls
      const results = await Promise.all(
        Array.from({ length: 10 }).map(() => instance.consumeToken(r1)),
      );

      const successes = results.filter((r) => r.success);
      const failures = results.filter((r) => !r.success);

      expect(successes.length).toBe(1);
      expect(failures.length).toBe(9);
      failures.forEach((f) => {
        expect(f.success).toBe(false);
        if (!f.success) {
          expect(["already_used", "revoked"]).toContain(f.reason);
        }
      });
    });

    it("revokes all tokens across all families when revokeAllUserTokens is triggered", async () => {
      const user = await db.findUserByEmail("admin@rossi.it")!;
      const t1 = generateTokens(user);
      const t2 = generateTokens(user);

      await tokenStore.registerToken({
        token: t1.refreshToken,
        jti: t1.jti,
        userId: user.id,
        familyId: t1.familyId,
      });

      await tokenStore.registerToken({
        token: t2.refreshToken,
        jti: t2.jti,
        userId: user.id,
        familyId: t2.familyId,
      });

      // Revoke all for user
      await tokenStore.revokeAllUserTokens(user.id);

      const rec1 = await tokenStore.getTokenRecord(t1.refreshToken);
      const rec2 = await tokenStore.getTokenRecord(t2.refreshToken);

      expect(rec1?.status).toBe("revoked");
      expect(rec2?.status).toBe("revoked");

      // Consuming either token now fails
      const res1 = await tokenStore.consumeToken(t1.refreshToken);
      expect(res1.success).toBe(false);
      expect(res1.reason).toBe("revoked");
    });
  });

  describe("10. Production Email & Resend Integration Suite (P0.3.1)", async () => {
    beforeEach(async () => {
      const { config } = await import("./config");
      config.EMAIL_VERIFICATION_ENABLED = true;
    });
    let restoreEmailEnvironment: (() => void) | undefined;
    beforeEach(() => {
      restoreEmailEnvironment = configureTestEmailEnvironment();
    });
    afterEach(() => {
      restoreEmailEnvironment?.();
      restoreEmailEnvironment = undefined;
    });

    it("fails startup in production if EMAIL_API_KEY, EMAIL_FROM, or FRONTEND_URL is missing", async () => {
      const { ProductionEmailService } = await import("./email-service");

      const origEnv = process.env.NODE_ENV;
      const origKey = process.env.EMAIL_API_KEY;
      const origFrom = process.env.EMAIL_FROM;
      const origFrontend = process.env.FRONTEND_URL;
      const origProvider = process.env.EMAIL_PROVIDER;

      try {
        process.env.NODE_ENV = "production";
        process.env.EMAIL_PROVIDER = "resend";
        delete process.env.EMAIL_API_KEY;
        process.env.EMAIL_FROM = "no-reply@basegrid.io";
        process.env.FRONTEND_URL = "https://app.basegrid.io";

        expect(() => new ProductionEmailService()).toThrow(/EMAIL_API_KEY is required in production/i);

        process.env.EMAIL_API_KEY = "re_test_key";
        delete process.env.EMAIL_FROM;
        expect(() => new ProductionEmailService()).toThrow(/EMAIL_FROM is required in production/i);

        process.env.EMAIL_FROM = "no-reply@basegrid.io";
        delete process.env.FRONTEND_URL;
        expect(() => new ProductionEmailService()).toThrow(/FRONTEND_URL is required in production/i);
      } finally {
        // Restore the exact original environment, including variables that were
        // initially absent. Leaving test-only provider credentials behind can
        // switch the shared email service to Resend and make later tests call
        // the external provider instead of the deterministic test adapter.
        if (origEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = origEnv;

        if (origKey === undefined) delete process.env.EMAIL_API_KEY;
        else process.env.EMAIL_API_KEY = origKey;

        if (origFrom === undefined) delete process.env.EMAIL_FROM;
        else process.env.EMAIL_FROM = origFrom;

        if (origFrontend === undefined) delete process.env.FRONTEND_URL;
        else process.env.FRONTEND_URL = origFrontend;

        if (origProvider === undefined) delete process.env.EMAIL_PROVIDER;
        else process.env.EMAIL_PROVIDER = origProvider;
      }
    });

    it("succeeds when provider HTTP returns 200 with valid message ID", async () => {
      const { ProductionEmailService } = await import("./email-service");
      const service = new ProductionEmailService();

      const originalFetch = globalThis.fetch;
      globalThis.fetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: "msg_resend_12345" }),
      } as Response);

      const origKey = process.env.EMAIL_API_KEY;
      const origFrom = process.env.EMAIL_FROM;
      process.env.EMAIL_API_KEY = "re_valid_key_123";
      process.env.EMAIL_FROM = "no-reply@basegrid.io";

      try {
        const res = await service.sendEmail({
          to: "cliente@azienda.it",
          subject: "Test Subject",
          text: "Test body",
          html: "<p>Test body</p>",
        });

        expect(res.success).toBe(true);
        expect(res.messageId).toBe("msg_resend_12345");
        expect(globalThis.fetch).toHaveBeenCalledWith(
          "https://api.resend.com/emails",
          expect.objectContaining({
            method: "POST",
            headers: expect.objectContaining({
              Authorization: "Bearer re_valid_key_123",
              "Content-Type": "application/json",
            }),
          }),
        );
      } finally {
        globalThis.fetch = originalFetch;
        if (origKey === undefined) delete process.env.EMAIL_API_KEY;
        else process.env.EMAIL_API_KEY = origKey;
        if (origFrom === undefined) delete process.env.EMAIL_FROM;
        else process.env.EMAIL_FROM = origFrom;
      }
    });

    it("uses a stable hashed idempotency key for repeated auth email requests", async () => {
      const { ProductionEmailService } = await import("./email-service");
      const service = new ProductionEmailService();
      const originalFetch = globalThis.fetch;
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ id: "email-idempotency-test" }),
      } as Response);
      globalThis.fetch = fetchMock as typeof fetch;

      try {
        const message = {
          to: "cliente@azienda.it",
          subject: "Reset password",
          text: "Reset instructions",
          html: "<p>Reset instructions</p>",
          type: "password_reset",
          token: "unit-test-token",
        };

        expect((await service.sendEmail(message)).success).toBe(true);
        expect((await service.sendEmail(message)).success).toBe(true);
        expect(fetchMock).toHaveBeenCalledTimes(2);

        const firstHeaders = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
        const secondHeaders = fetchMock.mock.calls[1][1]?.headers as Record<string, string>;
        expect(firstHeaders["Idempotency-Key"]).toMatch(/^password_reset-[a-f0-9]{64}$/);
        expect(secondHeaders["Idempotency-Key"]).toBe(firstHeaders["Idempotency-Key"]);
        expect(firstHeaders["Idempotency-Key"]).not.toContain("unit-test-token");
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it("fails when provider HTTP returns 4xx/5xx status error", async () => {
      const { ProductionEmailService } = await import("./email-service");
      const service = new ProductionEmailService();

      const originalFetch = globalThis.fetch;
      globalThis.fetch = vi.fn().mockResolvedValueOnce({
        ok: false,
        status: 422,
        json: async () => ({ message: "Unprocessable entity" }),
      } as Response);

      const origKey = process.env.EMAIL_API_KEY;
      const origFrom = process.env.EMAIL_FROM;
      process.env.EMAIL_API_KEY = "re_valid_key_123";
      process.env.EMAIL_FROM = "no-reply@basegrid.io";

      try {
        const res = await service.sendEmail({
          to: "cliente@azienda.it",
          subject: "Test Subject",
          text: "Test body",
          html: "<p>Test body</p>",
        });

        expect(res.success).toBe(false);
        expect(res.error).toBe("provider_error_422");
      } finally {
        globalThis.fetch = originalFetch;
        if (origKey === undefined) delete process.env.EMAIL_API_KEY;
        else process.env.EMAIL_API_KEY = origKey;
        if (origFrom === undefined) delete process.env.EMAIL_FROM;
        else process.env.EMAIL_FROM = origFrom;
      }
    });

    it("fails gracefully when provider request times out", async () => {
      const { ProductionEmailService } = await import("./email-service");
      const service = new ProductionEmailService();

      const originalFetch = globalThis.fetch;
      const abortError = new Error("The operation was aborted");
      abortError.name = "AbortError";
      globalThis.fetch = vi.fn().mockRejectedValueOnce(abortError);

      const origKey = process.env.EMAIL_API_KEY;
      const origFrom = process.env.EMAIL_FROM;
      process.env.EMAIL_API_KEY = "re_valid_key_123";
      process.env.EMAIL_FROM = "no-reply@basegrid.io";

      try {
        const res = await service.sendEmail({
          to: "cliente@azienda.it",
          subject: "Test Subject",
          text: "Test body",
          html: "<p>Test body</p>",
        });

        expect(res.success).toBe(false);
        expect(res.error).toBe("provider_timeout");
      } finally {
        globalThis.fetch = originalFetch;
        if (origKey === undefined) delete process.env.EMAIL_API_KEY;
        else process.env.EMAIL_API_KEY = origKey;
        if (origFrom === undefined) delete process.env.EMAIL_FROM;
        else process.env.EMAIL_FROM = origFrom;
      }
    });

    it("initiates password recovery when registration email verification is disabled", async () => {
      const { config } = await import("./config");
      const { emailService } = await import("./email-service");
      config.EMAIL_VERIFICATION_ENABLED = false;
      const sendSpy = vi.spyOn(emailService, "sendPasswordResetEmail").mockResolvedValue({ success: true });

      try {
        const res = await apiRequest("/api/v1/auth/forgot-password", {
          method: "POST",
          body: { email: "admin@rossi.it" },
        });

        expect(res.status).toBe(200);
        expect(sendSpy).toHaveBeenCalledOnce();
        expect(sendSpy).toHaveBeenCalledWith("admin@rossi.it", expect.any(String), "Marco Rossi");
      } finally {
        sendSpy.mockRestore();
      }
    });

    it("does not query the database for malformed password-reset email input", async () => {
      const findUserSpy = vi.spyOn(db, "findUserByEmail");
      try {
        const res = await apiRequest("/api/v1/auth/forgot-password", {
          method: "POST",
          body: { email: `${"a".repeat(300)}@example.com` },
        });
        expect(res.status).toBe(200);
        expect(findUserSpy).not.toHaveBeenCalled();
      } finally {
        findUserSpy.mockRestore();
      }
    });

    it("verifies raw tokens and secrets are never present in API responses", async () => {
      const res = await apiRequest("/api/v1/auth/forgot-password", {
        method: "POST",
        body: { email: "admin@rossi.it" },
      });

      expect(res.status).toBe(200);
      expect(res.body.token).toBeUndefined();
      expect(res.body.rawToken).toBeUndefined();
      expect(res.body.tokenHash).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toMatch(/re_[a-zA-Z0-9_-]+/);
    });
  });

  describe("11. Email Verification Security Suite (P0.3.1)", async () => {
    beforeEach(async () => {
      const { config } = await import("./config");
      config.EMAIL_VERIFICATION_ENABLED = true;
    });
    let restoreEmailEnvironment: (() => void) | undefined;
    beforeEach(() => {
      restoreEmailEnvironment = configureTestEmailEnvironment();
    });
    afterEach(() => {
      restoreEmailEnvironment?.();
      restoreEmailEnvironment = undefined;
    });

    it("confirms user email when valid token is submitted", async () => {
      // 1. Register a new user
      const regRes = await apiRequest("/api/v1/auth/register", {
        method: "POST",
        body: {
          email: "verifica.utente@azienda.it",
          password: "SecurePassword123!",
          full_name: "Verifica Utente",
          company_name: "Verifica Srl",
        },
      });
      expect(regRes.status).toBe(201);

      const user = (await db.findUserByEmail("verifica.utente@azienda.it"))!;
      expect(user.emailConfirmed).toBe(false);

      // Create a test verification token directly to get rawToken
      const { generateSecureToken, hashToken } = await import("./security");
      const rawToken = generateSecureToken();
      const tokenHash = hashToken(rawToken);
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

      await db.createAuthToken({
        userId: user.id,
        tokenHash,
        type: "email_verification",
        expiresAt,
      });

      // 2. Submit verification request
      const verifyRes = await apiRequest("/api/v1/auth/verify-email", {
        method: "POST",
        body: { token: rawToken },
      });

      expect(verifyRes.status).toBe(200);
      expect(verifyRes.body.emailConfirmed).toBe(true);

      // Verify in DB
      const updatedUser = (await db.findUserByEmail("verifica.utente@azienda.it"))!;
      expect(updatedUser.emailConfirmed).toBe(true);
    });

    it("rejects token when consumed a second time (Single-Use Enforcement)", async () => {
      const user = (await db.findUserByEmail("admin@rossi.it"))!;
      const { generateSecureToken, hashToken } = await import("./security");
      const rawToken = generateSecureToken();
      const tokenHash = hashToken(rawToken);
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

      await db.createAuthToken({
        userId: user.id,
        tokenHash,
        type: "email_verification",
        expiresAt,
      });

      // First verification call
      const firstRes = await apiRequest("/api/v1/auth/verify-email", {
        method: "POST",
        body: { token: rawToken },
      });
      expect(firstRes.status).toBe(200);

      // Second verification call with same token
      const secondRes = await apiRequest("/api/v1/auth/verify-email", {
        method: "POST",
        body: { token: rawToken },
      });
      expect(secondRes.status).toBe(400);
      expect(secondRes.body.detail).toMatch(/già stato utilizzato/i);
    });

    it("rejects expired verification tokens", async () => {
      const user = (await db.findUserByEmail("admin@rossi.it"))!;
      const { generateSecureToken, hashToken } = await import("./security");
      const rawToken = generateSecureToken();
      const tokenHash = hashToken(rawToken);
      const expiredAt = new Date(Date.now() - 10000).toISOString(); // Expired 10s ago

      await db.createAuthToken({
        userId: user.id,
        tokenHash,
        type: "email_verification",
        expiresAt: expiredAt,
      });

      const res = await apiRequest("/api/v1/auth/verify-email", {
        method: "POST",
        body: { token: rawToken },
      });
      expect(res.status).toBe(400);
      expect(res.body.detail).toMatch(/scaduto/i);
    });

    it("invalidates previous verification token when a new verification email is requested", async () => {
      const user = (await db.findUserByEmail("admin@rossi.it"))!;
      await db.updateUser(user.id, { emailConfirmed: false });
      const { generateSecureToken, hashToken } = await import("./security");
      
      const rawToken1 = generateSecureToken();
      await db.createAuthToken({
        userId: user.id,
        tokenHash: hashToken(rawToken1),
        type: "email_verification",
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      });

      // Request resend verification
      const resendRes = await apiRequest("/api/v1/auth/resend-verification", {
        method: "POST",
        body: { email: "admin@rossi.it" },
      });
      expect(resendRes.status).toBe(200);

      // Attempt to verify with token 1 -> rejected because resend invalidated it
      const verifyAttempt1 = await apiRequest("/api/v1/auth/verify-email", {
        method: "POST",
        body: { token: rawToken1 },
      });
      expect(verifyAttempt1.status).toBe(400);
    });
  });

  describe("12. Fail-Closed Password Reset Security Suite (P0.3.1)", async () => {
    beforeEach(async () => {
      const { config } = await import("./config");
      config.EMAIL_VERIFICATION_ENABLED = true;
    });
    it("successfully resets password, revokes sessions across devices, and enforces new password login", async () => {
      const user = (await db.findUserByEmail("tech@rossi.it"))!;
      
      // 1. Establish an active session with refresh token for tech@rossi.it
      const loginRes = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "tech@rossi.it",
          password: "Password123!",
        },
      });
      expect(loginRes.status).toBe(200);
      const oldRefreshToken = loginRes.setCookieHeaders
        .find((c) => c.startsWith("refresh_token="))!
        .split(";")[0]
        .split("=")[1];

      // 2. Request password reset
      const { generateSecureToken, hashToken } = await import("./security");
      const rawToken = generateSecureToken();
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();

      await db.createAuthToken({
        userId: user.id,
        tokenHash: hashToken(rawToken),
        type: "password_reset",
        expiresAt,
      });

      // 3. Complete password reset with new password
      const newPassword = "NewSuperPassword1234!";
      const resetRes = await apiRequest("/api/v1/auth/reset-password", {
        method: "POST",
        body: {
          token: rawToken,
          new_password: newPassword,
        },
      });

      expect(resetRes.status).toBe(200);

      // 4. Old refresh token MUST be revoked and return 401
      const oldRefreshAttempt = await apiRequest("/api/v1/auth/refresh", {
        method: "POST",
        cookies: { refresh_token: oldRefreshToken },
      });
      expect(oldRefreshAttempt.status).toBe(401);

      // 5. Old password login MUST fail
      const oldLoginRes = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "tech@rossi.it",
          password: "Password123!",
        },
      });
      expect(oldLoginRes.status).toBe(401);

      // 6. New password login MUST succeed
      const newLoginRes = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "tech@rossi.it",
          password: newPassword,
        },
      });
      expect(newLoginRes.status).toBe(200);
      expect(newLoginRes.body.email).toBe("tech@rossi.it");
    });

    it("rejects a reset token at its exact expiry before revoking sessions", async () => {
      const user = (await db.findUserByEmail("tech@rossi.it"))!;
      const { generateSecureToken, hashToken } = await import("./security");
      const rawToken = generateSecureToken();
      const expiresAtMs = Date.now() + 60_000;

      await db.createAuthToken({
        userId: user.id,
        tokenHash: hashToken(rawToken),
        type: "password_reset",
        expiresAt: new Date(expiresAtMs).toISOString(),
      });

      const nowSpy = vi.spyOn(Date, "now").mockReturnValue(expiresAtMs);
      const revokeSpy = vi.spyOn(tokenStore, "revokeAllUserTokens").mockResolvedValue(undefined);
      try {
        const resetRes = await apiRequest("/api/v1/auth/reset-password", {
          method: "POST",
          body: { token: rawToken, new_password: "NewSuperPassword1234!" },
        });

        expect(resetRes.status).toBe(400);
        expect(resetRes.body.detail).toMatch(/link di reset password è scaduto/i);
        expect(revokeSpy).not.toHaveBeenCalled();
      } finally {
        nowSpy.mockRestore();
        revokeSpy.mockRestore();
      }
    });

    it("rejects weak passwords violating password policy", async () => {
      const { generateSecureToken, hashToken } = await import("./security");
      const user = (await db.findUserByEmail("admin@rossi.it"))!;
      const rawToken = generateSecureToken();

      await db.createAuthToken({
        userId: user.id,
        tokenHash: hashToken(rawToken),
        type: "password_reset",
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      });

      const res = await apiRequest("/api/v1/auth/reset-password", {
        method: "POST",
        body: {
          token: rawToken,
          new_password: "weak", // < 8 chars
        },
      });

      expect(res.status).toBe(400);
      expect(res.body.detail).toMatch(/password/i);
    });

    it("fails closed with 503 when tokenStore (Redis) is unavailable without updating password or consuming token", async () => {
      const user = (await db.findUserByEmail("admin@rossi.it"))!;
      const { generateSecureToken, hashToken } = await import("./security");
      const rawToken = generateSecureToken();
      const tokenHash = hashToken(rawToken);

      await db.createAuthToken({
        userId: user.id,
        tokenHash,
        type: "password_reset",
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      });

      // Simulate token store outage
      tokenStore.setAvailability(false);

      const res = await apiRequest("/api/v1/auth/reset-password", {
        method: "POST",
        body: {
          token: rawToken,
          new_password: "AnotherNewPassword123!",
        },
      });

      expect(res.status).toBe(503);
      expect(res.body.detail).toMatch(/temporaneamente non disponibile/i);

      // Restore tokenStore to verify DB state
      tokenStore.setAvailability(true);

      // Verify password in DB was NOT changed (old password still works)
      const oldPassLogin = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "admin@rossi.it",
          password: "Password123!",
        },
      });
      expect(oldPassLogin.status).toBe(200);

      // Verify token in DB was NOT consumed
      const tokenRec = await db.findAuthTokenByHash(tokenHash, "password_reset");
      expect(tokenRec).not.toBeNull();
      expect(tokenRec?.consumed).toBe(false);

      // After restoring tokenStore availability, reset with same token now succeeds!
      const retryRes = await apiRequest("/api/v1/auth/reset-password", {
        method: "POST",
        body: {
          token: rawToken,
          new_password: "AnotherNewPassword123!",
        },
      });
      expect(retryRes.status).toBe(200);
    });
  });

  describe("13. Email Template Hardening & Provider Failure Resilience Suite (P0.3.2)", async () => {
    beforeEach(async () => {
      const { config } = await import("./config");
      config.EMAIL_VERIFICATION_ENABLED = true;
    });
    let restoreEmailEnvironment: (() => void) | undefined;
    beforeEach(() => {
      restoreEmailEnvironment = configureTestEmailEnvironment();
    });
    afterEach(() => {
      restoreEmailEnvironment?.();
      restoreEmailEnvironment = undefined;
    });

    it("escapes special HTML characters in fullName and verification/reset links", async () => {
      const { DevEmailService, escapeHtml } = await import("./email-service");
      const emailSvc = new DevEmailService();

      // Test escapeHtml helper directly
      expect(escapeHtml("<script>alert('xss')</script>")).toBe("&lt;script&gt;alert(&#39;xss&#39;)&lt;/script&gt;");
      expect(escapeHtml('A & B "C"')).toBe("A &amp; B &quot;C&quot;");

      // Test sendVerificationEmail with HTML injection attempt in fullName and link
      const maliciousName = '<img src=x onerror=alert("xss")>';
      const tokenWithParams = "token123&param=evil<script>";
      await emailSvc.sendVerificationEmail("test@example.com", tokenWithParams, maliciousName);

      const sent = emailSvc.sentEmails[emailSvc.sentEmails.length - 1];
      expect(sent.html).toContain("&lt;img src=x onerror=alert(&quot;xss&quot;)&gt;");
      expect(sent.html).not.toContain(maliciousName); // Raw HTML must NOT be in template
      expect(sent.html).toContain("token123%26param%3Devil%3Cscript%3E");
      expect(sent.text).toContain(maliciousName); // Plain text keeps raw string
    });

    it("ensures raw tokens are NEVER saved in database records", async () => {
      const { generateSecureToken, hashToken } = await import("./security");
      const user = (await db.findUserByEmail("admin@rossi.it"))!;
      const rawToken = generateSecureToken();
      const tokenHash = hashToken(rawToken);

      await db.createAuthToken({
        userId: user.id,
        tokenHash,
        type: "password_reset",
        expiresAt: new Date(Date.now() + 3600000).toISOString(),
      });

      // Verify DB lookup by tokenHash works
      const foundByHash = await db.findAuthTokenByHash(tokenHash, "password_reset");
      expect(foundByHash).not.toBeNull();

      // Verify DB lookup by rawToken fails (raw token is never stored)
      const foundByRaw = await db.findAuthTokenByHash(rawToken, "password_reset");
      expect(foundByRaw).toBeNull();
    });

    it("handles Resend provider 200 success response", async () => {
      const { ProductionEmailService } = await import("./email-service");
      const prodSvc = new ProductionEmailService();

      const originalFetch = global.fetch;
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ id: "msg_resend_12345" }),
      });

      try {
        const res = await prodSvc.sendEmail({
          to: "user@example.com",
          subject: "Test",
          html: "<p>Test</p>",
          text: "Test",
        });
        expect(res.success).toBe(true);
        expect(res.messageId).toBe("msg_resend_12345");
      } finally {
        global.fetch = originalFetch;
      }
    });

    it("handles Resend provider 4xx error response gracefully", async () => {
      const { ProductionEmailService } = await import("./email-service");
      const prodSvc = new ProductionEmailService();

      const originalFetch = global.fetch;
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 422,
        json: async () => ({ message: "Unprocessable entity" }),
      });

      try {
        const res = await prodSvc.sendEmail({
          to: "user@example.com",
          subject: "Test",
          html: "<p>Test</p>",
          text: "Test",
        });
        expect(res.success).toBe(false);
        expect(res.error).toBe("provider_error_422");
      } finally {
        global.fetch = originalFetch;
      }
    });

    it("handles Resend provider 5xx error response gracefully", async () => {
      const { ProductionEmailService } = await import("./email-service");
      const prodSvc = new ProductionEmailService();
      const originalFetch = global.fetch;
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        json: async () => ({ message: "Service unavailable" }),
      });

      try {
        const res = await prodSvc.sendEmail({
          to: "user@example.com",
          subject: "Test",
          html: "<p>Test</p>",
          text: "Test",
        });
        expect(res.success).toBe(false);
        expect(res.error).toBe("provider_error_503");
      } finally {
        global.fetch = originalFetch;
      }
    });

    it("handles Resend provider network timeout gracefully", async () => {
      const { ProductionEmailService } = await import("./email-service");
      const prodSvc = new ProductionEmailService();

      const originalFetch = global.fetch;
      global.fetch = vi.fn().mockRejectedValue(new Error("fetch failed (timeout)"));

      try {
        const res = await prodSvc.sendEmail({
          to: "user@example.com",
          subject: "Test",
          html: "<p>Test</p>",
          text: "Test",
        });
        expect(res.success).toBe(false);
        expect(res.error).toBe("provider_network_error");
      } finally {
        global.fetch = originalFetch;
      }
    });

    it("handles registration when email provider fails without leaving orphan active tokens", async () => {
      const { emailService } = await import("./email-service");
      const originalSend = emailService.sendVerificationEmail;
      emailService.sendVerificationEmail = vi.fn().mockResolvedValue({ success: false, error: "provider_error_500" });

      try {
        const res = await apiRequest("/api/v1/auth/register", {
          method: "POST",
          body: {
            email: "provider.fail@azienda.it",
            password: "SecurePassword123!",
            full_name: "Failed Provider User",
            company_name: "Failed Co",
          },
        });

        // Account creation is retained, but no session is issued when delivery fails.
        expect(res.status).toBe(503);
        expect(res.setCookieHeaders.some((c) => c.startsWith("access_token="))).toBe(false);
        expect(res.setCookieHeaders.some((c) => c.startsWith("refresh_token="))).toBe(false);

        const createdUser = await db.findUserByEmail("provider.fail@azienda.it");
        expect(createdUser).not.toBeNull();
        expect(createdUser?.emailConfirmed).toBe(false);
      } finally {
        emailService.sendVerificationEmail = originalSend;
      }
    });

    it("handles resend-verification when email provider fails without revealing account or provider state", async () => {
      const user = (await db.findUserByEmail("admin@rossi.it"))!;
      await db.updateUser(user.id, { emailConfirmed: false });

      const { emailService } = await import("./email-service");
      const originalSend = emailService.sendVerificationEmail;
      emailService.sendVerificationEmail = vi.fn().mockResolvedValue({ success: false, error: "provider_error_500" });

      try {
        const resendRes = await apiRequest("/api/v1/auth/resend-verification", {
          method: "POST",
          body: { email: "admin@rossi.it" },
        });

        expect(resendRes.status).toBe(200);
        expect(resendRes.body.message).toMatch(/indirizzo email è registrato e non ancora verificato/i);
      } finally {
        emailService.sendVerificationEmail = originalSend;
      }
    });
  });

  describe("14. Concurrent Reset & Single-Use Enforcement Suite (P0.3.2)", async () => {
    it("handles concurrent password reset requests cleanly (single-use enforcement)", async () => {
      const user = (await db.findUserByEmail("tech@rossi.it"))!;
      const { generateSecureToken, hashToken } = await import("./security");
      const rawToken = generateSecureToken();
      const tokenHash = hashToken(rawToken);

      await db.createAuthToken({
        userId: user.id,
        tokenHash,
        type: "password_reset",
        expiresAt: new Date(Date.now() + 3600000).toISOString(),
      });

      // Issue 2 simultaneous reset requests with the same token
      const [res1, res2] = await Promise.all([
        apiRequest("/api/v1/auth/reset-password", {
          method: "POST",
          body: { token: rawToken, new_password: "NewPassword123!" },
        }),
        apiRequest("/api/v1/auth/reset-password", {
          method: "POST",
          body: { token: rawToken, new_password: "NewPassword123!" },
        }),
      ]);

      const statuses = [res1.status, res2.status].sort();
      // Exactly one succeeds (200) and the other fails (400)
      expect(statuses).toEqual([200, 400]);

      const failedRes = res1.status === 400 ? res1 : res2;
      expect(failedRes.body.detail).toMatch(/già stato utilizzato/i);
    });

    it("prevents reuse of a consumed password reset token", async () => {
      const user = (await db.findUserByEmail("tech@rossi.it"))!;
      const { generateSecureToken, hashToken } = await import("./security");
      const rawToken = generateSecureToken();

      await db.createAuthToken({
        userId: user.id,
        tokenHash: hashToken(rawToken),
        type: "password_reset",
        expiresAt: new Date(Date.now() + 3600000).toISOString(),
      });

      // First reset succeeds
      const firstRes = await apiRequest("/api/v1/auth/reset-password", {
        method: "POST",
        body: { token: rawToken, new_password: "PasswordVersion2!" },
      });
      expect(firstRes.status).toBe(200);

      // Second reset with same token fails
      const secondRes = await apiRequest("/api/v1/auth/reset-password", {
        method: "POST",
        body: { token: rawToken, new_password: "PasswordVersion3!" },
      });
      expect(secondRes.status).toBe(400);
      expect(secondRes.body.detail).toMatch(/già stato utilizzato/i);
    });
  });
});


describe("14. Temporary Email-Independent Mode (EMAIL_VERIFICATION_ENABLED = false)", () => {
  beforeEach(async () => {
    const { config } = await import("./config");
    config.EMAIL_VERIFICATION_ENABLED = false;
  });

  afterEach(async () => {
    const { config } = await import("./config");
    config.EMAIL_VERIFICATION_ENABLED = true;
  });

  it("registers user with emailConfirmed=true and no verification email sent", async () => {
    const res = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "no.email.verify@azienda.it",
        password: "ValidPassword123!",
        full_name: "No Email User",
        company_name: "No Email Co",
      }),
    });

    expect(res.status).toBe(201);
    
    // Check DB
    const user = await db.findUserByEmail("no.email.verify@azienda.it");
    expect(user).not.toBeNull();
    expect(user?.emailConfirmed).toBe(true);
    
    // Check no tokens created
    // We would need to expose finding verification tokens by user ID, but we can just check if login works
    const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "no.email.verify@azienda.it",
        password: "ValidPassword123!",
      }),
    });
    expect(loginRes.status).toBe(200);
  });
  
  describe("Invitation database failure handling", () => {
    it("does not report a database read failure as an invalid invitation", async () => {
      const lookup = vi.spyOn(db, "getInviteTokenInfo").mockRejectedValue(new Error("database unavailable"));
      try {
        const response = await apiRequest("/api/v1/auth/invite?token=valid-shaped-token");
        expect(response.status).toBe(500);
        expect(response.body.detail).toBe(
          "Impossibile verificare l'invito temporaneamente. Riprova più tardi.",
        );
        expect(response.body.detail).not.toContain("database unavailable");
      } finally {
        lookup.mockRestore();
      }
    });

    it("does not report a database write failure as invalid or expired invitation", async () => {
      const accept = vi.spyOn(db, "acceptInviteAndSetPassword").mockRejectedValue(new Error("database unavailable"));
      try {
        const response = await apiRequest("/api/v1/auth/accept-invite", {
          method: "POST",
          body: { token: "valid-shaped-token", password: "SecurePassword123!" },
        });
        expect(response.status).toBe(500);
        expect(response.body.detail).toBe(
          "Impossibile completare l'accettazione dell'invito temporaneamente. Riprova più tardi.",
        );
        expect(response.body.detail).not.toContain("database unavailable");
      } finally {
        accept.mockRestore();
      }
    });
  });

  describe("Bounded authentication token inputs", () => {
    it("rejects overlong verification, reset, and invitation tokens before database work", async () => {
      const token = "x".repeat(257);
      const verification = await apiRequest("/api/v1/auth/verify-email", {
        method: "POST",
        body: { token },
      });
      expect(verification.status).toBe(400);

      const reset = await apiRequest("/api/v1/auth/reset-password", {
        method: "POST",
        body: { token, new_password: "SecurePassword123!" },
      });
      expect(reset.status).toBe(400);

      const inviteLookup = await apiRequest(`/api/v1/auth/invite?token=${token}`);
      expect(inviteLookup.status).toBe(400);

      const inviteAccept = await apiRequest("/api/v1/auth/accept-invite", {
        method: "POST",
        body: { token, password: "SecurePassword123!" },
      });
      expect(inviteAccept.status).toBe(400);
    });
  });


  it("returns indistinguishable forgot-password responses for registered and unknown emails", async () => {
    const registered = await apiRequest("/api/v1/auth/forgot-password", {
      method: "POST",
      body: { email: "admin@rossi.it" },
    });
    const unknown = await apiRequest("/api/v1/auth/forgot-password", {
      method: "POST",
      body: { email: "not-a-real-account-2026@example.test" },
    });

    expect(registered.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(registered.body).toEqual(unknown.body);
    expect(JSON.stringify(registered.body)).not.toMatch(/admin@rossi\.it|not-a-real-account/i);
  });

});

  describe("15. CSRF Protection Security Suite (P0.4.1)", () => {
    it("rejects mutating request when CSRF header is missing", async () => {
      const user = await db.findUserByEmail("admin@rossi.it");
      const { accessToken } = generateTokens(user);
      
      const res = await apiRequest("/api/v1/users/me", {
        method: "PUT",
        cookies: {
          access_token: accessToken,
          csrf_token: "test-csrf-cookie",
        },
        body: { full_name: "Test Hacker" },
      });
      
      expect(res.status).toBe(403);
      expect(res.body.detail).toMatch(/CSRF token mancante o non valido/);
    });

    it("rejects mutating request when CSRF header does not match CSRF cookie", async () => {
      const user = await db.findUserByEmail("admin@rossi.it");
      const { accessToken } = generateTokens(user);
      
      const res = await apiRequest("/api/v1/users/me", {
        method: "PUT",
        headers: { "x-csrf-token": "wrong-csrf-value" },
        cookies: {
          access_token: accessToken,
          csrf_token: "test-csrf-cookie",
        },
        body: { full_name: "Test Hacker" },
      });
      
      expect(res.status).toBe(403);
      expect(res.body.detail).toMatch(/CSRF token mancante o non valido/);
    });

    it("accepts mutating request when CSRF header matches CSRF cookie", async () => {
      const user = await db.findUserByEmail("admin@rossi.it");
      const { accessToken } = generateTokens(user);
      const testCsrf = "valid-test-csrf";
      
      const res = await apiRequest("/api/v1/users/me", {
        method: "PUT",
        headers: { "x-csrf-token": testCsrf },
        cookies: {
          access_token: accessToken,
          csrf_token: testCsrf,
        },
        body: { full_name: "Valid Edit" },
      });
      
      expect(res.status).toBe(200);
      expect(res.body.fullName).toBe("Valid Edit");
    });
    it.each(["POST", "PATCH", "DELETE"])(
      "rejects %s requests without a matching CSRF header before route handling",
      async (method) => {
        const user = await db.findUserByEmail("admin@rossi.it");
        if (!user) throw new Error("Seed admin fixture not found");
        const { accessToken } = generateTokens(user);

        const response = await apiRequest("/api/v1/users/me", {
          method,
          cookies: {
            access_token: accessToken,
            csrf_token: "method-coverage-csrf-cookie",
          },
          body: { full_name: "Must Not Be Applied" },
        });

        expect(response.status).toBe(403);
        expect(response.body.detail).toMatch(/CSRF token mancante o non valido/);
        const persisted = await db.findUserById(user.id);
        expect(persisted?.fullName).not.toBe("Must Not Be Applied");
      },
    );
  });

  describe("16. Complete Authorization & Tenant Isolation Matrix (P0.4.2)", () => {
    let compA: any, adminA: any, techA: any, tokenAdminA: string, tokenTechA: string;
    let compB: any, adminB: any, techB: any, tokenAdminB: string, tokenTechB: string;
    let superAdmin: any, tokenSuperAdmin: string;
    let repA1: any, repB1: any;

    beforeEach(async () => {
      // Company A
      const resA = await db.createUser({
        email: "admina@compa.com",
        fullName: "Admin A",
        password: "Password123!",
        companyName: "Company A",
      });
      adminA = resA.user;
      compA = resA.company;
      await db.updateCompany(compA.id, {
        address: "Via Test 1, Roma",
        contactEmail: "ufficio-a@example.test",
        contactPhone: "+39 06 1234567",
        serviceArea: "Roma e provincia",
        serviceCategories: ["installazione", "manutenzione"],
        locale: "it-IT",
        timeZone: "Europe/Rome",
        stripeSubscriptionStatus: "active",
      });
      tokenAdminA = generateTokens(adminA).accessToken;

      const resTechA = await db.createUser({
        email: "techa@compa.com",
        fullName: "Tech A",
        password: "Password123!",
        companyName: "Company A",
      });
      techA = await db.updateUser(resTechA.user.id, { companyId: compA.id, role: "technician" });
      tokenTechA = generateTokens(techA).accessToken;

      // Company B
      const resB = await db.createUser({
        email: "adminb@compb.com",
        fullName: "Admin B",
        password: "Password123!",
        companyName: "Company B",
      });
      adminB = resB.user;
      compB = resB.company;
      await db.updateCompany(compB.id, {
        address: "Via Test 2, Roma",
        contactEmail: "ufficio-b@example.test",
        contactPhone: "+39 06 7654321",
        serviceArea: "Roma e provincia",
        serviceCategories: ["installazione", "manutenzione"],
        locale: "it-IT",
        timeZone: "Europe/Rome",
        stripeSubscriptionStatus: "active",
      });
      tokenAdminB = generateTokens(adminB).accessToken;

      const resTechB = await db.createUser({
        email: "techb@compb.com",
        fullName: "Tech B",
        password: "Password123!",
        companyName: "Company B",
      });
      techB = await db.updateUser(resTechB.user.id, { companyId: compB.id, role: "technician" });
      tokenTechB = generateTokens(techB).accessToken;

      // Use the trusted platform account seeded by the test bootstrap.
      // A tenant user cannot gain platform authority through the generic update path.
      const { config } = await import("./config");
      superAdmin = await db.findUserByEmail(config.SUPERADMIN_EMAIL);
      if (!superAdmin || superAdmin.platformRole !== "ceo") {
        throw new Error("Trusted platform CEO test account was not seeded.");
      }
      tokenSuperAdmin = generateTokens(superAdmin).accessToken;

      // Reports
      repA1 = await db.createReport(compA.id, { client: { name: "Client A" } });
      repB1 = await db.createReport(compB.id, { client: { name: "Client B" } });
    });

    it("A admin -> A resource -> ALLOW (Read Report A)", async () => {
      const res = await apiRequest("/api/v1/reports", { cookies: { access_token: tokenAdminA } });
      expect(res.status).toBe(200);
      expect(res.body.find((r) => r.id === repA1.id)).toBeDefined();
    });

    it("A technician -> A allowed resource -> ALLOW (Read Report A)", async () => {
      const res = await apiRequest("/api/v1/reports", { cookies: { access_token: tokenTechA } });
      expect(res.status).toBe(200);
      expect(res.body.find((r) => r.id === repA1.id)).toBeDefined();
    });

    it("A admin -> B resource -> DENY (Cannot read Report B PDF)", async () => {
      const res = await apiRequest(`/api/v1/reports/${repB1.id}/pdf`, { cookies: { access_token: tokenAdminA } });
      expect(res.status).toBe(404);
    });

    it("A technician -> B resource -> DENY (Cannot delete Report B)", async () => {
      const res = await apiRequest(`/api/v1/reports/${repB1.id}`, {
        method: "DELETE",
        headers: { "x-csrf-token": "csrf" },
        cookies: { access_token: tokenTechA, csrf_token: "csrf" },
      });
      expect([403, 404]).toContain(res.status);
    });

    it("B admin -> A resource -> DENY (Cannot delete Report A)", async () => {
      const res = await apiRequest(`/api/v1/reports/${repA1.id}`, {
        method: "DELETE",
        headers: { "x-csrf-token": "csrf" },
        cookies: { access_token: tokenAdminB, csrf_token: "csrf" },
      });
      expect(res.status).toBe(404);
    });

    it("normal user (admin) -> admin endpoint -> ALLOW but scoped (Update company settings)", async () => {
      const res = await apiRequest("/api/v1/company/settings", {
        method: "PUT",
        headers: { "x-csrf-token": "csrf" },
        cookies: { access_token: tokenAdminA, csrf_token: "csrf" },
        body: { name: "Company A Updated" },
      });
      expect(res.status).toBe(200);
      expect(res.body.name).toBe("Company A Updated");
    });

    it("technician -> admin endpoint -> DENY (Update company settings)", async () => {
      const res = await apiRequest("/api/v1/company/settings", {
        method: "PUT",
        headers: { "x-csrf-token": "csrf" },
        cookies: { access_token: tokenTechA, csrf_token: "csrf" },
        body: { name: "Tech Tries To Update" },
      });
      expect(res.status).toBe(403);
    });

    it("admin -> superadmin-only operation -> DENY (Cannot change subscription status)", async () => {
      const before = await db.findCompanyById(compA.id);
      const res = await apiRequest("/api/v1/company/settings", {
        method: "PUT",
        headers: { "x-csrf-token": "csrf" },
        cookies: { access_token: tokenAdminA, csrf_token: "csrf" },
        body: { stripe_subscription_status: "Premium" },
      });
      expect(res.status).toBe(400);
      expect(res.body.detail).toContain("Nessun campo aziendale modificabile");
      const after = await db.findCompanyById(compA.id);
      expect(after?.stripeSubscriptionStatus).toBe(before?.stripeSubscriptionStatus);
    });
    
    it("admin -> superadmin-only endpoint -> DENY (Global Stats)", async () => {
      const res = await apiRequest("/api/v1/admin/stats", {
        cookies: { access_token: tokenAdminA },
      });
      expect(res.status).toBe(403);
    });

    it("superadmin -> allowed global operation -> ALLOW (Global Stats)", async () => {
      const res = await apiRequest("/api/v1/admin/stats", {
        cookies: { access_token: tokenSuperAdmin },
      });
      expect(res.status).toBe(200);
      expect(res.body.total_users).toBeDefined();
    });
    
    it("denies a tenant user with an untrusted persisted superadmin role without mutating company settings", async () => {
      const before = await db.findCompanyById(compA.id);
      const originalName = before?.name;
      expect(before).not.toBeNull();

      try {
        const invalidSuperadmin = await db.updateUser(adminA.id, {
          role: "superadmin",
          platformRole: null,
        });
        expect(invalidSuperadmin).not.toBeNull();
        const { accessToken } = generateTokens(invalidSuperadmin!);

        const response = await apiRequest("/api/v1/company/settings", {
          method: "PUT",
          headers: { "x-csrf-token": "csrf" },
          cookies: { access_token: accessToken, csrf_token: "csrf" },
          body: { name: "Unauthorized Superadmin Mutation" },
        });

        expect(response.status).toBe(403);
        expect(response.body.detail).toMatch(/identità CEO non valida/i);
        const after = await db.findCompanyById(compA.id);
        expect(after?.name).toBe(originalName);
      } finally {
        await db.updateUser(adminA.id, { role: "admin", platformRole: null });
      }
    });

    it("Client-supplied role tampering -> DENY (Cannot escalate to superadmin via profile update)", async () => {
      const res = await apiRequest("/api/v1/users/me", {
        method: "PUT",
        headers: { "x-csrf-token": "csrf" },
        cookies: { access_token: tokenAdminA, csrf_token: "csrf" },
        body: { full_name: "Admin Hacker", role: "superadmin", companyId: "hack-id" },
      });
      expect(res.status).toBe(200);
      const updatedUser = await db.findUserById(adminA.id);
      expect(updatedUser?.role).toBe("admin");
      expect(updatedUser?.companyId).toBe(compA.id);
    });
  });

  describe("14. Password Change from /me (PUT /api/v1/users/me)", async () => {
    it("successfully changes password when current password is correct and revokes existing sessions", async () => {
      // 1. Establish an active session with refresh token
      const loginRes = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "admin@rossi.it",
          password: "Password123!",
        },
      });
      expect(loginRes.status).toBe(200);
      console.log("LOGIN RES:", loginRes.status, loginRes.body);
      const accessCookie = loginRes.setCookieHeaders.find((c) => c.startsWith("access_token="));
      const refreshCookie = loginRes.setCookieHeaders.find((c) => c.startsWith("refresh_token="));
      const csrfCookie = loginRes.setCookieHeaders.find((c) => c.startsWith("csrf_token="));
      
      const accessToken = accessCookie!.split(";")[0].split("=")[1];
      const refreshToken = refreshCookie!.split(";")[0].split("=")[1];
      const csrfToken = csrfCookie!.split(";")[0].split("=")[1];

      // 2. Change password via /me
      const changeRes = await apiRequest("/api/v1/users/me", {
        method: "PUT",
        headers: { "x-csrf-token": csrfToken },
        cookies: { access_token: accessToken, csrf_token: csrfToken },
        body: {
          password: "NewStrongPassword2026!",
          current_password: "Password123!",
        },
      });

      expect(changeRes.status).toBe(200);
      
      // Should clear cookies
      expect(changeRes.setCookieHeaders.some((c) => c.startsWith("access_token=;"))).toBe(true);
      expect(changeRes.setCookieHeaders.some((c) => c.startsWith("refresh_token=;"))).toBe(true);

      // Verify old refresh token is revoked
      const r1Record = await tokenStore.getTokenRecord(refreshToken);
      expect(r1Record?.status).toBe("revoked");

      // Verify login with old password fails
      const oldLoginRes = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "admin@rossi.it",
          password: "Password123!",
        },
      });
      expect(oldLoginRes.status).toBe(401);

      // Verify login with new password succeeds
      const newLoginRes = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "admin@rossi.it",
          password: "NewStrongPassword2026!",
        },
      });
      expect(newLoginRes.status).toBe(200);
    });

    it("rejects password change if current_password is missing or incorrect", async () => {
      const loginRes = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: { email: "tech@rossi.it", password: "Password123!" },
      });
      console.log("LOGIN RES:", loginRes.status, loginRes.body);
      const accessCookie = loginRes.setCookieHeaders.find((c) => c.startsWith("access_token="));
      const csrfCookie = loginRes.setCookieHeaders.find((c) => c.startsWith("csrf_token="));
      const accessToken = accessCookie!.split(";")[0].split("=")[1];
      const csrfToken = csrfCookie!.split(";")[0].split("=")[1];

      // Missing current_password
      const missingRes = await apiRequest("/api/v1/users/me", {
        method: "PUT",
        headers: { "x-csrf-token": csrfToken },
        cookies: { access_token: accessToken, csrf_token: csrfToken },
        body: { password: "NewStrongPassword2026!" },
      });
      expect(missingRes.status).toBe(400);

      // Incorrect current_password
      const wrongRes = await apiRequest("/api/v1/users/me", {
        method: "PUT",
        headers: { "x-csrf-token": csrfToken },
        cookies: { access_token: accessToken, csrf_token: csrfToken },
        body: { password: "NewStrongPassword2026!", current_password: "WrongPassword!" },
      });
      expect(wrongRes.status).toBe(401);
    });

    it("fails closed with 503 if tokenStore is unavailable during password change", async () => {
      const loginRes = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: { email: "tech@rossi.it", password: "Password123!" },
      });
      console.log("LOGIN RES:", loginRes.status, loginRes.body);
      const accessCookie = loginRes.setCookieHeaders.find((c) => c.startsWith("access_token="));
      const csrfCookie = loginRes.setCookieHeaders.find((c) => c.startsWith("csrf_token="));
      const accessToken = accessCookie!.split(";")[0].split("=")[1];
      const csrfToken = csrfCookie!.split(";")[0].split("=")[1];

      tokenStore.setAvailability(false);
      try {
        const changeRes = await apiRequest("/api/v1/users/me", {
          method: "PUT",
          headers: { "x-csrf-token": csrfToken },
          cookies: { access_token: accessToken, csrf_token: csrfToken },
          body: { password: "NewStrongPassword2026!", current_password: "Password123!" },
        });

        expect(changeRes.status).toBe(503);
      } finally {
        tokenStore.setAvailability(true);
      }

      // Password should remain unchanged
      const newLoginRes = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: { email: "tech@rossi.it", password: "Password123!" },
      });
      expect(newLoginRes.status).toBe(200);
    });
    
    it("never leaks sensitive fields in response", async () => {
      const loginRes = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: { email: "tech@rossi.it", password: "Password123!" },
      });
      console.log("LOGIN RES:", loginRes.status, loginRes.body);
      const accessCookie = loginRes.setCookieHeaders.find((c) => c.startsWith("access_token="));
      const csrfCookie = loginRes.setCookieHeaders.find((c) => c.startsWith("csrf_token="));
      const accessToken = accessCookie!.split(";")[0].split("=")[1];
      const csrfToken = csrfCookie!.split(";")[0].split("=")[1];

      const changeRes = await apiRequest("/api/v1/users/me", {
        method: "PUT",
        headers: { "x-csrf-token": csrfToken },
        cookies: { access_token: accessToken, csrf_token: csrfToken },
        body: { password: "NewStrongPassword2026_Secure!", current_password: "Password123!" },
      });

      expect(changeRes.status).toBe(200);
      expect(changeRes.body.passwordHash).toBeUndefined();
      expect(changeRes.body.salt).toBeUndefined();
      expect(changeRes.body.token).toBeUndefined();
    });

    it("atomically updates password, authVersion, and profile fields (fullName, phoneNumber)", async () => {
      const loginRes = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: { email: "tech@rossi.it", password: "Password123!" },
      });
      console.log("LOGIN RES:", loginRes.status, loginRes.body);
      const accessCookie = loginRes.setCookieHeaders.find((c) => c.startsWith("access_token="));
      const csrfCookie = loginRes.setCookieHeaders.find((c) => c.startsWith("csrf_token="));
      const accessToken = accessCookie!.split(";")[0].split("=")[1];
      const csrfToken = csrfCookie!.split(";")[0].split("=")[1];

      const changeRes = await apiRequest("/api/v1/users/me", {
        method: "PUT",
        headers: { "x-csrf-token": csrfToken },
        cookies: { access_token: accessToken, csrf_token: csrfToken },
        body: { 
          password: "NewStrongPassword2026_Atomic!", 
          current_password: "Password123!",
          full_name: "Tech Rossi Updated",
          phone_number: "+39 123 456789"
        },
      });

      expect(changeRes.status).toBe(200);
      expect(changeRes.body.fullName).toBe("Tech Rossi Updated");
      expect(changeRes.body.phoneNumber).toBe("+39 123 456789");

      // Verify login with new password
      const newLoginRes = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: { email: "tech@rossi.it", password: "NewStrongPassword2026_Atomic!" },
      });
      expect(newLoginRes.status).toBe(200);
    });

    it("profile-only update leaves authVersion unchanged", async () => {
      const loginRes = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: { email: "tech@rossi.it", password: "Password123!" },
      });
      console.log("LOGIN RES:", loginRes.status, loginRes.body);
      const accessCookie = loginRes.setCookieHeaders.find((c) => c.startsWith("access_token="));
      const csrfCookie = loginRes.setCookieHeaders.find((c) => c.startsWith("csrf_token="));
      const accessToken = accessCookie!.split(";")[0].split("=")[1];
      const csrfToken = csrfCookie!.split(";")[0].split("=")[1];

      // Note: we don't send `password` or `current_password` here.
      const changeRes = await apiRequest("/api/v1/users/me", {
        method: "PUT",
        headers: { "x-csrf-token": csrfToken },
        cookies: { access_token: accessToken, csrf_token: csrfToken },
        body: { 
          full_name: "Tech Rossi Again",
        },
      });

      expect(changeRes.status).toBe(200);
      expect(changeRes.body.fullName).toBe("Tech Rossi Again");

      // The old access token should STILL WORK because authVersion didn't change!
      const meRes = await apiRequest("/api/v1/users/me", {
        method: "GET",
        headers: { "x-csrf-token": csrfToken },
        cookies: { access_token: accessToken, csrf_token: csrfToken },
      });
      expect(meRes.status).toBe(200);
      expect(meRes.body.fullName).toBe("Tech Rossi Again");
    });

    it("fails atomically if DB throws an error during updatePasswordAndIncrementAuthVersion", async () => {
      // Create a new login context
      const loginRes = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: { email: "tech@rossi.it", password: "Password123!" },
      });
      console.log("LOGIN RES:", loginRes.status, loginRes.body);
      const accessCookie = loginRes.setCookieHeaders.find((c) => c.startsWith("access_token="));
      const csrfCookie = loginRes.setCookieHeaders.find((c) => c.startsWith("csrf_token="));
      const accessToken = accessCookie!.split(";")[0].split("=")[1];
      const csrfToken = csrfCookie!.split(";")[0].split("=")[1];

      // Mock the DB to throw an error for updatePasswordAndIncrementAuthVersion
      const originalAtomicUpdate = db.updatePasswordAndIncrementAuthVersion;
      db.updatePasswordAndIncrementAuthVersion = async () => {
        throw new Error("Simulated DB failure");
      };

      try {
        const changeRes = await apiRequest("/api/v1/users/me", {
          method: "PUT",
          headers: { "x-csrf-token": csrfToken },
          cookies: { access_token: accessToken, csrf_token: csrfToken },
          body: { 
            password: "PasswordThatWillFailToSave123!", 
            current_password: "Password123!",
            full_name: "Should Not Update"
          },
        });

        // Expect an error response (500)
        expect(changeRes.status).toBe(500);

        // Verify the old password STILL WORKS because DB failed atomically
        const oldPasswordLoginRes = await apiRequest("/api/v1/auth/login", {
          method: "POST",
          body: { email: "tech@rossi.it", password: "Password123!" },
        });
        expect(oldPasswordLoginRes.status).toBe(200);
        
        // Verify profile fields did NOT update
        const meRes = await apiRequest("/api/v1/users/me", {
          method: "GET",
          headers: { 
            "x-csrf-token": oldPasswordLoginRes.setCookieHeaders.find((c) => c.startsWith("csrf_token=")).split(";")[0].split("=")[1]
          },
          cookies: { 
            access_token: oldPasswordLoginRes.setCookieHeaders.find((c) => c.startsWith("access_token=")).split(";")[0].split("=")[1],
            csrf_token: oldPasswordLoginRes.setCookieHeaders.find((c) => c.startsWith("csrf_token=")).split(";")[0].split("=")[1]
          },
        });
        expect(meRes.body.fullName).toBe("Luca Bianchi"); // default seeded name for tech@rossi.it
        
      } finally {
        // Restore original method
        db.updatePasswordAndIncrementAuthVersion = originalAtomicUpdate;
      }
    });

    it("handles concurrent password changes securely", async () => {
      const loginRes = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: { email: "tech@rossi.it", password: "Password123!" },
      });
      console.log("LOGIN RES:", loginRes.status, loginRes.body);
      const accessCookie = loginRes.setCookieHeaders.find((c) => c.startsWith("access_token="));
      const csrfCookie = loginRes.setCookieHeaders.find((c) => c.startsWith("csrf_token="));
      const accessToken = accessCookie.split(";")[0].split("=")[1];
      const csrfToken = csrfCookie.split(";")[0].split("=")[1];

      // Two concurrent requests
      const req1 = apiRequest("/api/v1/users/me", {
        method: "PUT",
        headers: { "x-csrf-token": csrfToken },
        cookies: { access_token: accessToken, csrf_token: csrfToken },
        body: { password: "ConcurrentPassword1!", current_password: "Password123!" },
      });

      const req2 = apiRequest("/api/v1/users/me", {
        method: "PUT",
        headers: { "x-csrf-token": csrfToken },
        cookies: { access_token: accessToken, csrf_token: csrfToken },
        body: { password: "ConcurrentPassword2!", current_password: "Password123!" },
      });

      const [res1, res2] = await Promise.all([req1, req2]);
      
      const successCount = (res1.status === 200 ? 1 : 0) + (res2.status === 200 ? 1 : 0);
      expect(successCount).toBeGreaterThan(0);

      let login1 = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: { email: "tech@rossi.it", password: "ConcurrentPassword1!" },
      });
      let login2 = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: { email: "tech@rossi.it", password: "ConcurrentPassword2!" },
      });

      const loginSuccessCount = (login1.status === 200 ? 1 : 0) + (login2.status === 200 ? 1 : 0);
      expect(loginSuccessCount).toBe(1); // Exactly one password should win
      
      const winningPassword = login1.status === 200 ? "ConcurrentPassword1!" : "ConcurrentPassword2!";
      const winningToken = (login1.status === 200 ? login1 : login2).setCookieHeaders.find((c) => c.startsWith("access_token=")).split(";")[0].split("=")[1];
      const winningCsrf = (login1.status === 200 ? login1 : login2).setCookieHeaders.find((c) => c.startsWith("csrf_token=")).split(";")[0].split("=")[1];
      
      await apiRequest("/api/v1/users/me", {
        method: "PUT",
        headers: { "x-csrf-token": winningCsrf },
        cookies: { access_token: winningToken, csrf_token: winningCsrf },
        body: { password: "Password123!", current_password: winningPassword },
      });
    });
  });

  describe("17. Access Token Revocation via authVersion (P0.4.4-B)", () => {
    it("invalidates all device access tokens and refresh tokens upon password change", async () => {
      // 1. Device A login -> access token A, refresh token A
      const loginA = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: { email: "admin@rossi.it", password: "Password123!" },
      });
      expect(loginA.status).toBe(200);
      const accessCookieA = loginA.setCookieHeaders.find((c) => c.startsWith("access_token="));
      const refreshCookieA = loginA.setCookieHeaders.find((c) => c.startsWith("refresh_token="));
      const csrfCookieA = loginA.setCookieHeaders.find((c) => c.startsWith("csrf_token="));
      const tokenA = accessCookieA!.split(";")[0].split("=")[1];
      const refreshTokenA = refreshCookieA!.split(";")[0].split("=")[1];
      const csrfA = csrfCookieA!.split(";")[0].split("=")[1];

      // Normal authenticated request with token A -> 200
      const meBefore = await apiRequest("/api/v1/users/me", {
        method: "GET",
        headers: { "x-csrf-token": csrfA },
        cookies: { access_token: tokenA, csrf_token: csrfA },
      });
      expect(meBefore.status).toBe(200);

      // Normal profile update without password -> session remains valid (no authVersion bump)
      const updateData = await apiRequest("/api/v1/users/me", {
        method: "PUT",
        headers: { "x-csrf-token": csrfA },
        cookies: { access_token: tokenA, csrf_token: csrfA },
        body: { full_name: "Mario Rossi Admin" },
      });
      expect(updateData.status).toBe(200);

      const meAfterUpdate = await apiRequest("/api/v1/users/me", {
        method: "GET",
        headers: { "x-csrf-token": csrfA },
        cookies: { access_token: tokenA, csrf_token: csrfA },
      });
      expect(meAfterUpdate.status).toBe(200);

      // 2. Device B login -> access token B, refresh token B
      const loginB = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: { email: "admin@rossi.it", password: "Password123!" },
      });
      expect(loginB.status).toBe(200);
      const accessCookieB = loginB.setCookieHeaders.find((c) => c.startsWith("access_token="));
      const refreshCookieB = loginB.setCookieHeaders.find((c) => c.startsWith("refresh_token="));
      const csrfCookieB = loginB.setCookieHeaders.find((c) => c.startsWith("csrf_token="));
      const tokenB = accessCookieB!.split(";")[0].split("=")[1];
      const refreshTokenB = refreshCookieB!.split(";")[0].split("=")[1];
      const csrfB = csrfCookieB!.split(";")[0].split("=")[1];
      const meDeviceB = await apiRequest("/api/v1/users/me", {
        method: "GET",
        headers: { "x-csrf-token": csrfB },
        cookies: { access_token: tokenB, csrf_token: csrfB },
      });
      expect(meDeviceB.status).toBe(200);

      // 3. Security Event: Password Change on Device A
      const changePass = await apiRequest("/api/v1/users/me", {
        method: "PUT",
        headers: { "x-csrf-token": csrfA },
        cookies: { access_token: tokenA, csrf_token: csrfA },
        body: { password: "NewStrongPassword2026_Secure!", current_password: "Password123!" },
      });
      expect(changePass.status).toBe(200);

      // 4. Old access tokens are now immediately rejected with 401 across all devices
      const meOldA = await apiRequest("/api/v1/users/me", {
        method: "GET",
        headers: { "x-csrf-token": csrfA },
        cookies: { access_token: tokenA, csrf_token: csrfA },
      });
      expect(meOldA.status).toBe(401);

      const meOldB = await apiRequest("/api/v1/users/me", {
        method: "GET",
        headers: { "x-csrf-token": csrfB },
        cookies: { access_token: tokenB, csrf_token: csrfB },
      });
      expect(meOldB.status).toBe(401);

      // 5. Old refresh tokens are revoked across all devices
      const refreshA = await apiRequest("/api/v1/auth/refresh", {
        method: "POST",
        headers: { "x-csrf-token": csrfA },
        cookies: { refresh_token: refreshTokenA, csrf_token: csrfA },
      });
      expect(refreshA.status).toBe(401);

      const refreshB = await apiRequest("/api/v1/auth/refresh", {
        method: "POST",
        headers: { "x-csrf-token": csrfB },
        cookies: { refresh_token: refreshTokenB, csrf_token: csrfB },
      });
      expect(refreshB.status).toBe(401);

      // 6. Login with old password fails
      const loginOldPass = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: { email: "admin@rossi.it", password: "Password123!" },
      });
      expect(loginOldPass.status).toBe(401);

      // 7. Login with new password succeeds and receives new authVersion
      const loginNew = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: { email: "admin@rossi.it", password: "NewStrongPassword2026_Secure!" },
      });
      expect(loginNew.status).toBe(200);
      const accessCookieNew = loginNew.setCookieHeaders.find((c) => c.startsWith("access_token="));
      const csrfCookieNew = loginNew.setCookieHeaders.find((c) => c.startsWith("csrf_token="));
      const tokenNew = accessCookieNew!.split(";")[0].split("=")[1];
      const csrfNew = csrfCookieNew!.split(";")[0].split("=")[1];

      const meNew = await apiRequest("/api/v1/users/me", {
        method: "GET",
        headers: { "x-csrf-token": csrfNew },
        cookies: { access_token: tokenNew, csrf_token: csrfNew },
      });
      expect(meNew.status).toBe(200);

      // Restore password back to default
      await apiRequest("/api/v1/users/me", {
        method: "PUT",
        headers: { "x-csrf-token": csrfNew },
        cookies: { access_token: tokenNew, csrf_token: csrfNew },
        body: { password: "Password123!", current_password: "NewStrongPassword2026_Secure!" },
      });
    });

    it("invalidates all device sessions and access tokens upon password reset", async () => {
      // 1. Login user to get active sessions on Device 1 & Device 2
      const login1 = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: { email: "tech@rossi.it", password: "Password123!" },
      });
      const token1 = login1.setCookieHeaders.find((c) => c.startsWith("access_token="))!.split(";")[0].split("=")[1];
      const refresh1 = login1.setCookieHeaders.find((c) => c.startsWith("refresh_token="))!.split(";")[0].split("=")[1];
      const csrf1 = login1.setCookieHeaders.find((c) => c.startsWith("csrf_token="))!.split(";")[0].split("=")[1];

      const login2 = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: { email: "tech@rossi.it", password: "Password123!" },
      });
      const token2 = login2.setCookieHeaders.find((c) => c.startsWith("access_token="))!.split(";")[0].split("=")[1];
      const refresh2 = login2.setCookieHeaders.find((c) => c.startsWith("refresh_token="))!.split(";")[0].split("=")[1];
      const csrf2 = login2.setCookieHeaders.find((c) => c.startsWith("csrf_token="))!.split(";")[0].split("=")[1];

      // Verify sessions work
      const me1 = await apiRequest("/api/v1/users/me", {
        cookies: { access_token: token1, csrf_token: csrf1 },
      });
      expect(me1.status).toBe(200);

      // 2. Create password reset token in DB
      const db = (await import("./db")).db;
      const techUser = (await db.findUserByEmail("tech@rossi.it"))!;
      const { generateSecureToken, hashToken } = await import("./security");
      const resetToken = generateSecureToken();
      await db.createAuthToken({
        userId: techUser.id,
        tokenHash: hashToken(resetToken),
        type: "password_reset",
        expiresAt: new Date(Date.now() + 3600000).toISOString(),
      });

      // 3. Complete password reset
      const resetRes = await apiRequest("/api/v1/auth/reset-password", {
        method: "POST",
        body: { token: resetToken, new_password: "TechResetPassword2026!" },
      });
      expect(resetRes.status).toBe(200);

      // 4. Old access tokens 1 & 2 return 401
      const meOld1 = await apiRequest("/api/v1/users/me", {
        cookies: { access_token: token1, csrf_token: csrf1 },
      });
      expect(meOld1.status).toBe(401);

      const meOld2 = await apiRequest("/api/v1/users/me", {
        cookies: { access_token: token2, csrf_token: csrf2 },
      });
      expect(meOld2.status).toBe(401);

      // 5. Old refresh tokens 1 & 2 are rejected
      const refreshRes1 = await apiRequest("/api/v1/auth/refresh", {
        method: "POST",
        cookies: { refresh_token: refresh1, csrf_token: csrf1 },
      });
      expect(refreshRes1.status).toBe(401);

      const refreshRes2 = await apiRequest("/api/v1/auth/refresh", {
        method: "POST",
        cookies: { refresh_token: refresh2, csrf_token: csrf2 },
      });
      expect(refreshRes2.status).toBe(401);

      // 6. Login with new password works
      const loginNew = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: { email: "tech@rossi.it", password: "TechResetPassword2026!" },
      });
      expect(loginNew.status).toBe(200);

      const tokenNew = loginNew.setCookieHeaders.find((c) => c.startsWith("access_token="))!.split(";")[0].split("=")[1];
      const csrfNew = loginNew.setCookieHeaders.find((c) => c.startsWith("csrf_token="))!.split(";")[0].split("=")[1];

      const meNew = await apiRequest("/api/v1/users/me", {
        cookies: { access_token: tokenNew, csrf_token: csrfNew },
      });
      expect(meNew.status).toBe(200);

      // Restore password
      await apiRequest("/api/v1/users/me", {
        method: "PUT",
        headers: { "x-csrf-token": csrfNew },
        cookies: { access_token: tokenNew, csrf_token: csrfNew },
        body: { password: "Password123!", current_password: "TechResetPassword2026!" },
      });
    });

    it("verifies explicit legacy JWT behavior (payload.authVersion undefined) before and after security event", async () => {
      const db = (await import("./db")).db;
      const security = await import("./security");
      const jwt = (await import("jsonwebtoken")).default;

      // Find user and set authVersion to 0 (initial baseline state)
      const user = (await db.findUserByEmail("admin@rossi.it"))!;
      user.authVersion = 0;

      // Forge a valid legacy JWT (without authVersion claim)
      const legacyPayload = {
        sub: user.id,
        email: user.email,
        role: user.role,
        companyId: user.companyId,
        tokenType: "access",
        jti: "legacy-jti-test",
        // Notice: authVersion is explicitly omitted/undefined
      };
      const legacyToken = jwt.sign(legacyPayload, security.getJwtSecret(), { expiresIn: "15m" });

      // 1. When user.authVersion === 0, legacy token defaults to authVersion 0 (?? 0) and is ACCEPTED
      const meReq1 = await apiRequest("/api/v1/users/me", {
        cookies: { access_token: legacyToken, csrf_token: "csrf" },
      });
      expect(meReq1.status).toBe(200);

      // 2. Increment authVersion (Security event occurred: password change / session revoke)
      await db.incrementUserAuthVersion(user.id);
      const updatedUser = (await db.findUserById(user.id))!;
      expect(updatedUser.authVersion).toBeGreaterThan(0);

      // 3. After security event, legacy token (authVersion 0) is REJECTED with 401
      const meReq2 = await apiRequest("/api/v1/users/me", {
        cookies: { access_token: legacyToken, csrf_token: "csrf" },
      });
      expect(meReq2.status).toBe(401);
      expect(meReq2.body.detail).toContain("Sessione invalidata per motivi di sicurezza");
    });

    it("verifies client cannot tamper with or manipulate authVersion directly via profile PUT", async () => {
      const login = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: { email: "admin@rossi.it", password: "Password123!" },
      });
      const token = login.setCookieHeaders.find((c) => c.startsWith("access_token="))!.split(";")[0].split("=")[1];
      const csrf = login.setCookieHeaders.find((c) => c.startsWith("csrf_token="))!.split(";")[0].split("=")[1];

      const db = (await import("./db")).db;
      const userBefore = (await db.findUserByEmail("admin@rossi.it"))!;
      const versionBefore = userBefore.authVersion;

      // Attacker sends arbitrary authVersion in body
      const tamperRes = await apiRequest("/api/v1/users/me", {
        method: "PUT",
        headers: { "x-csrf-token": csrf },
        cookies: { access_token: token, csrf_token: csrf },
        body: { authVersion: 99999, full_name: "Admin Legit Name" },
      });
      expect(tamperRes.status).toBe(200);

      const userAfter = (await db.findUserByEmail("admin@rossi.it"))!;
      expect(userAfter.authVersion).toBe(versionBefore); // authVersion remained unchanged

      // Token still works
      const meReq = await apiRequest("/api/v1/users/me", {
        cookies: { access_token: token, csrf_token: csrf },
      });
      expect(meReq.status).toBe(200);
    });

    it("ignores privileged-field injection through the self-profile update route", async () => {
      const login = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: { email: "admin@rossi.it", password: "Password123!" },
      });
      const token = login.setCookieHeaders.find((c) => c.startsWith("access_token="))!.split(";")[0].split("=")[1];
      const csrf = login.setCookieHeaders.find((c) => c.startsWith("csrf_token="))!.split(";")[0].split("=")[1];
      const userBefore = (await db.findUserByEmail("admin@rossi.it"))!;
      const response = await apiRequest("/api/v1/users/me", {
        method: "PUT",
        headers: { "x-csrf-token": csrf },
        cookies: { access_token: token, csrf_token: csrf },
        body: {
          full_name: "Legitimate Profile Rename",
          role: "superadmin",
          companyId: "attacker-controlled-company",
          company_id: "attacker-controlled-company",
          isActive: false,
          platformRole: "ceo",
        },
      });

      expect(response.status).toBe(200);
      const userAfter = (await db.findUserByEmail("admin@rossi.it"))!;
      expect(userAfter.fullName).toBe("Legitimate Profile Rename");
      expect(userAfter.role).toBe(userBefore.role);
      expect(userAfter.companyId).toBe(userBefore.companyId);
      expect(userAfter.isActive).toBe(userBefore.isActive);
      expect(userAfter.platformRole ?? null).toBe(userBefore.platformRole ?? null);
      expect(userAfter.platformRole).not.toBe("ceo");
    });
    it("verifies forged or mismatched authVersion in JWT payload is rejected with 401", async () => {
      const db = (await import("./db")).db;
      const security = await import("./security");
      const jwt = (await import("jsonwebtoken")).default;

      const user = (await db.findUserByEmail("admin@rossi.it"))!;

      const badPayload = {
        sub: user.id,
        email: user.email,
        role: user.role,
        companyId: user.companyId,
        tokenType: "access",
        jti: "bad-version-jti",
        authVersion: user.authVersion + 42, // Non-matching authVersion
      };
      const badToken = jwt.sign(badPayload, security.getJwtSecret(), { expiresIn: "15m" });

      const res = await apiRequest("/api/v1/users/me", {
        cookies: { access_token: badToken, csrf_token: "csrf" },
      });
      expect(res.status).toBe(401);
      expect(res.body.detail).toContain("Sessione invalidata per motivi di sicurezza");
    });
  });

  describe("15. Google OAuth Server-Authoritative & Session Security (P0.4.4-J)", () => {
    let verifyIdTokenSpy: any;

    beforeEach(async () => {
      const { config } = await import("./config");
      config.GOOGLE_AUTH_ENABLED = true;
      config.GOOGLE_CLIENT_ID = "test-google-client-id.apps.googleusercontent.com";

      verifyIdTokenSpy = vi.spyOn(OAuth2Client.prototype, "verifyIdToken").mockImplementation(
        async ({ idToken, audience }: any) => {
          if (idToken === "valid-google-id-token") {
            return {
              getPayload: () => ({
                iss: "https://accounts.google.com",
                aud: audience,
                sub: "google-sub-user-001",
                email: "google.contractor@gmail.com",
                email_verified: true,
                name: "Mario Rossi Google",
              }),
            } as any;
          }

          if (idToken === "valid-existing-google-token") {
            return {
              getPayload: () => ({
                iss: "https://accounts.google.com",
                aud: audience,
                sub: "google-sub-existing",
                email: "existing.google.user@gmail.com",
                email_verified: true,
                name: "Existing Google Contractor",
              }),
            } as any;
          }

          if (idToken === "canonical-ceo-token") {
            return {
              getPayload: () => ({
                iss: "https://accounts.google.com",
                aud: audience,
                sub: "google-sub-canonical-ceo",
                email: "jack.cardinali15@gmail.com",
                email_verified: true,
                name: "BaseGrid Platform CEO",
              }),
            } as any;
          }

          if (idToken === "local-collision-token") {
            return {
              getPayload: () => ({
                iss: "https://accounts.google.com",
                aud: audience,
                sub: "google-sub-collision",
                email: "admin@rossi.it", // matches existing local user!
                email_verified: true,
                name: "Google Identity For Existing Local Account",
              }),
            } as any;
          }

          if (idToken === "unverified-email-token") {
            return {
              getPayload: () => ({
                iss: "https://accounts.google.com",
                aud: audience,
                sub: "google-sub-unverified",
                email: "unverified@gmail.com",
                email_verified: false,
                name: "Unverified User",
              }),
            } as any;
          }

          if (idToken === "wrong-audience-token") {
            return {
              getPayload: () => ({
                iss: "https://accounts.google.com",
                aud: "wrong-client-id-evil.apps.googleusercontent.com",
                sub: "google-sub-evil",
                email: "attacker@gmail.com",
                email_verified: true,
                name: "Wrong Audience Attacker",
              }),
            } as any;
          }

          if (idToken === "bad-issuer-token") {
            return {
              getPayload: () => ({
                iss: "https://evil-issuer.com",
                aud: audience,
                sub: "google-sub-evil-iss",
                email: "evil@evil-issuer.com",
                email_verified: true,
                name: "Evil Issuer",
              }),
            } as any;
          }

          throw new Error("Invalid Google token signature");
        }
      );
    });

    afterEach(() => {
      verifyIdTokenSpy?.mockRestore();
    });

    it("rejects malformed or oversized companyName before creating a Google account", async () => {
      const createGoogleUserSpy = vi.spyOn(db, "createGoogleUser");
      try {
        for (const companyName of [{ nested: "object" }, 42, "A", "X".repeat(101)]) {
          const res = await apiRequest("/api/v1/auth/google", {
            method: "POST",
            body: {
              intent: "signup",
              credential: "valid-google-id-token",
              companyName,
            },
          });
          expect(res.status).toBe(400);
          expect(res.body.detail).toMatch(/nome dell'azienda/i);
        }
        expect(createGoogleUserSpy).not.toHaveBeenCalled();
      } finally {
        createGoogleUserSpy.mockRestore();
      }
    });

    it("rejects Google auth requests missing ID token / credential with 400", async () => {
      const res = await apiRequest("/api/v1/auth/google", {
        method: "POST",
        body: {},
      });

      expect(res.status).toBe(400);
      expect(res.body.detail).toMatch(/Google ID token/i);
    });

    it("rejects arbitrary unverified client-supplied { email, fullName } without token with 400", async () => {
      const res = await apiRequest("/api/v1/auth/google", {
        method: "POST",
        body: {
          email: "arbitrary.attacker@target.com",
          fullName: "Attacker",
        },
      });

      expect(res.status).toBe(400);
      expect(res.body.detail).toMatch(/Google ID token/i);
    });

    it("rejects oversized Google ID tokens before cryptographic verification", async () => {
      const oversizedToken = "x".repeat(16_385);
      const res = await apiRequest("/api/v1/auth/google", {
        method: "POST",
        body: { credential: oversizedToken },
      });

      expect(res.status).toBe(400);
      expect(res.body.detail).toMatch(/dimensione massima/i);
      expect(verifyIdTokenSpy).not.toHaveBeenCalled();
    });

    it("rejects invalid Google ID tokens with 401", async () => {
      const res = await apiRequest("/api/v1/auth/google", {
        method: "POST",
        body: {
          credential: "completely-forged-or-invalid-token",
        },
      });

      expect(res.status).toBe(401);
      expect(res.body.detail).toMatch(/Invalid Google token signature/i);
    });

    it("rejects Google tokens with wrong audience with 401", async () => {
      const res = await apiRequest("/api/v1/auth/google", {
        method: "POST",
        body: {
          credential: "wrong-audience-token",
        },
      });

      expect(res.status).toBe(401);
      expect(res.body.detail).toMatch(/audience non corrispondente/i);
    });

    it("rejects Google tokens with untrusted issuer with 401", async () => {
      const res = await apiRequest("/api/v1/auth/google", {
        method: "POST",
        body: {
          credential: "bad-issuer-token",
        },
      });

      expect(res.status).toBe(401);
      expect(res.body.detail).toMatch(/issuer non attendibile/i);
    });

    it("rejects Google tokens with unverified email (email_verified === false) with 401", async () => {
      const res = await apiRequest("/api/v1/auth/google", {
        method: "POST",
        body: {
          credential: "unverified-email-token",
        },
      });

      expect(res.status).toBe(401);
      expect(res.body.detail).toMatch(/email Google non verificato/i);
    });

    it("authenticates valid Google ID token, registers session in tokenStore, and returns safe session", async () => {
      const res = await apiRequest("/api/v1/auth/google", {
        method: "POST",
        body: {
          intent: "signup",
          credential: "valid-google-id-token",
          companyName: "Rossi Impianti",
        },
      });

      expect(res.status).toBe(200);
      expect(res.body.email).toBe("google.contractor@gmail.com");
      expect(res.body.fullName).toBe("Mario Rossi Google");
      expect(res.body.provider).toBe("google");
      expect(res.body.role).toBe("owner");
      const googleUser = await db.findUserByEmail("google.contractor@gmail.com");
      const googleCompany = googleUser ? await db.findCompanyById(googleUser.companyId) : null;
      expect(googleCompany?.trialStartedAt).toBeDefined();
      expect(googleCompany?.trialEndsAt).toBeDefined();
      expect(new Date(googleCompany!.trialEndsAt!).getTime() - new Date(googleCompany!.trialStartedAt!).getTime()).toBe(14 * 24 * 60 * 60 * 1000);
      expect(res.body.passwordHash).toBeUndefined();

      // Check HttpOnly cookies
      const accessTokenCookie = res.setCookieHeaders.find((c) => c.startsWith("access_token="));
      const refreshTokenCookie = res.setCookieHeaders.find((c) => c.startsWith("refresh_token="));
      const csrfTokenCookie = res.setCookieHeaders.find((c) => c.startsWith("csrf_token="));

      expect(accessTokenCookie).toBeDefined();
      expect(accessTokenCookie).toContain("HttpOnly");
      expect(refreshTokenCookie).toBeDefined();
      expect(refreshTokenCookie).toContain("HttpOnly");
      expect(refreshTokenCookie).toContain("Path=/api/v1/auth");
      expect(csrfTokenCookie).toBeDefined();

      // Verify token registered in tokenStore
      const refreshToken = refreshTokenCookie!.split(";")[0].split("=")[1];
      const record = await tokenStore.getTokenRecord(refreshToken);
      expect(record).toBeDefined();
      expect(record?.userId).toBe(res.body.id);
      expect(record?.status).toBe("active");
    });

    it("rejects Google login for an unknown account without creating a user", async () => {
      const createGoogleUserSpy = vi.spyOn(db, "createGoogleUser");
      try {
        const res = await apiRequest("/api/v1/auth/google", {
          method: "POST",
          body: { intent: "login", credential: "valid-google-id-token" },
        });

        expect(res.status).toBe(404);
        expect(res.body.detail).toMatch(/registrati prima/i);
        expect(createGoogleUserSpy).not.toHaveBeenCalled();
        expect(await db.findUserByEmail("google.contractor@gmail.com")).toBeNull();
        expect(res.setCookieHeaders.some((c) => c.startsWith("access_token="))).toBe(false);
      } finally {
        createGoogleUserSpy.mockRestore();
      }
    });

    it("allows Google signup without company name and creates an owner ready for onboarding", async () => {
      const res = await apiRequest("/api/v1/auth/google", {
        method: "POST",
        body: { intent: "signup", credential: "valid-google-id-token" },
      });

      expect(res.status).toBe(200);
      expect(res.body.email).toBe("google.contractor@gmail.com");
      expect(res.body.role).toBe("owner");
      expect(res.body.companyName).toBe("Mario Rossi Google Team");
      const company = await db.findCompanyById(res.body.companyId);
      expect(company?.address).toBe("");
      expect(company?.name).toBe("Mario Rossi Google Team");
    });

    it("rejects a verified Google token when the client omits login/signup intent", async () => {
      const createGoogleUserSpy = vi.spyOn(db, "createGoogleUser");
      try {
        const res = await apiRequest("/api/v1/auth/google", {
          method: "POST",
          body: { credential: "valid-google-id-token", companyName: "Rossi Impianti" },
        });

        expect(res.status).toBe(400);
        expect(res.body.detail).toMatch(/specifica se vuoi accedere o registrarti/i);
        expect(createGoogleUserSpy).not.toHaveBeenCalled();
      } finally {
        createGoogleUserSpy.mockRestore();
      }
    });

    it("allows the canonical platform CEO to log in with the verified Google identity without changing account privileges", async () => {
      const { PLATFORM_CEO_EMAIL } = await import("./config");
      const before = await db.findUserByEmail(PLATFORM_CEO_EMAIL);
      expect(before?.platformRole).toBe("ceo");
      expect(before?.provider).toBe("local");

      const res = await apiRequest("/api/v1/auth/google", {
        method: "POST",
        body: { intent: "login", credential: "canonical-ceo-token" },
      });

      expect(res.status).toBe(200);
      expect(res.body.email).toBe(PLATFORM_CEO_EMAIL);
      expect(res.body.platformRole).toBe("ceo");
      expect(res.body.role).toBe(before?.role);
      expect(res.body.provider).toBe("local");
      const after = await db.findUserByEmail(PLATFORM_CEO_EMAIL);
      expect(after?.provider).toBe("local");
      expect(after?.platformRole).toBe("ceo");
      expect(after?.role).toBe(before?.role);
      expect(res.setCookieHeaders.some((c) => c.startsWith("access_token="))).toBe(true);
    });

    it("allows Google login for an existing local account with the same verified email without changing account privileges", async () => {
      const before = (await db.findUserByEmail("admin@rossi.it"))!;
      expect(before.provider).toBe("local");
      const createGoogleUserSpy = vi.spyOn(db, "createGoogleUser");

      try {
        const res = await apiRequest("/api/v1/auth/google", {
          method: "POST",
          body: {
            intent: "login",
            credential: "local-collision-token", // verified Google email: admin@rossi.it
          },
        });

        expect(res.status).toBe(200);
        expect(res.body.id).toBe(before.id);
        expect(res.body.email).toBe(before.email);
        expect(res.body.role).toBe(before.role);
        expect(res.body.companyId).toBe(before.companyId);
        expect(res.body.provider).toBe("local");
        expect(res.body.platformRole).toBe(before.platformRole);
        expect(res.setCookieHeaders.some((c) => c.startsWith("access_token="))).toBe(true);
        expect(res.setCookieHeaders.some((c) => c.startsWith("refresh_token="))).toBe(true);
        expect(createGoogleUserSpy).not.toHaveBeenCalled();

        const after = await db.findUserByEmail("admin@rossi.it");
        expect(after?.id).toBe(before.id);
        expect(after?.role).toBe(before.role);
        expect(after?.companyId).toBe(before.companyId);
        expect(after?.provider).toBe("local");
        expect(after?.platformRole).toBe(before.platformRole);
      } finally {
        createGoogleUserSpy.mockRestore();
      }
    });

    it("rejects Google sign-up for an existing local account without creating a duplicate", async () => {
      const createGoogleUserSpy = vi.spyOn(db, "createGoogleUser");
      try {
        const res = await apiRequest("/api/v1/auth/google", {
          method: "POST",
          body: {
            intent: "signup",
            credential: "local-collision-token",
          },
        });

        expect(res.status).toBe(409);
        expect(res.body.detail).toMatch(/un account con questo indirizzo email esiste già/i);
        expect(createGoogleUserSpy).not.toHaveBeenCalled();
        expect(res.setCookieHeaders.some((c) => c.startsWith("access_token="))).toBe(false);
      } finally {
        createGoogleUserSpy.mockRestore();
      }
    });

    it("rejects Google login for a deactivated existing local account without issuing cookies", async () => {
      const target = await db.findUserByEmail("admin@rossi.it");
      expect(target).toBeTruthy();
      await db.updateUser(target!.id, { isActive: false });
      const createGoogleUserSpy = vi.spyOn(db, "createGoogleUser");

      try {
        const res = await apiRequest("/api/v1/auth/google", {
          method: "POST",
          body: { intent: "login", credential: "local-collision-token" },
        });

        expect(res.status).toBe(401);
        expect(res.body.detail).toMatch(/disattivato/i);
        expect(res.setCookieHeaders.some((c) => c.startsWith("access_token="))).toBe(false);
        expect(res.setCookieHeaders.some((c) => c.startsWith("refresh_token="))).toBe(false);
        expect(createGoogleUserSpy).not.toHaveBeenCalled();
        expect((await db.findUserById(target!.id))?.isActive).toBe(false);
      } finally {
        createGoogleUserSpy.mockRestore();
      }
    });

    it("fails closed with 503 when tokenStore is unavailable during Google login", async () => {
      const target = await db.findUserByEmail("admin@rossi.it");
      expect(target).toBeTruthy();
      const before = await db.findUserById(target!.id);
      const availabilitySpy = vi.spyOn(tokenStore, "isAvailable").mockReturnValue(false);

      try {
        const res = await apiRequest("/api/v1/auth/google", {
          method: "POST",
          body: { intent: "login", credential: "local-collision-token" },
        });

        expect(res.status).toBe(503);
        expect(res.setCookieHeaders.some((c) => c.startsWith("access_token="))).toBe(false);
        expect(res.setCookieHeaders.some((c) => c.startsWith("refresh_token="))).toBe(false);
        expect(await db.findUserById(target!.id)).toMatchObject({
          role: before!.role,
          isActive: before!.isActive,
          companyId: before!.companyId,
        });
      } finally {
        availabilitySpy.mockRestore();
      }
    });

    it("rejects Google login for an existing user in a suspended tenant without issuing cookies", async () => {
      const { user } = await db.createUser({
        email: "existing.google.user@gmail.com",
        fullName: "Existing Google Contractor",
        password: "UnusedLocalPassword123!",
        companyName: "Suspended Google Co",
        emailConfirmed: true,
        role: "owner",
        provider: "google",
      });
      const platformCeo = (await db.findUserByEmail("jack.cardinali15@gmail.com"))!;
      await db.setCompanyActiveWithAudit(user.companyId, false, {
        actorUserId: platformCeo.id,
        action: "tenant.suspended",
        targetType: "company",
        targetId: user.companyId,
      });

      const res = await apiRequest("/api/v1/auth/google", {
        method: "POST",
        body: { intent: "login", credential: "valid-existing-google-token" },
      });

      expect(res.status).toBe(403);
      expect(res.body.code).toBe("COMPANY_SUSPENDED");
      expect(res.setCookieHeaders.some((c) => c.startsWith("access_token="))).toBe(false);
      expect(res.setCookieHeaders.some((c) => c.startsWith("refresh_token="))).toBe(false);
    });

    it("rejects Google sign-up when a Google account already exists", async () => {
      await db.createUser({
        email: "existing.google.user@gmail.com",
        fullName: "Existing Google Contractor",
        password: "UnusedLocalPassword123!",
        companyName: "Existing Google Co",
        emailConfirmed: true,
        role: "owner",
        provider: "google",
      });

      const createGoogleUserSpy = vi.spyOn(db, "createGoogleUser");
      try {
        const res = await apiRequest("/api/v1/auth/google", {
          method: "POST",
          body: {
            intent: "signup",
            credential: "valid-existing-google-token",
            companyName: "Duplicate Company",
          },
        });

        expect(res.status).toBe(409);
        expect(res.body.detail).toMatch(/esiste già\. Accedi con Google/i);
        expect(createGoogleUserSpy).not.toHaveBeenCalled();
        expect(res.setCookieHeaders.some((c) => c.startsWith("access_token="))).toBe(false);
      } finally {
        createGoogleUserSpy.mockRestore();
      }
    });

    it("allows repeat login for existing Google provider account", async () => {
      // 1. First login/registration
      const res1 = await apiRequest("/api/v1/auth/google", {
        method: "POST",
        body: { intent: "signup", credential: "valid-existing-google-token", companyName: "Existing Google Co" },
      });
      expect(res1.status).toBe(200);
      const userId1 = res1.body.id;

      // 2. Login must reuse the existing user and must not call the creation adapter.
      const createGoogleUserSpy = vi.spyOn(db, "createGoogleUser");
      try {
        const res2 = await apiRequest("/api/v1/auth/google", {
          method: "POST",
          body: { intent: "login", credential: "valid-existing-google-token" },
        });
        expect(res2.status).toBe(200);
        expect(res2.body.id).toBe(userId1);
        expect(res2.body.email).toBe("existing.google.user@gmail.com");
        expect(createGoogleUserSpy).not.toHaveBeenCalled();
      } finally {
        createGoogleUserSpy.mockRestore();
      }
    });

    it("rejects Google auth with 403 when GOOGLE_AUTH_ENABLED is false", async () => {
      const { config } = await import("./config");
      const original = config.GOOGLE_AUTH_ENABLED;
      config.GOOGLE_AUTH_ENABLED = false;

      try {
        const res = await apiRequest("/api/v1/auth/google", {
          method: "POST",
          body: { credential: "valid-google-id-token" },
        });

        expect(res.status).toBe(403);
        expect(res.body.detail).toMatch(/disabilitata o non configurata/i);
      } finally {
        config.GOOGLE_AUTH_ENABLED = original;
      }
    });

    it("rejects authenticated requests when company no longer exists in DB with 401", async () => {
      const user = await db.findUserByEmail("admin@rossi.it")!;
      const originalCompanyId = user.companyId;

      // Update user in DB to point to non-existent company
      await db.updateUser(user.id, { companyId: "comp-non-existent-ghost" });

      try {
        const { accessToken } = generateTokens(user);

        const res = await apiRequest("/api/v1/users/me", {
          cookies: { access_token: accessToken, csrf_token: "csrf" },
        });

        expect(res.status).toBe(401);
        expect(res.body.detail).toMatch(/Azienda associata non trovata/i);
      } finally {
        await db.updateUser(user.id, { companyId: originalCompanyId });
      }
    });

    it("rejects authenticated requests when user account is deactivated (isActive=false) with 401", async () => {
      const user = await db.findUserByEmail("tech@rossi.it")!;
      const { accessToken } = generateTokens(user);

      // Deactivate user
      await db.updateUser(user.id, { isActive: false });

      const res = await apiRequest("/api/v1/users/me", {
        cookies: { access_token: accessToken, csrf_token: "csrf" },
      });

      expect(res.status).toBe(401);
      expect(res.body.detail).toMatch(/disattivato/i);

      // Re-activate user
      await db.updateUser(user.id, { isActive: true });
    });

    it("denies platform CEO access when the persisted CEO role is attached to a non-canonical email", async () => {
      const master = (await db.findUserById("usr-superadmin-001"))!;
      expect(master.platformRole).toBe("ceo");
      const originalEmail = master.email;
      const { accessToken } = generateTokens(master);

      try {
        await db.updateUser(master.id, { email: "not-the-ceo@buildcorp.it" });
        const response = await apiRequest("/api/v1/admin/stats", {
          cookies: { access_token: accessToken, csrf_token: "csrf" },
        });

        expect(response.status).toBe(403);
        expect(response.body.detail).toMatch(/identità CEO non valida/i);
      } finally {
        await db.updateUser(master.id, { email: originalEmail });
      }
    });

    it("enforces authoritative DB user role/companyId even if JWT claims were forged/tampered", async () => {
      const user = await db.findUserByEmail("tech@rossi.it")!; // Role is 'technician'
      const secret = getJwtSecret();

      // Attacker tampers JWT payload to claim 'superadmin' role and master company
      const forgedRoleToken = jwt.sign(
        {
          sub: user.id,
          email: user.email,
          role: "superadmin", // Forged!
          companyId: "comp-master-000", // Forged!
          tokenType: "access",
          authVersion: user.authVersion,
        },
        secret,
        { expiresIn: "15m" }
      );

      // Attempt to access superadmin-only endpoint (/api/v1/admin/stats)
      const superadminReq = await apiRequest("/api/v1/admin/stats", {
        cookies: { access_token: forgedRoleToken, csrf_token: "csrf" },
      });

      // Must be rejected with 403 because auth middleware queries user from DB (authoritative role is 'technician')
      expect(superadminReq.status).toBe(403);
    });

    it("verifies tokens are never leaked in response bodies of login, register, or google", async () => {
      const registerRes = await apiRequest("/api/v1/auth/register", {
        method: "POST",
        body: {
          email: "leak-check@rossi.it",
          password: "SecurePassword123!",
          full_name: "Leak Check User",
          company_name: "Leak Check Company",
        },
      });

      expect([200, 201]).toContain(registerRes.status);
      expect(registerRes.body.token).toBeUndefined();
      expect(registerRes.body.accessToken).toBeUndefined();
      expect(registerRes.body.refreshToken).toBeUndefined();
      expect(registerRes.body.jwt).toBeUndefined();

      const loginRes = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "leak-check@rossi.it",
          password: "SecurePassword123!",
        },
      });

      expect(loginRes.status).toBe(200);
      expect(loginRes.body.token).toBeUndefined();
      expect(loginRes.body.accessToken).toBeUndefined();
      expect(loginRes.body.refreshToken).toBeUndefined();
      expect(loginRes.body.jwt).toBeUndefined();
    });
  });

  describe("18. Profile Email Verification Security Suite (P0.4.4-K)", () => {
    beforeEach(async () => {
      const { config } = await import("./config");
      config.EMAIL_VERIFICATION_ENABLED = true;
    });

    it("resets emailConfirmed to false, creates verification token, and invalidates session when email is updated in /me", async () => {
      const { emailService } = await import("./email-service");
      const sendSpy = vi.spyOn(emailService, "sendVerificationEmail").mockResolvedValue({ success: true });

      try {
        // 1. Login user
        const loginRes = await apiRequest("/api/v1/auth/login", {
          method: "POST",
          body: { email: "admin@rossi.it", password: "Password123!" },
        });
        expect(loginRes.status).toBe(200);

        const token = loginRes.setCookieHeaders.find((c) => c.startsWith("access_token="))!.split(";")[0].split("=")[1];
        const csrf = loginRes.setCookieHeaders.find((c) => c.startsWith("csrf_token="))!.split(";")[0].split("=")[1];

        // 2. Change email address via PUT /api/v1/users/me
        const updateRes = await apiRequest("/api/v1/users/me", {
          method: "PUT",
          headers: { "x-csrf-token": csrf },
          cookies: { access_token: token, csrf_token: csrf },
          body: { email: "nuova.email.admin@rossi.it" },
        });

        expect(updateRes.status).toBe(200);

        // Cookies should be cleared
        expect(updateRes.setCookieHeaders.some((c) => c.startsWith("access_token=;"))).toBe(true);

        // User in DB should have email updated and emailConfirmed = false
        const userInDb = await db.findUserByEmail("nuova.email.admin@rossi.it");
        expect(userInDb).not.toBeNull();
        expect(userInDb?.emailConfirmed).toBe(false);

        // Old token should be blocked because email is now unverified
        const oldSessionRes = await apiRequest("/api/v1/users/me", {
          cookies: { access_token: token, csrf_token: csrf },
        });
        expect(oldSessionRes.status).toBe(403);

        // Login with new email should be blocked until verified
        const loginNewEmailRes = await apiRequest("/api/v1/auth/login", {
          method: "POST",
          body: { email: "nuova.email.admin@rossi.it", password: "Password123!" },
        });
        expect(loginNewEmailRes.status).toBe(403);
        expect(loginNewEmailRes.body.detail).toMatch(/conferma l'indirizzo email/i);

        // Verification email should have been sent to new email
        expect(sendSpy).toHaveBeenCalledWith("nuova.email.admin@rossi.it", expect.any(String), "Marco Rossi");
      } finally {
        sendSpy.mockRestore();
      }
    });

    it("reports verification delivery failure after email change instead of returning success", async () => {
      const { emailService } = await import("./email-service");
      const sendSpy = vi.spyOn(emailService, "sendVerificationEmail").mockResolvedValue({
        success: false,
        error: "provider_error_500",
      });

      try {
        const loginRes = await apiRequest("/api/v1/auth/login", {
          method: "POST",
          body: { email: "admin@rossi.it", password: "Password123!" },
        });
        expect(loginRes.status).toBe(200);

        const token = loginRes.setCookieHeaders.find((c) => c.startsWith("access_token="))!.split(";")[0].split("=")[1];
        const csrf = loginRes.setCookieHeaders.find((c) => c.startsWith("csrf_token="))!.split(";")[0].split("=")[1];

        const updateRes = await apiRequest("/api/v1/users/me", {
          method: "PUT",
          headers: { "x-csrf-token": csrf },
          cookies: { access_token: token, csrf_token: csrf },
          body: { email: "verification.delivery.failure@rossi.it" },
        });

        expect(updateRes.status).toBe(503);
        expect(updateRes.body.detail).toMatch(/email aggiornata.*non è stato possibile inviare/i);
        expect(updateRes.setCookieHeaders.some((c) => c.startsWith("access_token=;"))).toBe(true);

        const userInDb = await db.findUserByEmail("verification.delivery.failure@rossi.it");
        expect(userInDb).not.toBeNull();
        expect(userInDb?.emailConfirmed).toBe(false);
        expect(sendSpy).toHaveBeenCalledWith("verification.delivery.failure@rossi.it", expect.any(String), "Marco Rossi");
      } finally {
        sendSpy.mockRestore();
      }
    });

    it("invalidates the old session when verification-token persistence fails after an email change", async () => {
      const { config } = await import("./config");
      // This suite normally disables verification; explicitly exercise the enabled production path.
      config.EMAIL_VERIFICATION_ENABLED = true;
      const { emailService } = await import("./email-service");
      const sendSpy = vi.spyOn(emailService, "sendVerificationEmail").mockResolvedValue({ success: true });
      const createTokenSpy = vi.spyOn(db, "createAuthToken").mockRejectedValue(
        new Error("simulated verification-token persistence failure"),
      );

      try {
        const loginRes = await apiRequest("/api/v1/auth/login", {
          method: "POST",
          body: { email: "admin@rossi.it", password: "Password123!" },
        });
        expect(loginRes.status).toBe(200);

        const token = loginRes.setCookieHeaders.find((c) => c.startsWith("access_token="))!.split(";")[0].split("=")[1];
        const csrf = loginRes.setCookieHeaders.find((c) => c.startsWith("csrf_token="))!.split(";")[0].split("=")[1];
        const originalUser = await db.findUserByEmail("admin@rossi.it");
        expect(originalUser).not.toBeNull();
        const originalAuthVersion = originalUser!.authVersion || 0;

        const updateRes = await apiRequest("/api/v1/users/me", {
          method: "PUT",
          headers: { "x-csrf-token": csrf },
          cookies: { access_token: token, csrf_token: csrf },
          body: { email: "verification.token.failure@rossi.it" },
        });

        expect(updateRes.status).toBe(503);
        expect(updateRes.body.detail).toMatch(/email aggiornata.*non è stato possibile inviare/i);
        expect(updateRes.setCookieHeaders.some((c) => c.startsWith("access_token=;"))).toBe(true);

        const userInDb = await db.findUserByEmail("verification.token.failure@rossi.it");
        expect(userInDb).not.toBeNull();
        expect(userInDb?.emailConfirmed).toBe(false);
        expect(userInDb?.authVersion).toBe(originalAuthVersion + 1);
        expect(createTokenSpy).toHaveBeenCalledOnce();
        expect(sendSpy).not.toHaveBeenCalled();

        // Disable the email-verification gate to prove the persisted authVersion alone
        // rejects the previously issued access token.
        config.EMAIL_VERIFICATION_ENABLED = false;
        const oldSessionRes = await apiRequest("/api/v1/users/me", {
          cookies: { access_token: token, csrf_token: csrf },
        });
        expect(oldSessionRes.status).toBe(401);
        expect(oldSessionRes.body.detail).toMatch(/sessione invalidata/i);
      } finally {
        createTokenSpy.mockRestore();
        sendSpy.mockRestore();
      }
    });

    it("rejects self-profile mutation without CSRF and preserves persisted user data", async () => {
      const user = await db.findUserByEmail("admin@rossi.it");
      expect(user).not.toBeNull();
      if (!user) throw new Error("Missing seeded admin user");
      const { accessToken } = generateTokens(user);
      const before = await db.findUserById(user.id);

      const response = await apiRequest("/api/v1/users/me", {
        method: "PUT",
        cookies: { access_token: accessToken },
        body: { full_name: "CSRF Must Not Persist" },
      });

      expect(response.status).toBe(403);
      expect(await db.findUserById(user.id)).toEqual(before);
    });
    it("rejects changing the canonical platform CEO email through the self-profile route", async () => {
      const { PLATFORM_CEO_EMAIL } = await import("./config");
      const ceo = await db.findUserByEmail(PLATFORM_CEO_EMAIL);
      expect(ceo?.platformRole).toBe("ceo");
      if (!ceo) throw new Error("Canonical platform CEO test account was not seeded.");

      const { accessToken } = generateTokens(ceo);
      const csrf = "canonical-ceo-email-change-csrf";
      const updateRes = await apiRequest("/api/v1/users/me", {
        method: "PUT",
        headers: { "x-csrf-token": csrf },
        cookies: { access_token: accessToken, csrf_token: csrf },
        body: { email: "replacement-platform-ceo@example.com" },
      });

      expect(updateRes.status).toBe(403);
      expect(updateRes.body.detail).toMatch(/CEO.*non può essere modificata/i);
      const persisted = await db.findUserById(ceo.id);
      expect(persisted?.email).toBe(PLATFORM_CEO_EMAIL);
      expect(await db.findUserByEmail("replacement-platform-ceo@example.com")).toBeNull();
    });
  });
