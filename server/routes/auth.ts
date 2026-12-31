import { Router, Request, Response } from "express";
import { asyncHandler } from "../async-handler";
import {
  generateCsrfToken,
  generateSecureToken,
  generateTokens,
  getCookieSettings,
  hashPassword,
  hashToken,
  isValidEmail,
  normalizeEmail,
  toSafeUserSession,
  validatePasswordPolicy,
  verifyGoogleIdToken,
  verifyPassword,
  verifyRefreshToken,
} from "../security";
import { db } from "../db";
import { tokenStore, StoreUnavailableError } from "../token-store";
import { authenticate } from "../middleware/auth";
import { emailService } from "../email-service";
import { config, PLATFORM_CEO_EMAIL } from "../config";
import { AppError } from "../errors";
import {
  loginLimiter,
  loginAccountLimiter,
  registerLimiter,
  refreshLimiter,
  forgotPasswordLimiter,
  forgotPasswordAccountLimiter,
  resetPasswordLimiter,
  googleAuthLimiter,
  verifyEmailLimiter,
  resendVerificationLimiter,
  resendVerificationAccountLimiter
} from "../rate-limiter";
import { TeamService } from "../services/team.service";
import { getRuntimeMode } from "../runtime-mode";

export const authRouter = Router();
const MAX_AUTH_TOKEN_LENGTH = 256;
const MAX_GOOGLE_ID_TOKEN_LENGTH = 16_384;
const teamService = new TeamService(db);

const isProduction = getRuntimeMode() === "production";
const cookieSettings = getCookieSettings(isProduction);

/**
 * POST /api/v1/auth/register
 * Creates a new user & company, creates persistent email verification token, sends verification email,
 * issues HttpOnly session & refresh cookies with rotation registration.
 */
authRouter.post("/register", registerLimiter, asyncHandler(async (req: any, res: any): Promise<void> => {
  try {
    const { email, password, full_name, company_name, phone_number } = req.body || {};

    if (!email || typeof email !== "string" || !password || typeof password !== "string" || !full_name || typeof full_name !== "string" || full_name.trim().length < 2 || full_name.trim().length > 100) {
      res.status(400).json({
        detail: "Campi obbligatori mancanti: email, password e full_name sono richiesti.",
      });
      return;
    }

    if (company_name !== undefined && typeof company_name !== "string") {
      res.status(400).json({ detail: "Il nome dell'azienda deve essere una stringa valida." });
      return;
    }
    const normalizedCompanyName =
      typeof company_name === "string" && company_name.trim().length > 0
        ? company_name.trim()
        : "BaseGrid Workspace";
    if (normalizedCompanyName.length < 2 || normalizedCompanyName.length > 100) {
      res.status(400).json({ detail: "Il nome dell'azienda deve contenere da 2 a 100 caratteri." });
      return;
    }

    const normalizedEmail = normalizeEmail(email);

    if (!isValidEmail(normalizedEmail)) {
      res.status(400).json({ detail: "Formato email non valido." });
      return;
    }

    const passwordValidation = validatePasswordPolicy(password);
    if (phone_number !== undefined && (typeof phone_number !== "string" || phone_number.trim().length > 20)) {
      res.status(400).json({ detail: "Numero di telefono non valido." });
      return;
    }
    if (!passwordValidation.valid) {
      res.status(400).json({ detail: passwordValidation.message || "Password non valida." });
      return;
    }

    // Check email uniqueness
    const existing = await db.findUserByEmail(normalizedEmail);
    if (existing) {
      res.status(409).json({ detail: "Email già registrata nel sistema. Effettua il login." });
      return;
    }

    const { user } = await db.createUser({
      email: normalizedEmail,
      fullName: full_name.trim(),
      password,
      companyName: normalizedCompanyName,
      phoneNumber: phone_number ? phone_number.trim() : undefined,
      emailConfirmed: !config.EMAIL_VERIFICATION_ENABLED,
      role: "owner",
    });

    if (config.EMAIL_VERIFICATION_ENABLED) {
      // Create persistent email verification token (single-use, expires in 24h)
      const rawVerificationToken = generateSecureToken();
      const verificationTokenHash = hashToken(rawVerificationToken);
      const verificationExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

      await db.createAuthToken({
        userId: user.id,
        tokenHash: verificationTokenHash,
        type: "email_verification",
        expiresAt: verificationExpiresAt,
      });

      // Do not issue a session until the email address has been verified.
      let emailSent = false;
      try {
        const emailRes = await emailService.sendVerificationEmail(user.email, rawVerificationToken, user.fullName);
        emailSent = emailRes.success;
      } catch {
        emailSent = false;
      }

      if (!emailSent) {
        await db.revokeActiveAuthTokens(user.id, "email_verification");
        res.status(503).json({
          detail: "Account creato, ma non è stato possibile inviare l'email di verifica. Riprova a richiedere l'invio.",
        });
        return;
      }

      res.status(201).json({
        message: "Registrazione completata. Controlla la tua email per verificare l'account prima di accedere.",
        emailVerificationRequired: true,
      });
      return;
    }

    const { accessToken, refreshToken, jti, familyId } = generateTokens(user);

    await tokenStore.registerToken({
      token: refreshToken,
      jti,
      userId: user.id,
      familyId,
    });

    const csrfToken = generateCsrfToken();

    // Set secure HttpOnly cookies
    res.cookie("access_token", accessToken, cookieSettings.accessCookie);
    res.cookie("refresh_token", refreshToken, cookieSettings.refreshCookie);
    res.cookie("csrf_token", csrfToken, cookieSettings.csrfCookie);

    // Return safe user session (NO tokens in response body)
    res.status(201).json(toSafeUserSession(user));
  } catch (error: any) {
    if (error instanceof StoreUnavailableError) {
      res.status(503).json({ detail: "Servizio di autenticazione temporaneamente non disponibile." });
      return;
    }
    if (error.message?.includes("already registered") || error.code === "23505") {
      res.status(409).json({ detail: "Email già registrata nel sistema. Effettua il login." });
      return;
    }
    res.status(500).json({ detail: "Errore interno durante la registrazione." });
  }
}));

