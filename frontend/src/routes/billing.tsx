import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Check, Zap, ArrowLeft, Building2 } from "lucide-react";
import { fetchServerSession, UserSession } from "@/lib/auth";
import { toast } from "sonner";

type TrialStatus = {
  status: "active_trial" | "expired" | "active_plan" | "legacy";
  trialStartedAt: string | null;
  trialEndsAt: string | null;
  daysRemaining: number | null;
};

export const Route = createFileRoute("/billing")({
  head: () => ({
    meta: [
      { title: "Piani e Abbonamento · BaseGrid" },
      {
        name: "description",
        content: "Consulta i piani BaseGrid. Attivazione online non disponibile.",
      },
    ],
  }),
  component: BillingPage,
});

function BillingPage() {
  const [currentUser, setCurrentUser] = useState<UserSession | null>(null);
  const [trialStatus, setTrialStatus] = useState<TrialStatus | null>(null);
  const [trialStatusLoading, setTrialStatusLoading] = useState(true);
  const navigate = useNavigate();

  useEffect(() => {
    fetchServerSession().then(async (usr) => {
      if (usr) {
        setCurrentUser(usr);
        try {
          const response = await fetch("/api/v1/company/trial", { credentials: "include" });
          if (response.ok) {
            setTrialStatus((await response.json()) as TrialStatus);
          } else {
            toast.error("Impossibile caricare lo stato della prova gratuita.");
          }
        } catch {
          toast.error("Errore di rete durante il caricamento dello stato della prova.");
        } finally {
          setTrialStatusLoading(false);
        }
      } else {
        toast.error("Sessione non valida o scaduta. Effettua l'accesso.");
        navigate({ to: "/" });
        setTrialStatusLoading(false);
      }
    });
  }, [navigate]);

  return (
    <div className="min-h-screen bg-[#0F172A] text-white flex flex-col justify-between p-4 sm:p-8">
      <div className="max-w-6xl mx-auto w-full">
        {/* Header */}
        <div className="flex items-center justify-between py-4 border-b border-white/10">
          <div className="flex items-center gap-3">
            <button
              onClick={() => navigate({ to: "/dashboard" })}
              className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white/80 hover:text-white transition"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div>
              <h1 className="text-xl font-bold tracking-tight">Abbonamento & Gateway Stripe</h1>
              <p className="text-xs text-white/60">
                {currentUser?.companyName || "Azienda B2B"} · Multi-tenant Subscription
              </p>
            </div>
          </div>
          {currentUser && (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-xs">
              <Building2 className="h-4 w-4 text-emerald-400" />
              <span>{currentUser.email}</span>
            </div>
          )}
        </div>

        {/* Title */}
        <div className="text-center my-10 max-w-2xl mx-auto">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs font-semibold uppercase tracking-wider mb-3">
            Attivazione online non disponibile
          </span>
          <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight">
            Scegli il piano per la tua squadra
          </h2>
          <p className="mt-2 text-white/70 text-sm">
            Prezzi e piani indicativi. Il checkout non è configurato: questa pagina non può avviare
            pagamenti né attivare un piano.
          </p>
        </div>

        <section
          aria-labelledby="trial-status-title"
          className="my-6 rounded-2xl border border-white/10 bg-white/[0.04] p-5"
          aria-live="polite"
        >
          <h3 id="trial-status-title" className="text-sm font-semibold">
            Stato della prova gratuita
          </h3>
          {trialStatusLoading ? (
            <p className="mt-2 text-sm text-white/60">Caricamento stato aziendale…</p>
          ) : trialStatus?.status === "active_trial" ? (
            <div className="mt-2">
              <p className="text-sm text-emerald-300">
                Prova gratuita attiva: {trialStatus.daysRemaining}{" "}
                {trialStatus.daysRemaining === 1 ? "giorno rimanente" : "giorni rimanenti"}.
              </p>
              <p className="mt-1 text-xs text-white/60">
                Scadenza:{" "}
                {trialStatus.trialEndsAt
                  ? new Date(trialStatus.trialEndsAt).toLocaleString("it-IT")
                  : "non disponibile"}
                . Non è richiesta una carta e non viene effettuato alcun addebito automatico.
              </p>
              <p className="mt-2 text-xs text-emerald-200">
                Durante la prova puoi utilizzare BaseGrid e creare o modificare dati operativi fino
                alla scadenza indicata sopra. Alla scadenza l&apos;azienda passa in sola lettura:
                per continuare a lavorare è necessario attivare un piano tramite il supporto, perché
                il checkout online non è configurato.
              </p>
            </div>
          ) : trialStatus?.status === "expired" ? (
            <div className="mt-2">
              <p className="text-sm font-medium text-amber-300">
                Prova terminata. L&apos;azienda è in sola lettura.
              </p>
              <p className="mt-1 text-xs text-white/60">
                Per riattivare le modifiche è necessario attivare un piano. Il checkout online non è
                configurato: contatta il supporto BaseGrid per la procedura manuale.
              </p>
            </div>
          ) : trialStatus?.status === "active_plan" ? (
            <p className="mt-2 text-sm text-emerald-300">
              Piano attivo. La prova gratuita non limita l&apos;azienda.
            </p>
          ) : (
            <p className="mt-2 text-sm text-white/60">
              Nessuna prova gratuita disponibile per questa azienda. Le aziende esistenti non
              ricevono una prova retroattiva.
            </p>
          )}
        </section>

        {/* Pricing Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 my-8">
          {/* Starter */}
          <div className="rounded-2xl bg-white/5 border border-white/10 p-6 flex flex-col justify-between hover:border-white/20 transition">
            <div>
              <h3 className="text-lg font-bold">Starter</h3>
              <p className="text-xs text-white/60 mt-1">Fino a 3 tecnici sul campo</p>
              <div className="my-6">
                <span className="text-3xl font-extrabold">€39</span>
                <span className="text-xs text-white/60"> / mese + IVA</span>
              </div>
              <ul className="space-y-2.5 text-xs text-white/80 mb-6">
                <li className="flex items-center gap-2">
                  <Check className="h-4 w-4 text-emerald-400 shrink-0" /> Rapportini illimitati
                </li>
                <li className="flex items-center gap-2">
                  <Check className="h-4 w-4 text-emerald-400 shrink-0" /> 3 App Tecnici
                </li>
                <li className="flex items-center gap-2">
                  <Check className="h-4 w-4 text-emerald-400 shrink-0" /> Firma cliente
                </li>
                <li className="flex items-center gap-2">
                  <Check className="h-4 w-4 text-emerald-400 shrink-0" /> Export PDF A4
                </li>
              </ul>
            </div>
            <button
              type="button"
              disabled
              title="Checkout non configurato"
              className="w-full py-2.5 rounded-xl bg-white/5 text-white/50 font-medium text-sm cursor-not-allowed"
            >
              Attivazione non disponibile
            </button>
          </div>

          {/* Pro Enterprise - Featured */}
          <div className="rounded-2xl bg-gradient-to-b from-emerald-500/20 to-emerald-950/40 border-2 border-emerald-500/50 p-6 flex flex-col justify-between shadow-2xl relative">
            <div className="absolute -top-3 left-1/2 -translate-x-1/2 px-3 py-0.5 rounded-full bg-emerald-500 text-slate-950 font-bold text-[10px] tracking-wider uppercase">
              Consigliato
            </div>
            <div>
              <h3 className="text-lg font-bold flex items-center gap-2">
                Team <Zap className="h-4 w-4 text-emerald-400" />
              </h3>
              <p className="text-xs text-white/60 mt-1">
                Per piccole e medie imprese fino a 6 utenti
              </p>
              <div className="my-6">
                <span className="text-3xl font-extrabold">€69</span>
                <span className="text-xs text-white/60"> / mese + IVA</span>
              </div>
              <ul className="space-y-2.5 text-xs text-white/90 mb-6">
                <li className="flex items-center gap-2">
                  <Check className="h-4 w-4 text-emerald-400 shrink-0" /> Tutto lo Starter +
                </li>
                <li className="flex items-center gap-2">
                  <Check className="h-4 w-4 text-emerald-400 shrink-0" /> Fino a 6 utenti
                </li>
                <li className="flex items-center gap-2">
                  <Check className="h-4 w-4 text-emerald-400 shrink-0" />
                  <span>Registro asset e impianti collegati</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="h-4 w-4 text-emerald-400 shrink-0" />
                  <span>Coordinamento ufficio e tecnici</span>
                </li>
              </ul>
            </div>
            <button
              type="button"
              disabled
              title="Checkout non configurato"
              className="w-full py-3 rounded-xl bg-white/5 text-white/50 font-bold text-sm cursor-not-allowed"
            >
              Attivazione non disponibile
            </button>
          </div>

          {/* Unlimited Enterprise */}
          <div className="rounded-2xl bg-white/5 border border-white/10 p-6 flex flex-col justify-between hover:border-white/20 transition">
            <div>
              <h3 className="text-lg font-bold">Business</h3>
              <p className="text-xs text-white/60 mt-1">
                Fino a 10 utenti; logo aziendale nei rapportini PDF
              </p>
              <div className="my-6">
                <span className="text-3xl font-extrabold">€99</span>
                <span className="text-xs text-white/60"> / mese + IVA</span>
              </div>
              <ul className="space-y-2.5 text-xs text-white/80 mb-6">
                <li className="flex items-center gap-2">
                  <Check className="h-4 w-4 text-emerald-400 shrink-0" />
                  <span>Tutto ciò che include Team, più branding aziendale</span>
                </li>
              </ul>
            </div>
            <button
              type="button"
              disabled
              title="Checkout non configurato"
              className="w-full py-2.5 rounded-xl bg-white/5 text-white/50 font-medium text-sm cursor-not-allowed"
            >
              Attivazione non disponibile
            </button>
          </div>
        </div>
      </div>

      <div className="text-center text-xs text-white/40 py-4 border-t border-white/10">
        BaseGrid · Pagamenti online non attivi. Nessun addebito o cambio piano viene eseguito da
        questa pagina.
      </div>
    </div>
  );
}
