import type { UserSession } from "./auth";

/**
 * Platform administration is not the same as tenant onboarding.
 * The platform CEO can open the SaaS workspace without being redirected
 * into the onboarding flow for the CEO's associated company.
 */
export function shouldCheckCompanySetup(
  platformRole: UserSession["platformRole"],
): boolean {
  return platformRole !== "ceo";
}