/**
 * POST /api/v1/auth/verify-email
 * Verifies user's email address using single-use hashed verification token.
 */
authRouter.post("/verify-email", verifyEmailLimiter, asyncHandler(async (req: any, res: any): Promise<void> => {
  try {
    const { token } = req.body || {};

    if (!token || typeof token !== "string" || token.length > MAX_AUTH_TOKEN_LENGTH) {
      res.status(400).json({ detail: "Token di verifica mancante o non valido." });
      return;
    }

    const tokenHash = hashToken(token);
    const result = await db.verifyEmailWithToken(tokenHash);

    if (!result.success) {
      if (result.error === "already_used") {
        res.status(400).json({ detail: "Il link di verifica è già stato utilizzato." });
        return;
      }
      if (result.error === "expired_token") {
        res.status(400).json({ detail: "Il link di verifica è scaduto. Richiedi una nuova email di conferma." });
        return;
      }
      res.status(400).json({ detail: "Token di verifica non valido." });
      return;
    }

    const updatedUser = await db.findUserById(result.userId!);
    res.status(200).json({
      message: "Email verificata con successo.",
      emailConfirmed: true,
      user: updatedUser ? toSafeUserSession(updatedUser) : undefined,
    });
  } catch (error) {
    res.status(500).json({ detail: "Errore durante la verifica dell'email." });
  }
}));

/**
 * POST /api/v1/auth/resend-verification
 * Resends verification email with new single-use token. Responds identically to prevent email enumeration.
 */
authRouter.post("/resend-verification", [resendVerificationLimiter, resendVerificationAccountLimiter], asyncHandler(async (req: any, res: any): Promise<void> => {
  try {
    const { email } = req.body || {};
    if (email && typeof email === "string" && config.EMAIL_VERIFICATION_ENABLED && isValidEmail(normalizeEmail(email))) {
      const normalized = normalizeEmail(email);
      const user = await db.findUserByEmail(normalized);

      if (user && !user.emailConfirmed && user.isActive) {
        // Invalidate previous verification tokens
        await db.revokeActiveAuthTokens(user.id, "email_verification");

        const rawToken = generateSecureToken();
        const tokenHash = hashToken(rawToken);
        const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

        await db.createAuthToken({
          userId: user.id,
          tokenHash,
          type: "email_verification",
          expiresAt,
        });

        let emailSent = false;
        try {
          const emailRes = await emailService.sendVerificationEmail(user.email, rawToken, user.fullName);
          emailSent = emailRes.success;
        } catch {
          emailSent = false;
        }
        if (!emailSent) {
          try {
            await db.revokeActiveAuthTokens(user.id, "email_verification");
          } catch {
            // Keep the public response indistinguishable if provider/storage fails.
          }
        }
      }
    }

    // Always return 200 with uniform message to prevent enumeration
    res.status(200).json({
      message: "Se l'indirizzo email è registrato e non ancora verificato, riceverai a breve una nuova email di conferma.",
    });
  } catch {
    // Keep account state and provider/storage failures from becoming an enumeration signal.
    res.status(200).json({
      message: "Se l'indirizzo email è registrato e non ancora verificato, riceverai a breve una nuova email di conferma.",
    });
  }
}));

