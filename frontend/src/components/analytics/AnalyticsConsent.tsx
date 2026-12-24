import { useEffect, useState } from "react";
import {
  getStoredAnalyticsConsent,
  setAnalyticsConsent,
  trackAnalyticsPageView,
  type AnalyticsConsent,
} from "@/lib/analytics";

export function AnalyticsConsent({ pathname }: { pathname: string }) {
  const [consent, setConsent] = useState<AnalyticsConsent>(null);
  const [showBanner, setShowBanner] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [analyticsEnabled, setAnalyticsEnabled] = useState(false);

  useEffect(() => {
    const storedConsent = getStoredAnalyticsConsent();
    if (storedConsent) {
      setAnalyticsConsent(storedConsent.analytics, false);
      setConsent(storedConsent);
      setAnalyticsEnabled(storedConsent.analytics);
    } else {
      // No saved choice means optional analytics remains disabled and the banner is shown.
      setShowBanner(true);
    }
  }, []);

  useEffect(() => {
    if (consent?.analytics) {
      trackAnalyticsPageView(pathname);
    }
  }, [consent, pathname]);

  const chooseConsent = (analytics: boolean) => {
    setAnalyticsConsent(analytics);
    const nextConsent = getStoredAnalyticsConsent() ?? {
      version: 1 as const,
      analytics,
      updatedAt: new Date().toISOString(),
    };
    setConsent(nextConsent);
    setAnalyticsEnabled(analytics);
    setShowDetails(false);
    setShowBanner(false);
  };

  const openPreferences = () => {
    setAnalyticsEnabled(consent?.analytics ?? false);
    setShowDetails(true);
    setShowBanner(true);
  };

  return (
    <>
      {showBanner ? (
        <aside
          role="dialog"
          aria-modal="false"
          aria-labelledby="basegrid-consent-title"
          aria-describedby="basegrid-consent-description"
          className="fixed bottom-3 left-3 right-3 z-[80] mx-auto max-w-md rounded-xl border border-white/15 bg-[#111827]/95 p-3 text-white shadow-2xl backdrop-blur-xl sm:bottom-4 sm:left-auto sm:right-4"
        >
          <div className="flex items-start justify-between gap-3">
            <h2 id="basegrid-consent-title" className="text-sm font-semibold">
              Cookie e privacy
            </h2>
            <span className="shrink-0 rounded-full border border-white/10 px-2 py-0.5 text-[10px] text-white/60">
              La tua scelta
            </span>
          </div>
          <p id="basegrid-consent-description" className="mt-1.5 text-xs leading-relaxed text-white/70">
            Usiamo cookie tecnici necessari. Analytics facoltativi si attivano solo con il tuo
            consenso; puoi rifiutarli senza perdere funzionalità.
          </p>

          {showDetails ? (
            <div
              id="basegrid-consent-details"
              className="mt-3 space-y-3 rounded-lg border border-white/10 bg-white/[0.03] p-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-medium">Cookie tecnici necessari</p>
                  <p className="mt-1 text-[11px] leading-relaxed text-white/60">
                    Essenziali per il funzionamento, l'autenticazione e la sicurezza.
                  </p>
                </div>
                <span className="shrink-0 pt-0.5 text-[11px] text-white/60">Sempre attivi</span>
              </div>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <label htmlFor="basegrid-analytics-consent" className="text-xs font-medium">
                    Analytics facoltativi
                  </label>
                  <p className="mt-1 text-[11px] leading-relaxed text-white/60">
                    Misurazione delle visite e degli eventi consentiti.
                  </p>
                </div>
                <input
                  id="basegrid-analytics-consent"
                  type="checkbox"
                  checked={analyticsEnabled}
                  onChange={(event) => setAnalyticsEnabled(event.currentTarget.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
                />
              </div>
            </div>
          ) : null}

          <div className="mt-3 grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() => chooseConsent(false)}
              className="min-h-9 rounded-lg border border-white/20 px-2 py-1.5 text-[11px] font-medium transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Rifiuta
            </button>
            {showDetails ? (
              <button
                type="button"
                onClick={() => chooseConsent(analyticsEnabled)}
                className="min-h-9 rounded-lg border border-white/20 px-2 py-1.5 text-[11px] font-medium transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Salva scelta
              </button>
            ) : (
              <button
                type="button"
                aria-expanded={showDetails}
                aria-controls="basegrid-consent-details"
                onClick={() => setShowDetails(true)}
                className="min-h-9 rounded-lg border border-white/20 px-2 py-1.5 text-[11px] font-medium transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Personalizza
              </button>
            )}
            <button
              type="button"
              onClick={() => chooseConsent(true)}
              className="min-h-9 rounded-lg border border-primary/50 bg-primary/15 px-2 py-1.5 text-[11px] font-medium transition hover:bg-primary/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Accetta analytics
            </button>
          </div>
        </aside>
      ) : (
        <button
          type="button"
          onClick={openPreferences}
          className="fixed bottom-3 left-3 z-[70] rounded-full border border-white/15 bg-[#111827]/90 px-3 py-2 text-xs text-white/75 shadow-lg backdrop-blur hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          aria-label="Apri preferenze cookie e privacy"
        >
          Preferenze privacy
        </button>
      )}
    </>
  );
}
