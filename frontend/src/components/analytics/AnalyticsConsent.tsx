import { useEffect, useState } from "react";
import {
  getStoredAnalyticsConsent,
  setAnalyticsConsent,
  trackAnalyticsPageView,
  type AnalyticsConsent,
} from "@/lib/analytics";

export function AnalyticsConsent({ pathname }: { pathname: string }) {
  const [consent, setConsent] = useState<AnalyticsConsent>(null);
  const [showPreferences, setShowPreferences] = useState(false);
  const [analyticsEnabled, setAnalyticsEnabled] = useState(false);

  useEffect(() => {
    const storedConsent = getStoredAnalyticsConsent();
    if (storedConsent) {
      setAnalyticsConsent(storedConsent.analytics, false);
      setConsent(storedConsent);
      setAnalyticsEnabled(storedConsent.analytics);
    } else {
      // No saved choice means optional analytics remains disabled and the banner is shown.
      setShowPreferences(true);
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
    setShowPreferences(false);
  };

  const openPreferences = () => {
    setAnalyticsEnabled(consent?.analytics ?? false);
    setShowPreferences(true);
  };

  return (
    <>
      {showPreferences ? (
        <aside
          role="dialog"
          aria-modal="false"
          aria-labelledby="basegrid-consent-title"
          aria-describedby="basegrid-consent-description"
          className="fixed bottom-4 left-4 right-4 z-[80] mx-auto max-w-xl rounded-2xl border border-white/15 bg-[#111827] p-4 text-white shadow-2xl sm:left-auto sm:right-5 sm:p-5"
        >
          <h2 id="basegrid-consent-title" className="text-sm font-semibold">
            Preferenze cookie e privacy
          </h2>
          <p
            id="basegrid-consent-description"
            className="mt-2 text-sm leading-relaxed text-white/75"
          >
            I cookie tecnici necessari al funzionamento e alla sicurezza restano attivi. Gli strumenti di analisi
            facoltativi, incluso Google Tag Manager, vengono caricati solo se
            abiliti Analytics. Puoi rifiutare gli strumenti facoltativi senza perdere l'accesso al
            servizio e modificare la scelta in qualsiasi momento.
          </p>

          <div className="mt-4 rounded-lg border border-white/10 p-3">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-medium">Cookie tecnici necessari</p>
                <p className="mt-1 text-xs leading-relaxed text-white/60">
                  Necessari per funzionalità essenziali, autenticazione e sicurezza.
                </p>
              </div>
              <span className="shrink-0 text-xs font-medium text-white/60">Sempre attivi</span>
            </div>
            <div className="mt-3 flex items-start justify-between gap-4">
              <div>
                <label htmlFor="basegrid-analytics-consent" className="text-sm font-medium">
                  Analytics facoltativi
                </label>
                <p className="mt-1 text-xs leading-relaxed text-white/60">
                  Misurazione delle visite e degli eventi di utilizzo consentiti.
                </p>
              </div>
              <input
                id="basegrid-analytics-consent"
                type="checkbox"
                checked={analyticsEnabled}
                onChange={(event) => setAnalyticsEnabled(event.currentTarget.checked)}
                className="mt-1 h-4 w-4 accent-primary"
              />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={() => chooseConsent(false)}
              className="min-h-10 rounded-lg border border-white/20 px-4 text-sm font-medium hover:bg-white/5"
            >
              Rifiuta facoltativi
            </button>
            <button
              type="button"
              onClick={() => chooseConsent(analyticsEnabled)}
              className="min-h-10 rounded-lg border border-white/20 px-4 text-sm font-medium hover:bg-white/5"
            >
              Salva preferenze
            </button>
            <button
              type="button"
              onClick={() => chooseConsent(true)}
              className="min-h-10 rounded-lg border border-white/20 px-4 text-sm font-medium hover:bg-white/5"
            >
              Accetta tutti
            </button>
          </div>
        </aside>
      ) : (
        <button
          type="button"
          onClick={openPreferences}
          className="fixed bottom-3 left-3 z-[70] rounded-full border border-white/15 bg-[#111827]/90 px-3 py-2 text-xs text-white/75 shadow-lg hover:text-white"
          aria-label="Apri preferenze cookie e privacy"
        >
          Preferenze privacy
        </button>
      )}
    </>
  );
}