/**
 * POST /api/v1/auth/forgot-password
 * Initiates password reset flow. Responds indistinguishably to prevent user enumeration.
 */
authRouter.post("/forgot-password", [forgotPasswordLimiter, forgotPasswordAccountLimiter], asyncHandler(async (req: any, res: any): Promise<void> => {
  try {
    const { email } = req.body || {};
    if (!email || typeof email !== "string") {
      res.status(400).json({ detail: "L'indirizzo email è obbligatorio." });
      return;
    }

    const normalized = normalizeEmail(email);
    if (!isValidEmail(normalized)) {
      res.status(200).json({
        message: "Se l'indirizzo email è registrato nel sistema, riceverai a breve le istruzioni per reimpostare la password.",
      });
      return;
    }
    const user = await db.findUserByEmail(normalized);

    if (user && user.isActive) {
      // Invalidate existing active reset tokens for this user
      await db.revokeActiveAuthTokens(user.id, "password_reset");

      const rawToken = generateSecureToken();
      const tokenHash = hashToken(rawToken);

      // Short 1-hour expiration for password reset tokens
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();

      await db.createAuthToken({
        userId: user.id,
        tokenHash,
        type: "password_reset",
        expiresAt,
      });

      let emailSent = false;
      try {
        const emailRes = await emailService.sendPasswordResetEmail(user.email, rawToken, user.fullName);
        emailSent = emailRes.success;
      } catch {
        // Provider errors must not reveal whether the requested email belongs to an account.
        emailSent = false;
      }

      if (!emailSent) {
        // The token was not delivered. Best-effort invalidation is deliberately kept
        // separate from the generic response to avoid account-enumeration signals.
        try {
          await db.revokeActiveAuthTokens(user.id, "password_reset");
        } catch {
          // Do not turn a provider failure into a distinguishable response.
        }
      }
    }

    // Uniform indistinguishable response
    res.status(200).json({
      message: "Se l'indirizzo email è registrato nel sistema, riceverai a breve le istruzioni per reimpostare la password.",
    });
  } catch {
    // Keep account state and provider/storage failures from becoming an enumeration signal.
    res.status(200).json({
      message: "Se l'indirizzo email è registrato nel sistema, riceverai a breve le istruzioni per reimpostare la password.",
    });
  }
}));

/**
 * POST /api/v1/auth/reset-password
 * Completes password reset using single-use hashed reset token.
 * Updates password and revokes all existing refresh tokens/sessions across devices.
 */
