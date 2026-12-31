export type UserRole =
  | "superadmin"
  | "owner"
  | "admin"
  | "responsabile_tecnico"
  | "dispatcher"
  | "technician"
  | "amministrazione"
  | "commerciale"
  | "cliente";

export type UserSession = {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  platformRole?: "ceo" | null;
  companyId: string;
  companyName: string;
  provider?: string;
  emailConfirmed?: boolean;
  phoneNumber?: string;
};

// Clean up obsolete localStorage authentication keys from previous sessions
if (typeof window !== "undefined") {
  try {
    localStorage.removeItem("basegrid_user_session");
    localStorage.removeItem("rapportini_user_session");
    localStorage.removeItem("rapportini_registered_users");
  } catch {
    // Ignore storage restriction errors
  }
}

// Helper to parse backend user JSON into UserSession type
const VALID_USER_ROLES: readonly UserRole[] = [
  "superadmin",
  "owner",
  "admin",
  "responsabile_tecnico",
  "dispatcher",
  "technician",
  "amministrazione",
  "commerciale",
  "cliente",
];

function normalizeApiResponse(data: unknown): Record<string, unknown> {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return {};
  return data as Record<string, unknown>;
}

function readApiResponseString(
  data: Record<string, unknown>,
  key: "message" | "detail",
  fallback: string,
): string {
  const value = data[key];
  return typeof value === "string" && value.trim().length > 0 ? value : fallback;
}

function parseUserSession(data: unknown): UserSession {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Risposta sessione utente non valida.");
  }

  const record = data as Record<string, unknown>;
  const requiredStringFields = ["id", "email", "fullName", "companyId", "companyName"] as const;
  if (
    requiredStringFields.some(
      (field) => typeof record[field] !== "string" || (record[field] as string).trim().length === 0,
    ) ||
    typeof record.role !== "string" ||
    !VALID_USER_ROLES.includes(record.role as UserRole) ||
    (record.platformRole !== undefined &&
      record.platformRole !== null &&
      record.platformRole !== "ceo") ||
    (record.provider !== undefined && typeof record.provider !== "string") ||
    (record.emailConfirmed !== undefined && typeof record.emailConfirmed !== "boolean") ||
    (record.phoneNumber !== undefined && typeof record.phoneNumber !== "string")
  ) {
    throw new Error("Risposta sessione utente non valida.");
  }

  return {
    id: record.id as string,
    email: record.email as string,
    fullName: record.fullName as string,
    role: record.role as UserRole,
    ...(record.platformRole === "ceo" ? { platformRole: "ceo" as const } : {}),
    companyId: record.companyId as string,
    companyName: record.companyName as string,
    provider: (record.provider as string | undefined) || "local",
    emailConfirmed: (record.emailConfirmed as boolean | undefined) ?? false,
    ...(typeof record.phoneNumber === "string" ? { phoneNumber: record.phoneNumber } : {}),
  };
}

/**
 * Coalesce concurrent refresh attempts in this browser context.
 * Refresh-token rotation is single-use; parallel callers must share one request
 * rather than race with the server's replay-detection policy.
 */
let refreshSessionInFlight: Promise<UserSession | null> | null = null;

export function refreshSession(): Promise<UserSession | null> {
  if (refreshSessionInFlight) return refreshSessionInFlight;

  const refreshRequest = Promise.resolve().then(async (): Promise<UserSession | null> => {
    try {
      const res = await fetch("/api/v1/auth/refresh", {
        method: "POST",
        headers: appendCsrfHeaders({ Accept: "application/json" }),
        credentials: "include",
      });

      if (res.ok) {
        const data = await res.json();
        return parseUserSession(data);
      }
    } catch {
      // Network error or server unreachable - return null (unauthenticated)
    } finally {
      if (refreshSessionInFlight === refreshRequest) {
        refreshSessionInFlight = null;
      }
    }
    return null;
  });

  refreshSessionInFlight = refreshRequest;
  return refreshRequest;
}

/**
  Fetch current authenticated session strictly from the backend server via HttpOnly cookie.
  If access_token is expired (401) and allowRefresh is true, attempts a single token refresh.
  Returns UserSession on 200 OK, or null if unauthenticated or network error.
 */
