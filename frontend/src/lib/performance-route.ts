/**
 * Keep performance telemetry route labels static so customer IDs, tokens, and other
 * user-controlled path segments are never used as route dimensions.
 */
const SAFE_PERFORMANCE_ROUTES = new Set([
  "/",
  "/login",
  "/signup",
  "/reset-password",
  "/verify-email",
  "/accept-invite",
  "/onboarding",
  "/dashboard",
  "/wizard",
  "/customers",
  "/locations",
  "/assets",
  "/interventions",
  "/reports",
  "/team",
  "/settings",
  "/billing",
  "/admin",
  "/pricing",
  "/privacy",
  "/terms",
]);

export function getSafePerformanceRoute(pathname: string): string {
  if (!pathname.startsWith("/") || pathname.includes("?") || pathname.includes("#")) {
    return "/other";
  }
  return SAFE_PERFORMANCE_ROUTES.has(pathname) ? pathname : "/other";
}