authRouter.post("/reset-password", resetPasswordLimiter, asyncHandler(async (req: any, res: any): Promise<void> => {
  try {
    const { token } = req.body || {};
    const newPassword = req.body?.new_password || req.body?.newPassword;

    if (!token || typeof token !== "string" || token.length > MAX_AUTH_TOKEN_LENGTH || !newPassword || typeof newPassword !== "string") {
      res.status(400).json({ detail: "Token e nuova password sono obbligatori." });
      return;
    }

    const passwordValidation = validatePasswordPolicy(newPassword);
    if (!passwordValidation.valid) {
      res.status(400).json({ detail: passwordValidation.message || "Password non valida." });
      return;
    }

    // 1. Fail-closed: Verify tokenStore availability BEFORE making any changes
    if (!tokenStore.isAvailable()) {
      res.status(503).json({
        detail: "Servizio di autenticazione temporaneamente non disponibile. Riprova più tardi.",
      });
      return;
    }

    const tokenHash = hashToken(token);

    // 2. Validate reset token in DB before revoking sessions or changing password
    const tokenRecord = await db.findAuthTokenByHash(tokenHash, "password_reset");
    if (!tokenRecord) {
      res.status(400).json({ detail: "Token di reset non valido." });
      return;
    }
    if (tokenRecord.consumed) {
      res.status(400).json({ detail: "Il link di reset password è già stato utilizzato." });
      return;
    }
    const expiresAt = new Date(tokenRecord.expiresAt).getTime();
    if (Date.now() >= expiresAt) {
      res.status(400).json({ detail: "Il link di reset password è scaduto. Richiedi un nuovo link." });
      return;
    }

    // 3. Revoke all active sessions and refresh tokens for this user in tokenStore (Redis)
    // If Redis fails or is unavailable, this throws StoreUnavailableError -> caught -> 503
    // DB has NOT been touched, so password is NOT updated and token remains valid!

    await tokenStore.revokeAllUserTokens(tokenRecord.userId);

    // Note: authVersion is atomically incremented inside resetPasswordWithToken
    // to invalidate existing access tokens globally.

    // 4. Update user's password and consume reset token in DB

    const { hash: newPasswordHash, salt: newSalt } = hashPassword(newPassword);
    const result = await db.resetPasswordWithToken(tokenHash, newPasswordHash, newSalt);

    if (!result.success) {
      if (result.error === "already_used") {
        res.status(400).json({ detail: "Il link di reset password è già stato utilizzato." });
        return;
      }
      if (result.error === "expired_token") {
        res.status(400).json({ detail: "Il link di reset password è scaduto. Richiedi un nuovo link." });
        return;
      }
      res.status(400).json({ detail: "Token di reset non valido." });
      return;
    }

    // 5. Clear current client cookies
    res.clearCookie("access_token", { path: "/" });
    res.clearCookie("refresh_token", { path: "/api/v1/auth" });
    res.clearCookie("csrf_token", { path: "/" });

    res.status(200).json({
      message: "Password reimpostata con successo. Effettua il login con la nuova password.",
    });
  } catch (error) {
    if (error instanceof StoreUnavailableError) {
      res.status(503).json({
        detail: "Servizio di autenticazione temporaneamente non disponibile. Riprova più tardi.",
      });
      return;
    }
    res.status(500).json({ detail: "Errore durante la reimpostazione della password." });
  }
}));

/**
 * POST /api/v1/auth/login
 * Validates credentials, registers fresh refresh token, issues HttpOnly cookies, returns safe user session.
 */
authRouter.post("/login", [loginLimiter, loginAccountLimiter], asyncHandler(async (req: any, res: any): Promise<void> => {
  try {
    const { email, password } = req.body || {};

    if (!email || typeof email !== "string" || !password || typeof password !== "string") {
      res.status(400).json({ detail: "Email e password sono obbligatorie." });
      return;
    }

    const normalizedEmail = normalizeEmail(email);
    if (!isValidEmail(normalizedEmail)) {
      res.status(400).json({ detail: "Formato email non valido." });
      return;
    }
    const user = await db.findUserByEmail(normalizedEmail);

    if (!user) {
      // Use uniform 401 to prevent user enumeration
      res.status(401).json({ detail: "Email o password non corretti." });
      return;
    }

    const valid = verifyPassword(password, user.passwordHash, user.salt);
    if (!valid) {
      res.status(401).json({ detail: "Email o password non corretti." });
      return;
    }

    if (user.isBanned) {
      res.status(403).json({ detail: "Account bannato dalla piattaforma." });
      return;
    }

    if (!user.isActive) {
      res.status(401).json({ detail: "Account disattivato. Contatta l'amministratore." });
      return;
    }

    const company = await db.findCompanyById(user.companyId);
    if (!company) {
      res.status(401).json({ detail: "Azienda associata non trovata." });
      return;
    }
    const isCanonicalPlatformCeo =
      user.platformRole === "ceo" && user.email.trim().toLowerCase() === PLATFORM_CEO_EMAIL;
    if (company.isActive === false && !isCanonicalPlatformCeo) {
      res.status(403).json({
        code: "COMPANY_SUSPENDED",
        detail: "L'accesso all'azienda è stato sospeso dalla piattaforma.",
      });
      return;
    }

    if (config.EMAIL_VERIFICATION_ENABLED && !user.emailConfirmed) {
      res.status(403).json({ detail: "Conferma l'indirizzo email prima di accedere." });
      return;
    }

    const { accessToken, refreshToken, jti, familyId } = generateTokens(user);
    await tokenStore.registerToken({
      token: refreshToken,
      jti,
      userId: user.id,
      familyId,
    });

    const csrfToken = generateCsrfToken();

    res.cookie("access_token", accessToken, cookieSettings.accessCookie);
    res.cookie("refresh_token", refreshToken, cookieSettings.refreshCookie);
    res.cookie("csrf_token", csrfToken, cookieSettings.csrfCookie);

    res.status(200).json(toSafeUserSession(user));
  } catch (error) {
    if (error instanceof StoreUnavailableError) {
      res.status(503).json({ detail: "Servizio di autenticazione temporaneamente non disponibile." });
      return;
    }
    res.status(500).json({ detail: "Errore interno del server durante il login." });
  }
}));

