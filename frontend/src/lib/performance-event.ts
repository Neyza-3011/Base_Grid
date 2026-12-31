import { getSafePerformanceRoute } from "./performance-route";

const SENSITIVE_PERFORMANCE_ROUTES = new Set([
  "/reset-password",
  "/verify-email",
  "/accept-invite",
  "/admin",
  "/billing",
]);

type PerformanceEvent = {
  url: string;
};

/**
 * Strip query strings, fragments, and dynamic path segments from telemetry URLs.
 * Authentication, invitation, admin, and billing routes are excluded entirely.
 */
export function sanitizePerformanceEvent<T extends PerformanceEvent>(
  event: T,
): (Omit<T, "url"> & { url: string }) | null {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(event.url);
  } catch {
    return null;
  }

  const safeRoute = getSafePerformanceRoute(parsedUrl.pathname);
  if (SENSITIVE_PERFORMANCE_ROUTES.has(safeRoute)) {
    return null;
  }

  return {
    ...event,
    url: `${parsedUrl.origin}${safeRoute}`,
  };
}