export async function fetchServerSession(
  allowRefresh: boolean = true,
): Promise<UserSession | null> {
  try {
    const res = await fetch("/api/v1/auth/session", {
      method: "GET",
      headers: appendCsrfHeaders({ Accept: "application/json" }),
      credentials: "include",
    });

    if (res.ok) {
      const data = await res.json();
      return parseUserSession(data);
    } else if (res.status === 401 && allowRefresh) {
      // Access token expired - attempt automatic refresh once
      return await refreshSession();
    }
  } catch {
    // Network error or server unreachable - return null (unauthenticated)
  }

  // Strictly server-authoritative: return null on 401 or network failure
  return null;
}

/**
  Terminates user session on backend server and revokes HttpOnly cookies.
 */
export async function logoutUser(): Promise<boolean> {
  try {
    const response = await fetch("/api/v1/auth/logout", {
      method: "POST",
      headers: appendCsrfHeaders(),
      credentials: "include",
    });
    return response.ok;
  } catch {
    // A failed request must not be reported as a confirmed logout.
    return false;
  }
}

/**
  Authenticates user credentials against FastAPI backend.
 */
export async function loginUser(
  email: string,
  pass: string,
): Promise<{ success: boolean; user?: UserSession; error?: string }> {
  try {
    const res = await fetch("/api/v1/auth/login", {
      method: "POST",
      headers: appendCsrfHeaders({ "Content-Type": "application/json" }),
      credentials: "include",
      body: JSON.stringify({ email, password: pass }),
    });

    if (res.ok) {
      const data = await res.json();
      return { success: true, user: parseUserSession(data) };
    } else {
      const errorData = await res.json().catch(() => ({ detail: "Credenziali non valide." }));
      return {
        success: false,
        error: errorData.detail || "Email o password non validi.",
      };
    }
  } catch {
    return {
      success: false,
      error: "Errore di rete. Impossibile contattare il server.",
    };
  }
}

/**
  Registers a new company and admin user on the backend.
 */
export async function signupUser(
  email: string,
  pass: string,
  fullName: string,
  companyName?: string,
): Promise<{
  success: boolean;
  user?: UserSession;
  verificationRequired?: boolean;
  verificationEmailSent?: boolean;
  message?: string;
  error?: string;
}> {
  try {
    const res = await fetch("/api/v1/auth/register", {
      method: "POST",
      headers: appendCsrfHeaders({ "Content-Type": "application/json" }),
      credentials: "include",
      body: JSON.stringify({
        email,
        password: pass,
        full_name: fullName,
        company_name: companyName?.trim() || undefined,
      }),
    });

    if (res.ok) {
      const data = await res.json();
      if (data.emailVerificationRequired === true) {
        return {
          success: true,
          verificationRequired: true,
          message:
            data.message || "Controlla la tua email per verificare l'account prima di accedere.",
        };
      }
      return { success: true, user: parseUserSession(data) };
    } else {
      const errorData = await res
        .json()
        .catch(() => ({ detail: "Errore durante la registrazione." }));
      if (
        res.status === 503 &&
        typeof errorData.detail === "string" &&
        /account creato.*email di verifica/i.test(errorData.detail)
      ) {
        return {
          success: true,
          verificationRequired: true,
          verificationEmailSent: false,
          message: errorData.detail,
        };
      }
      return {
        success: false,
        error: errorData.detail || "Email già registrata o non valida.",
      };
    }
  } catch {
    return {
      success: false,
      error: "Errore di rete. Impossibile contattare il server.",
    };
  }
}

/**
 * Verifies email using URL verification token.
 */
export async function verifyEmail(
  token: string,
): Promise<{ success: boolean; user?: UserSession; message?: string; error?: string }> {
  try {
    const res = await fetch("/api/v1/auth/verify-email", {
      method: "POST",
      headers: appendCsrfHeaders({ "Content-Type": "application/json" }),
      credentials: "include",
      body: JSON.stringify({ token }),
    });

    const data = normalizeApiResponse(await res.json().catch(() => ({})));
    if (res.ok) {
      return {
        success: true,
        user: data.user ? parseUserSession(data.user) : undefined,
        message: readApiResponseString(data, "message", "Email verificata con successo."),
      };
    } else {
      return {
        success: false,
        error: readApiResponseString(data, "detail", "Token di verifica non valido o scaduto."),
      };
    }
  } catch {
    return {
      success: false,
      error: "Errore di rete durante la verifica dell'email.",
    };
  }
}