/**
 * GET /api/v1/auth/session
 * Server-authoritative session identification using verified access_token cookie.
 */
authRouter.get("/session", authenticate, asyncHandler(async (req: any, res: any): Promise<void> => {
  if (!req.user) {
    res.status(401).json({ detail: "Sessione non valida." });
    return;
  }

  // Refresh CSRF token on session check if missing
  if (!req.cookies?.csrf_token) {
    const csrfToken = generateCsrfToken();
    res.cookie("csrf_token", csrfToken, cookieSettings.csrfCookie);
  }

  res.status(200).json(toSafeUserSession(req.user));
}));

/**
 * POST /api/v1/auth/refresh
 * Single-Use Refresh Token rotation with atomic consumption, replay attack detection, and fail-closed storage handling.
 */
authRouter.post("/refresh", refreshLimiter, asyncHandler(async (req: any, res: any): Promise<void> => {
  try {
    const refreshToken = req.cookies?.refresh_token;
    if (!refreshToken) {
      res.status(401).json({ detail: "Refresh token mancante o sessione scaduta." });
      return;
    }

    // Fail-Closed check: if token storage is unavailable, refuse token issuance and return 503
    if (!tokenStore.isAvailable()) {
      res.status(503).json({
        detail: "Servizio di autenticazione temporaneamente non disponibile. Riprova più tardi.",
      });
      return;
    }

    // Verify JWT cryptographic signature, expiry, and tokenType
    const payload = verifyRefreshToken(refreshToken);
    if (!payload || !payload.sub || payload.tokenType !== "refresh") {
      res.status(401).json({ detail: "Refresh token non valido o scaduto." });
      return;
    }

    // Verify user exists and is active
    const user = await db.findUserById(payload.sub);
    if (!user || user.isBanned || !user.isActive) {
      res.status(401).json({ detail: "Utente non trovato, bannato o account disattivato." });
      return;
    }

    const company = await db.findCompanyById(user.companyId);
    if (!company) {
      res.status(401).json({ detail: "Azienda associata non trovata." });
      return;
    }
    const isCanonicalPlatformCeo =
      user.platformRole === "ceo" && user.email.trim().toLowerCase() === PLATFORM_CEO_EMAIL;
    if (company.isActive === false && !isCanonicalPlatformCeo) {
      res.status(403).json({
        code: "COMPANY_SUSPENDED",
        detail: "L'accesso all'azienda è stato sospeso dalla piattaforma.",
      });
      return;
    }

    if (config.EMAIL_VERIFICATION_ENABLED && !user.emailConfirmed) {
      res.status(403).json({ detail: "Conferma l'indirizzo email prima di accedere." });
      return;
    }

    // authVersion security check: reject if token was issued prior to an authVersion increment
    const tokenAuthVersion = payload.authVersion ?? 0;
    const userAuthVersion = user.authVersion ?? 0;
    if (tokenAuthVersion !== userAuthVersion) {
      res.status(401).json({
        detail: "Sessione invalidata per motivi di sicurezza. Effettua nuovamente l'accesso.",
      });
      return;
    }

    // Read the stored lineage before minting the next token. Rotation itself is atomic below.
    const previousRecord = await tokenStore.getTokenRecord(refreshToken);
    if (!previousRecord || previousRecord.userId !== user.id) {
      res.status(401).json({ detail: "Refresh token non valido, scaduto o revocato." });
      return;
    }

    // Issue the next token in the same lineage. The storage adapter atomically
    // consumes the previous token and registers this one, eliminating the gap
    // where a failed registration could leave the user without a usable refresh token.
    const { accessToken, refreshToken: newRefreshToken, jti: newJti } = generateTokens(user, {
      familyId: previousRecord.familyId,
    });
    const rotationResult = await tokenStore.rotateToken({
      previousToken: refreshToken,
      token: newRefreshToken,
      jti: newJti,
      userId: user.id,
      familyId: previousRecord.familyId,
    });
    if (!rotationResult.success) {
      if ("reason" in rotationResult && rotationResult.reason === "already_used") {
        res.status(401).json({
          detail: "Refresh token già utilizzato. Rilevato potenziale tentativo di replay.",
        });
        return;
      }
      res.status(401).json({ detail: "Refresh token non valido, scaduto o revocato." });
      return;
    }

    const csrfToken = generateCsrfToken();

    res.cookie("access_token", accessToken, cookieSettings.accessCookie);
    res.cookie("refresh_token", newRefreshToken, cookieSettings.refreshCookie);
    res.cookie("csrf_token", csrfToken, cookieSettings.csrfCookie);

    res.status(200).json(toSafeUserSession(user));
  } catch (error) {
    if (error instanceof StoreUnavailableError) {
      res.status(503).json({
        detail: "Servizio di autenticazione temporaneamente non disponibile. Riprova più tardi.",
      });
      return;
    }
    res.status(500).json({ detail: "Errore durante il rinnovo della sessione." });
  }
}));

