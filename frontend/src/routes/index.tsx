import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { Nav } from "@/components/landing/Nav";
import { AuthModal } from "@/components/landing/AuthModal";
import { FloatingMockups } from "@/components/landing/Mockups";
import { WorkflowShowcase } from "@/components/landing/WorkflowShowcase";
import {
  HowItWorks,
  Features,
  TimeSavings,
  Pricing,
  Support,
  Footer,
} from "@/components/landing/Sections";

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>) => ({
    auth: search.auth === "login" ? ("login" as const) : undefined,
  }),
  head: () => ({
    meta: [
      { title: "BaseGrid — Gestionale operativo per imprese elettriche" },
      {
        name: "description",
        content:
          "BaseGrid aiuta le imprese elettriche a organizzare clienti, sedi, asset, interventi, ore, materiali e rapportini PDF in un unico flusso operativo.",
      },
      { property: "og:title", content: "BaseGrid — Gestione interventi per imprese elettriche" },
      {
        property: "og:description",
        content:
          "Organizza il lavoro dei tecnici, raccogli i dati dell’intervento e prepara il rapportino per l’ufficio.",
      },
    ],
  }),
  component: Index,
});

function Index() {
  const { auth } = Route.useSearch();
  const [modal, setModal] = useState<null | "login" | "signup" | "forgot">(
    auth === "login" ? "login" : null,
  );

  useEffect(() => {
    if (auth === "login") setModal("login");
  }, [auth]);

  return (
    <div id="top" className="min-h-screen bg-[#090D16] text-white overflow-x-hidden">
      <Nav onLogin={() => setModal("login")} onSignup={() => setModal("signup")} />

      {/* HERO */}
      <section className="relative isolate overflow-hidden pt-28 sm:pt-36 pb-20 sm:pb-28">
        <div className="absolute inset-0 mesh-hero pointer-events-none" />
        <div className="absolute -top-20 right-[8%] h-72 w-72 rounded-full bg-primary/15 blur-3xl pointer-events-none motion-safe:animate-float-slow" />
        <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/10 to-transparent" />
        <div className="relative mx-auto max-w-7xl px-5 sm:px-8">
          <div className="grid lg:grid-cols-[1.02fr_0.98fr] gap-12 xl:gap-16 items-center">
            <div className="text-center lg:text-left">
              <div className="inline-flex items-center gap-2 rounded-full glass-dark px-3 py-1.5 text-xs text-white/80">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                Il gestionale operativo per imprese elettriche
              </div>
              <h1 className="mt-6 text-[2.65rem] sm:text-6xl xl:text-7xl font-semibold tracking-[-0.04em] leading-[1.04] text-white">
                Ogni intervento, sotto controllo.
                <span className="block text-white/50 mt-3">
                  Dal campo al rapportino, senza caos.
                </span>
              </h1>
              <p className="mt-6 text-base sm:text-lg text-white/70 max-w-xl mx-auto lg:mx-0 leading-relaxed">
                BaseGrid collega clienti, sedi, impianti, tecnici e interventi. Sul campo si
                registrano ore e materiali; in ufficio le informazioni sono pronte per controllare e
                condividere il rapportino PDF.
              </p>
              <div className="mt-8 flex flex-col sm:flex-row gap-3 sm:justify-center lg:justify-start">
                <button
                  onClick={() => setModal("signup")}
                  className="h-12 px-6 rounded-full bg-primary text-white font-medium btn-glow hover:bg-primary/90 active:scale-95 transition inline-flex items-center justify-center gap-2"
                >
                  Prova 14 giorni
                  <ArrowRight className="h-4 w-4" />
                </button>
                <a
                  href="#come-funziona"
                  className="h-12 px-6 rounded-full border border-white/15 text-white hover:bg-white/5 active:scale-95 transition inline-flex items-center justify-center"
                >
                  Scopri come funziona
                </a>
              </div>
              <p className="mt-4 text-xs text-white/50">
                14 giorni di prova gratuita · Nessuna carta richiesta per iniziare
              </p>
              <div className="mt-8 grid grid-cols-1 sm:grid-cols-3 gap-3 text-left">
                {[
                  {
                    title: "Meno doppio inserimento",
                    text: "Le informazioni dell’intervento seguono il flusso operativo.",
                  },
                  {
                    title: "Più visibilità",
                    text: "Clienti, sedi, asset e attività sono organizzati.",
                  },
                  {
                    title: "Rapportini pronti",
                    text: "Ore, materiali e firma raccolti nel report.",
                  },
                ].map((item) => (
                  <div
                    key={item.title}
                    className="rounded-xl border border-white/10 bg-white/[0.035] p-3.5 backdrop-blur-sm"
                  >
                    <p className="text-sm font-medium text-white">{item.title}</p>
                    <p className="mt-1 text-xs leading-relaxed text-white/55">{item.text}</p>
                  </div>
                ))}
              </div>
            </div>
            <div className="relative mx-auto w-full max-w-[620px] pt-3 sm:pt-6">
              <div className="absolute inset-8 rounded-full bg-primary/15 blur-3xl pointer-events-none" />
              <div className="relative">
                <FloatingMockups />
              </div>
              <p className="mt-1 text-center text-[11px] text-white/40">
                Anteprima illustrativa dell’interfaccia · non sono dati di produzione
              </p>
            </div>
          </div>
        </div>
      </section>

      <HowItWorks />
      <WorkflowShowcase />
      <Features />
      <TimeSavings />
      <section className="relative border-t border-white/5 py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-5 sm:px-8">
          <div className="grid gap-8 rounded-3xl border border-white/10 bg-gradient-to-br from-white/[0.06] via-white/[0.025] to-primary/[0.08] p-7 sm:p-10 md:grid-cols-[0.8fr_1.2fr] md:items-center">
            <div>
              <span className="text-xs uppercase tracking-[0.2em] text-primary/90">
                Il valore operativo
              </span>
              <h2 className="mt-3 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                Meno tempo a ricostruire il lavoro. Più tempo per gestirlo.
              </h2>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary">
                  <ArrowRight className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-white">Riduci i passaggi manuali</h3>
                  <p className="mt-1 text-sm leading-relaxed text-white/60">
                    Evita di ricopiare a fine giornata appunti sparsi in un documento separato.
                  </p>
                </div>
              </div>
              <div className="flex gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary">
                  <ArrowRight className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-white">Coordina ufficio e tecnici</h3>
                  <p className="mt-1 text-sm leading-relaxed text-white/60">
                    Mantieni collegati anagrafiche, interventi e informazioni raccolte sul campo.
                  </p>
                </div>
              </div>
              <div className="flex gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary">
                  <ArrowRight className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-white">
                    Controlla ciò che è stato registrato
                  </h3>
                  <p className="mt-1 text-sm leading-relaxed text-white/60">
                    Consulta ore, materiali e rapportini senza dover ricostruire tutto da messaggi
                    diversi.
                  </p>
                </div>
              </div>
              <div className="flex gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary">
                  <ArrowRight className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-white">
                    Prepara il passaggio all’ufficio
                  </h3>
                  <p className="mt-1 text-sm leading-relaxed text-white/60">
                    Genera un rapportino PDF da verificare e condividere. Non sostituisce un
                    gestionale contabile o fiscale.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
      <Pricing onSignup={() => setModal("signup")} />
      <Support onSignup={() => setModal("signup")} />
      <Footer />

      <AuthModal
        open={modal !== null}
        mode={modal ?? "login"}
        onClose={() => setModal(null)}
        onSwitch={(m) => setModal(m)}
      />
    </div>
  );
}
