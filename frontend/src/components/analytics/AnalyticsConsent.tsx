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

  useEffect(() => {
    const storedConsent = getStoredAnalyticsConsent();
    if (storedConsent) {
      setAnalyticsConsent(storedConsent);
      setConsent(storedConsent);
    } else {
      setShowPreferences(true);
    }
  }, []);

  useEffect(() => {
    if (consent === "accepted") {
      trackAnalyticsPageView(pathname);
    }
  }, [consent, pathname]);

  const chooseConsent = (choice: Exclude<AnalyticsConsent, null>) => {
    setAnalyticsConsent(choice);
    setConsent(choice);
    setShowPreferences(false);
  };

  return (
    <>
      {showPreferences ? (
        <aside
          aria-label="Preferenze privacy e analytics"
          className="fixed bottom-4 left-4 right-4 z-[80] mx-auto max-w-xl rounded-2xl border border-white/15 bg-[#111827] p-4 text-white shadow-2xl sm:left-auto sm:right-5 sm:p-5"
        >
          <h2 className="text-sm font-semibold">Preferenze privacy</h2>
          <p className="mt-2 text-sm leading-relaxed text-white/75">
            {
              "BaseGrid usa Google Analytics per misurare le visite e migliorare il servizio. Il container di analisi viene caricato solo dopo il consenso. Non inviamo email, dati dei clienti o contenuti dei moduli agli eventi di navigazione."
            }
          </p>
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={() => chooseConsent("rejected")}
              className="min-h-10 rounded-lg border border-white/20 px-4 text-sm font-medium hover:bg-white/5"
            >
              Rifiuta
            </button>
            <button
              type="button"
              onClick={() => chooseConsent("accepted")}
              className="min-h-10 rounded-lg bg-primary px-4 text-sm font-medium text-white hover:bg-primary/90"
            >
              Accetta analytics
            </button>
          </div>
        </aside>
      ) : (
        <button
          type="button"
          onClick={() => setShowPreferences(true)}
          className="fixed bottom-3 left-3 z-[70] rounded-full border border-white/15 bg-[#111827]/90 px-3 py-2 text-xs text-white/75 shadow-lg hover:text-white"
          aria-label="Apri preferenze privacy"
        >
          Preferenze privacy
        </button>
      )}
    </>
  );
}