/**
 * POST /api/v1/auth/logout
 * Atomically revokes refresh token in persistent store and clears HttpOnly cookies.
 * Fail-closed: returns 503 if refresh_token was provided but store is unavailable.
 */
authRouter.post("/logout", asyncHandler(async (req: any, res: any): Promise<void> => {
  const refreshToken = req.cookies?.refresh_token;

  // Always clear client-side auth and CSRF cookies
  res.clearCookie("access_token", { path: "/" });
  res.clearCookie("refresh_token", { path: "/api/v1/auth" });
  res.clearCookie("csrf_token", { path: "/" });

  if (refreshToken) {
    // Fail-closed: if token store is unavailable, cookies are cleared but 503 is returned
    if (!tokenStore.isAvailable()) {
      res.status(503).json({
        detail: "Servizio di autenticazione temporaneamente non disponibile. La revoca server-side della sessione non è riuscita.",
      });
      return;
    }

    try {
      await tokenStore.revokeToken(refreshToken);
    } catch (err) {
      if (err instanceof StoreUnavailableError) {
        res.status(503).json({
          detail: "Servizio di autenticazione temporaneamente non disponibile. La revoca server-side della sessione non è riuscita.",
        });
        return;
      }
      throw err;
    }
  }

  res.status(200).json({ message: "Logout effettuato con successo." });
}));

/**
 * POST /api/v1/auth/google
 * Server-authoritative Google OAuth authentication with token store registration.
 * Requires genuine Google ID token verified with google-auth-library.
 */
