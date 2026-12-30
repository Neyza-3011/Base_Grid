export type AnalyticsConsentPreferences = {
  version: 1;
  analytics: boolean;
  updatedAt: string;
};
export type AnalyticsConsent = AnalyticsConsentPreferences | null;
export type BaseGridAnalyticsEvent = "login_start" | "sign_up_start" | "login" | "sign_up";

const GTM_CONTAINER_ID = "GTM-WG2JP3NB";
const CONSENT_STORAGE_KEY = "basegrid_analytics_consent";

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

let consentGrantedInMemory: boolean | null = null;
let lastTrackedPageLocation: string | null = null;

const CONSENT_DENIED = {
  analytics_storage: "denied",
  ad_storage: "denied",
  ad_user_data: "denied",
  ad_personalization: "denied",
};

const CONSENT_GRANTED = {
  analytics_storage: "granted",
  ad_storage: "denied",
  ad_user_data: "denied",
  ad_personalization: "denied",
};

/** Only fixed, non-sensitive route labels are sent to analytics. */
const TRACKABLE_PAGES: Record<string, string> = {
  "/": "landing",
  "/dashboard": "dashboard",
  "/onboarding": "onboarding",
  "/wizard": "report_wizard",
};

export function getAnalyticsPage(pathname: string): { pagePath: string; pageTitle: string } | null {
  const pageTitle = TRACKABLE_PAGES[pathname];
  if (!pageTitle) return null;
  return { pagePath: pathname, pageTitle };
}

/**
 * Parses current versioned preferences and the previous string format.
 * Invalid or unknown values fail closed: optional analytics stays disabled.
 */
export function parseStoredAnalyticsConsent(value: string | null): AnalyticsConsent {
  if (value === "accepted") {
    return { version: 1, analytics: true, updatedAt: "" };
  }
  if (value === "rejected") {
    return { version: 1, analytics: false, updatedAt: "" };
  }
  if (!value) return null;

  try {
    const parsed: unknown = JSON.parse(value);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("version" in parsed) ||
      !("analytics" in parsed) ||
      !("updatedAt" in parsed)
    ) {
      return null;
    }

    const consent = parsed as Record<string, unknown>;
    if (
      consent.version !== 1 ||
      typeof consent.analytics !== "boolean" ||
      typeof consent.updatedAt !== "string" ||
      !Number.isFinite(Date.parse(consent.updatedAt))
    ) {
      return null;
    }

    return {
      version: 1,
      analytics: consent.analytics,
      updatedAt: consent.updatedAt,
    };
  } catch {
    return null;
  }
}

export function getStoredAnalyticsConsent(): AnalyticsConsent {
  if (typeof window === "undefined") return null;
  try {
    return parseStoredAnalyticsConsent(window.localStorage.getItem(CONSENT_STORAGE_KEY));
  } catch {
    return null;
  }
}

function ensureGtagQueue(): void {
  window.dataLayer = window.dataLayer || [];
  if (!window.gtag) {
    window.gtag = function gtag(..._args: unknown[]) {
      // eslint-disable-next-line prefer-rest-params -- GTM gtag commands use the Arguments object.
      window.dataLayer?.push(arguments);
    };
  }
}

const GOOGLE_ANALYTICS_COOKIE_PATTERN = /^_(?:ga(?:_|$)|gid$|gat(?:_|$)|gac_)/;

function isGoogleAnalyticsCookie(name: string | undefined): name is string {
  return Boolean(name && GOOGLE_ANALYTICS_COOKIE_PATTERN.test(name));
}

function clearGoogleAnalyticsCookies(): void {
  const cookieNames = document.cookie
    .split(";")
    .map((cookie) => cookie.split("=")[0]?.trim())
    .filter(isGoogleAnalyticsCookie);

  for (const name of cookieNames) {
    document.cookie = `${name}=; Max-Age=0; Path=/; SameSite=Lax`;
    document.cookie = `${name}=; Max-Age=0; Path=/; Domain=${window.location.hostname}; SameSite=Lax`;
  }
}

/**
 * Applies the user's analytics choice. persist=false is used only when restoring
 * an already stored choice, so opening the app does not rewrite its timestamp.
 */
export function setAnalyticsConsent(analytics: boolean, persist = true): void {
  consentGrantedInMemory = analytics;

  if (typeof window === "undefined" || typeof document === "undefined") return;

  if (persist) {
    try {
      window.localStorage.setItem(
        CONSENT_STORAGE_KEY,
        JSON.stringify({
          version: 1,
          analytics,
          updatedAt: new Date().toISOString(),
        } satisfies AnalyticsConsentPreferences),
      );
    } catch {
      // Keep the current session's explicit choice authoritative and try to remove stale consent.
      try {
        window.localStorage.removeItem(CONSENT_STORAGE_KEY);
      } catch {
        // If storage is unavailable, the in-memory decision still applies for this session.
      }
    }
  }

  if (!analytics) {
    lastTrackedPageLocation = null;
    window.gtag?.("consent", "update", CONSENT_DENIED);
    clearGoogleAnalyticsCookies();
    return;
  }

  // Do not load the analytics container on routes that are not in the tracking allow-list.
  if (!getAnalyticsPage(window.location.pathname)) return;

  const scriptAlreadyAdded = Boolean(document.querySelector('script[data-basegrid-gtm="true"]'));
  ensureGtagQueue();

  if (scriptAlreadyAdded) {
    window.gtag?.("consent", "update", CONSENT_GRANTED);
    return;
  }

  // GTM is not loaded until the user has explicitly enabled optional analytics.
  window.gtag?.("consent", "default", CONSENT_DENIED);
  window.gtag?.("consent", "update", CONSENT_GRANTED);
  window.dataLayer?.push({ "gtm.start": Date.now(), event: "gtm.js" });
  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtm.js?id=${GTM_CONTAINER_ID}`;
  script.dataset.basegridGtm = "true";
  document.head.appendChild(script);
}

export function trackAnalyticsPageView(pathname: string): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if ((consentGrantedInMemory ?? getStoredAnalyticsConsent()?.analytics) !== true) return;

  const page = getAnalyticsPage(pathname);
  if (!page) return;

  if (!document.querySelector('script[data-basegrid-gtm="true"]')) {
    setAnalyticsConsent(true, false);
  }
  if (!window.dataLayer || !document.querySelector('script[data-basegrid-gtm="true"]')) return;

  // Omit query strings, hashes, dynamic IDs and form data. Use only a previous
  // allow-listed page as referrer; never forward document.referrer or its query.
  const pageLocation = `${window.location.origin}${page.pagePath}`;
  window.dataLayer.push({
    event: "basegrid_page_view",
    page_path: page.pagePath,
    page_title: page.pageTitle,
    page_location: pageLocation,
    page_referrer: lastTrackedPageLocation ?? "",
  });
  lastTrackedPageLocation = pageLocation;
}

export function trackAnalyticsEvent(eventName: BaseGridAnalyticsEvent): void {
  if (typeof window === "undefined") return;
  if ((consentGrantedInMemory ?? getStoredAnalyticsConsent()?.analytics) !== true) return;
  if (!window.dataLayer) return;

  // Event names are allow-listed; caller data/PII is intentionally not accepted.
  window.dataLayer.push({ event: `basegrid_${eventName}` });
}
