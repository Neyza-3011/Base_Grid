export type AnalyticsConsent = "accepted" | "rejected" | null;
export type BaseGridAnalyticsEvent = "login_start" | "sign_up_start" | "login" | "sign_up";

const GTM_CONTAINER_ID = "GTM-WG2JP3NB";
const CONSENT_STORAGE_KEY = "basegrid_analytics_consent";

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

let consentGrantedInMemory = false;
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

export function getStoredAnalyticsConsent(): AnalyticsConsent {
  if (typeof window === "undefined") return null;
  try {
    const value = window.localStorage.getItem(CONSENT_STORAGE_KEY);
    return value === "accepted" || value === "rejected" ? value : null;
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

function clearGoogleAnalyticsCookies(): void {
  const cookieNames = document.cookie
    .split(";")
    .map((cookie) => cookie.split("=")[0]?.trim())
    .filter((name): name is string =>
      Boolean(
        name &&
        (/^_ga(?:_|$)/.test(name) ||
          /^_gid$/.test(name) ||
          /^_gat(?:_|$)/.test(name) ||
          /^_gac_/.test(name)),
      ),
    );

  for (const name of cookieNames) {
    document.cookie = `${name}=; Max-Age=0; Path=/; SameSite=Lax`;
    document.cookie = `${name}=; Max-Age=0; Path=/; Domain=${window.location.hostname}; SameSite=Lax`;
  }
}

export function setAnalyticsConsent(consent: Exclude<AnalyticsConsent, null>): void {
  consentGrantedInMemory = consent === "accepted";

  if (typeof window === "undefined" || typeof document === "undefined") return;

  try {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, consent);
  } catch {
    // Consent still applies for this page session; it will be requested again next visit.
  }

  if (consent === "rejected") {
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

  window.gtag?.("consent", "default", CONSENT_DENIED);
  window.gtag?.("consent", "update", CONSENT_GRANTED);
  // Match GTM's canonical bootstrap event so container initialization triggers fire.
  window.dataLayer?.push({ "gtm.start": Date.now(), event: "gtm.js" });
  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtm.js?id=${GTM_CONTAINER_ID}`;
  script.dataset.basegridGtm = "true";
  document.head.appendChild(script);
}

export function trackAnalyticsPageView(pathname: string): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (!consentGrantedInMemory && getStoredAnalyticsConsent() !== "accepted") return;

  const page = getAnalyticsPage(pathname);
  if (!page) return;

  if (!window.dataLayer || !document.querySelector('script[data-basegrid-gtm="true"]')) {
    setAnalyticsConsent("accepted");
  }
  if (!window.dataLayer) return;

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
  if (!consentGrantedInMemory && getStoredAnalyticsConsent() !== "accepted") return;
  if (!window.dataLayer) return;

  // Event names are allow-listed; caller data/PII is intentionally not accepted.
  window.dataLayer.push({ event: `basegrid_${eventName}` });
}