authRouter.post("/google", googleAuthLimiter, asyncHandler(async (req: any, res: any): Promise<void> => {
  try {
    // 1. Google Auth must be configured and enabled
    if (!config.GOOGLE_AUTH_ENABLED || !config.GOOGLE_CLIENT_ID) {
      res.status(403).json({
        detail: "Autenticazione Google disabilitata o non configurata nel sistema.",
      });
      return;
    }

    // 2. Token store must be available (Fail-Closed)
    if (!tokenStore.isAvailable()) {
      res.status(503).json({
        detail: "Servizio di autenticazione temporaneamente non disponibile. Riprova più tardi.",
      });
      return;
    }

    // Validate optional client-supplied company name before any database writes.
    const rawCompanyName = req.body?.companyName;
    let companyName: string | undefined;
    if (rawCompanyName !== undefined && rawCompanyName !== null && rawCompanyName !== "") {
      if (typeof rawCompanyName !== "string") {
        res.status(400).json({ detail: "Il nome dell'azienda deve essere una stringa valida." });
        return;
      }
      const trimmedCompanyName = rawCompanyName.trim();
      if (trimmedCompanyName.length > 0 && (trimmedCompanyName.length < 2 || trimmedCompanyName.length > 100)) {
        res.status(400).json({ detail: "Il nome dell'azienda deve contenere da 2 a 100 caratteri." });
        return;
      }
      companyName = trimmedCompanyName || undefined;
    }

    // 3. Extract Google ID token from request (reject plain email/fullName)
    const rawIdToken =
      req.body?.credential || req.body?.idToken || req.body?.id_token || req.body?.token;

    if (!rawIdToken || typeof rawIdToken !== "string" || !rawIdToken.trim()) {
      res.status(400).json({
        detail: "Google ID token (credential) mancante o non valido. L'autenticazione richiede una credenziale verificata.",
      });
      return;
    }

    const idToken = rawIdToken.trim();
    if (idToken.length > MAX_GOOGLE_ID_TOKEN_LENGTH) {
      res.status(400).json({ detail: "Il token Google supera la dimensione massima consentita." });
      return;
    }

    // 4. Verify the ID token server-side before using any identity claims.
    let googlePayload;
    try {
      googlePayload = await verifyGoogleIdToken(idToken, config.GOOGLE_CLIENT_ID);
    } catch (verifyErr: any) {
      res.status(401).json({
        detail: verifyErr.message || "Token Google non valido o non verificabile.",
      });
      return;
    }

    // The UI must explicitly distinguish sign-up from login. A login request must
    // never create a new tenant or user as a side effect.
    const intent = req.body?.intent;
    if (intent !== "login" && intent !== "signup") {
      res.status(400).json({ detail: "Specifica se vuoi accedere o registrarti con Google." });
      return;
    }
    const normalizedEmail = normalizeEmail(googlePayload.email);

    // 5. Match the verified Google email to the existing BaseGrid account.
    // Google ID tokens are accepted only after server-side signature, audience,
    // issuer, and email_verified validation. Reuse the existing record: never
    // create a second tenant or alter provider, role, platformRole, or ownership.
    const existingUser = await db.findUserByEmail(normalizedEmail);
    if (existingUser) {
      if (intent === "signup") {
        res.status(409).json({
          detail: existingUser.provider === "google"
            ? "Un account Google con questo indirizzo email esiste già. Accedi con Google."
            : "Un account con questo indirizzo email esiste già. Accedi con le credenziali esistenti oppure seleziona Accedi con Google.",
        });
        return;
      }

      if (existingUser.isBanned) {
        res.status(403).json({ detail: "Account bannato dalla piattaforma." });
        return;
      }

      if (!existingUser.isActive) {
        res.status(401).json({ detail: "Account disattivato." });
        return;
      }
    } else if (intent === "login") {
      res.status(404).json({
        detail: "Non esiste un account BaseGrid associato a questo account Google. Registrati prima.",
      });
      return;
    }

    // 6. Only signup calls the create adapter. Login reuses the already-found
    // Google user, so a race cannot turn a login request into account creation.
    let user = existingUser;
    if (intent === "signup") {
      const created = await db.createGoogleUser({
        email: normalizedEmail,
        fullName: googlePayload.fullName,
        companyName,
      });
      user = created.user;
    }

    if (!user) {
      res.status(404).json({
        detail: "Non esiste un account BaseGrid associato a questo account Google. Registrati prima.",
      });
      return;
    }

    if (user.isBanned) {
      res.status(403).json({ detail: "Account bannato dalla piattaforma." });
      return;
    }

    if (!user.isActive) {
      res.status(401).json({ detail: "Account disattivato." });
      return;
    }

    const company = await db.findCompanyById(user.companyId);
    if (!company) {
      res.status(401).json({ detail: "Azienda associata non trovata." });
      return;
    }
    const isCanonicalPlatformCeo =
      user.platformRole === "ceo" && user.email.trim().toLowerCase() === PLATFORM_CEO_EMAIL;
    if (company.isActive === false && !isCanonicalPlatformCeo) {
      res.status(403).json({
        code: "COMPANY_SUSPENDED",
        detail: "L'accesso all'azienda è stato sospeso dalla piattaforma.",
      });
      return;
    }

    // 7. Issue session tokens with rotation registration.
    const { accessToken, refreshToken, jti, familyId } = generateTokens(user);
    await tokenStore.registerToken({
      token: refreshToken,
      jti,
      userId: user.id,
      familyId,
    });

    const csrfToken = generateCsrfToken();

    res.cookie("access_token", accessToken, cookieSettings.accessCookie);
    res.cookie("refresh_token", refreshToken, cookieSettings.refreshCookie);
    res.cookie("csrf_token", csrfToken, cookieSettings.csrfCookie);

    res.status(200).json(toSafeUserSession(user));
  } catch (error: any) {
    if (error instanceof StoreUnavailableError) {
      res.status(503).json({ detail: "Servizio di autenticazione temporaneamente non disponibile." });
      return;
    }
    if (error?.message === "Account exists with non-Google provider") {
      res.status(409).json({
        detail: "Un account con questo indirizzo email esiste già. Accedi con l'account esistente.",
      });
      return;
    }
    res.status(500).json({ detail: "Errore durante l'autenticazione Google." });
  }
}));
/**
 * GET /api/v1/auth/csrf-token
 * Issues/returns current CSRF token cookie for frontend clients.
 */