/**
 * Requests sending a new email verification link.
 */
export async function resendVerificationEmail(
  email?: string,
): Promise<{ success: boolean; message: string; error?: string }> {
  try {
    const res = await fetch("/api/v1/auth/resend-verification", {
      method: "POST",
      headers: appendCsrfHeaders({ "Content-Type": "application/json" }),
      credentials: "include",
      body: JSON.stringify({ email }),
    });

    const data = normalizeApiResponse(await res.json().catch(() => ({})));
    if (res.ok) {
      return {
        success: true,
        message: readApiResponseString(data, "message", "Email di verifica inviata."),
      };
    } else {
      return {
        success: false,
        message: "",
        error: readApiResponseString(data, "detail", "Impossibile inviare l'email di verifica."),
      };
    }
  } catch {
    return {
      success: false,
      message: "",
      error: "Errore di rete durante l'invio dell'email di verifica.",
    };
  }
}

/**
 * Requests password reset instructions.
 */
export async function requestPasswordReset(
  email: string,
): Promise<{ success: boolean; message: string; error?: string }> {
  try {
    const res = await fetch("/api/v1/auth/forgot-password", {
      method: "POST",
      headers: appendCsrfHeaders({ "Content-Type": "application/json" }),
      credentials: "include",
      body: JSON.stringify({ email }),
    });

    const data = normalizeApiResponse(await res.json().catch(() => ({})));
    if (res.ok) {
      return {
        success: true,
        message: readApiResponseString(data, "message", "Istruzioni di recupero password inviate."),
      };
    } else {
      return {
        success: false,
        message: "",
        error: readApiResponseString(data, "detail", "Impossibile elaborare la richiesta."),
      };
    }
  } catch {
    return {
      success: false,
      message: "",
      error: "Errore di rete durante la richiesta di recupero password.",
    };
  }
}

/**
 * Submits new password with reset token.
 */
export async function resetPassword(
  token: string,
  newPassword: string,
): Promise<{ success: boolean; message: string; error?: string }> {
  try {
    const res = await fetch("/api/v1/auth/reset-password", {
      method: "POST",
      headers: appendCsrfHeaders({ "Content-Type": "application/json" }),
      credentials: "include",
      body: JSON.stringify({ token, new_password: newPassword }),
    });

    const data = normalizeApiResponse(await res.json().catch(() => ({})));
    if (res.ok) {
      return {
        success: true,
        message: readApiResponseString(data, "message", "Password reimpostata con successo."),
      };
    } else {
      return {
        success: false,
        message: "",
        error: readApiResponseString(data, "detail", "Impossibile reimpostare la password."),
      };
    }
  } catch {
    return {
      success: false,
      message: "",
      error: "Errore di rete durante la reimpostazione della password.",
    };
  }
}
export function getCsrfToken(): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(/(^|;\s*)csrf_token=([^;]+)/);
  return match ? match[2] : null;
}

export function appendCsrfHeaders(headers: HeadersInit = {}): HeadersInit {
  const csrf = getCsrfToken();
  if (!csrf) return headers;

  if (headers instanceof Headers || Array.isArray(headers)) {
    const mergedHeaders = new Headers(headers);
    mergedHeaders.set("X-CSRF-Token", csrf);
    return mergedHeaders;
  }

  return { ...headers, "X-CSRF-Token": csrf };
}

export const googleAuthConfigured = Boolean(import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim());

/**
 * Authenticates with a Google Identity Services ID token. The backend verifies
 * the token and enforces the explicit login/signup intent before issuing cookies.
 */
export async function googleAuthUser(
  credential: string,
  intent: "login" | "signup",
  companyName?: string,
): Promise<{ success: boolean; user?: UserSession; error?: string }> {
  try {
    const res = await fetch("/api/v1/auth/google", {
      method: "POST",
      headers: appendCsrfHeaders({ "Content-Type": "application/json" }),
      credentials: "include",
      body: JSON.stringify({
        credential,
        intent,
        ...(intent === "signup" ? { companyName: companyName?.trim() } : {}),
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      return { success: true, user: parseUserSession(data) };
    }

    return {
      success: false,
      error: data.detail || "Autenticazione Google non riuscita.",
    };
  } catch {
    return {
      success: false,
      error: "Errore di rete durante l'autenticazione Google.",
    };
  }
}