authRouter.get("/csrf-token", asyncHandler(async (req: any, res: any): Promise<void> => {
  let token = req.cookies?.csrf_token;
  if (!token) {
    token = generateCsrfToken();
    res.cookie("csrf_token", token, cookieSettings.csrfCookie);
  }
  res.status(200).json({ csrfToken: token });
}));

/**
 * GET /api/v1/auth/invite
 * Validates and retrieves safe invitation details by token for onboarding UI.
 * Does not require authentication.
 */
authRouter.get(["/invite", "/accept-invite"], asyncHandler(async (req: any, res: any): Promise<void> => {
  const token = typeof req.query.token === "string" ? req.query.token.trim() : "";
  if (!token || token.length > MAX_AUTH_TOKEN_LENGTH) {
    res.status(400).json({ detail: "Token di invito mancante o non valido." });
    return;
  }

  try {
    const info = await teamService.getInviteInfo(token);
    res.status(200).json({ valid: true, ...info });
  } catch (err: unknown) {
    if (err instanceof AppError && err.statusCode < 500) {
      res.status(err.statusCode).json({ detail: err.message });
      return;
    }
    const statusCode = err instanceof AppError ? err.statusCode : 500;
    res.status(statusCode).json({
      detail: "Impossibile verificare l'invito temporaneamente. Riprova più tardi.",
    });
  }
}));

/**
 * POST /api/v1/auth/accept-invite
 * Unauthenticated invite acceptance endpoint.
 * Validates token, password policy, atomically consumes token, sets password,
 * marks emailConfirmed, increments authVersion, and revokes other pending invites.
 */
authRouter.post(["/accept-invite", "/invite/accept"], resetPasswordLimiter, asyncHandler(async (req: any, res: any): Promise<void> => {
  const { token, password } = req.body || {};
  if (!token || typeof token !== "string" || token.length > MAX_AUTH_TOKEN_LENGTH || !token.trim()) {
    res.status(400).json({ detail: "Token di invito non fornito." });
    return;
  }

  if (!password || typeof password !== "string") {
    res.status(400).json({ detail: "Password mancante o non valida." });
    return;
  }

  const passwordValidation = validatePasswordPolicy(password);
  if (!passwordValidation.valid) {
    res.status(400).json({ detail: passwordValidation.message || "Password non valida." });
    return;
  }

  try {
    const result = await teamService.acceptInvite(token.trim(), password);
    res.status(200).json(result);
  } catch (err: unknown) {
    // Invalid/revoked/expired tokens are expected client errors in both DB adapters.
    // Keep unexpected adapter/database failures as 5xx instead of misreporting them as invalid tokens.
    if (err instanceof AppError && err.statusCode < 500) {
      res.status(err.statusCode).json({ detail: err.message });
      return;
    }
    if (err instanceof Error && err.message === "Invito non valido, revocato o scaduto.") {
      res.status(400).json({ detail: "Invito non valido, revocato o scaduto." });
      return;
    }
    const statusCode = err instanceof AppError ? err.statusCode : 500;
    res.status(statusCode).json({
      detail: "Impossibile completare l'accettazione dell'invito temporaneamente. Riprova più tardi.",
    });
  }
}));


