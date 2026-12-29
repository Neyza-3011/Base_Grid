import {
  CalendarDays,
  CheckCircle2,
  Clock3,
  FileText,
  MapPin,
  Package,
  UserRound,
} from "lucide-react";

const steps = [
  {
    label: "Intervento",
    value: "Manutenzione quadro elettrico",
    meta: "Oggi · 09:00–12:00",
    state: "In corso",
  },
  {
    label: "Tecnico",
    value: "Marco Bianchi",
    meta: "Rossi Srl · Sede principale",
    state: "Assegnato",
  },
  {
    label: "Rapportino",
    value: "Rapportino intervento #BG-0248",
    meta: "Ore, materiali e checklist",
    state: "Da verificare",
  },
];

export function WorkflowShowcase() {
  return (
    <section
      aria-labelledby="workflow-showcase-title"
      className="relative border-t border-white/5 py-20 sm:py-28"
    >
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <div className="grid gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:items-center">
          <div className="max-w-xl">
            <span className="text-xs uppercase tracking-[0.2em] text-primary/80">
              Dentro BaseGrid
            </span>
            <h2
              id="workflow-showcase-title"
              className="mt-3 text-3xl font-semibold tracking-tight text-white sm:text-5xl"
            >
              Dal calendario al rapportino, con le informazioni collegate.
            </h2>
            <p className="mt-5 text-base leading-relaxed text-white/60">
              {
                "Una panoramica illustrativa delle schermate operative: pianificazione, assegnazione del tecnico e raccolta dei dati necessari a documentare l’intervento."
              }
            </p>
            <p className="mt-4 text-xs leading-relaxed text-white/40">
              Interfaccia dimostrativa con dati fittizi; non è una schermata di un account reale.
            </p>
          </div>
          <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#0B1220] text-white shadow-[0_35px_100px_-40px_rgba(37,99,235,0.5)]">
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full bg-rose-400/80" />
                <span className="h-2.5 w-2.5 rounded-full bg-amber-300/80" />
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/80" />
                <span className="ml-2 text-xs font-medium text-white/80">
                  BaseGrid · Area operativa
                </span>
              </div>
              <span className="rounded-full border border-white/10 px-2 py-1 text-[10px] text-white/50">
                DEMO
              </span>
            </div>
            <div className="grid sm:grid-cols-[150px_1fr]">
              <aside className="hidden border-r border-white/10 p-3 sm:block">
                <div className="mb-3 text-[10px] uppercase tracking-wider text-white/35">
                  Workspace
                </div>
                {[
                  "Dashboard",
                  "Calendario",
                  "Interventi",
                  "Clienti e sedi",
                  "Asset",
                  "Rapportini",
                ].map((item, index) => (
                  <div
                    key={item}
                    className={`mb-1 rounded-lg px-2 py-2 text-xs ${index === 2 ? "bg-blue-500/15 text-blue-200" : "text-white/55"}`}
                  >
                    {item}
                  </div>
                ))}
              </aside>
              <div className="min-w-0 p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-xs text-white/45">Panoramica di oggi</div>
                    <div className="mt-1 text-lg font-semibold">Attività operative</div>
                  </div>
                  <div className="flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-xs text-white/70">
                    <CalendarDays className="h-3.5 w-3.5" />
                    Oggi
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-3 gap-2">
                  {[
                    { label: "Interventi", value: "08" },
                    { label: "Tecnici", value: "04" },
                    { label: "Rapportini", value: "06" },
                  ].map((stat) => (
                    <div
                      key={stat.label}
                      className="rounded-xl border border-white/10 bg-white/[0.03] p-3"
                    >
                      <div className="text-[10px] text-white/45">{stat.label}</div>
                      <div className="mt-1 text-xl font-semibold tabular-nums">{stat.value}</div>
                    </div>
                  ))}
                </div>
                <div className="mt-4 space-y-2">
                  {steps.map((step, index) => (
                    <article
                      key={step.label}
                      className="rounded-xl border border-white/10 bg-white/[0.025] p-3 sm:p-4"
                    >
                      <div className="flex items-start gap-3">
                        <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-blue-500/10 text-blue-200">
                          {index === 0 ? (
                            <CalendarDays className="h-4 w-4" />
                          ) : index === 1 ? (
                            <UserRound className="h-4 w-4" />
                          ) : (
                            <FileText className="h-4 w-4" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[10px] uppercase tracking-wider text-white/40">
                              {step.label}
                            </span>
                            <span className="rounded-full bg-white/[0.06] px-2 py-1 text-[10px] text-white/65">
                              {step.state}
                            </span>
                          </div>
                          <div className="mt-1 truncate text-sm font-medium">{step.value}</div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-white/45">
                            {index === 0 ? (
                              <Clock3 className="h-3 w-3" />
                            ) : index === 1 ? (
                              <MapPin className="h-3 w-3" />
                            ) : (
                              <Package className="h-3 w-3" />
                            )}
                            {step.meta}
                          </div>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
                <div className="mt-3 flex items-center gap-2 text-[11px] text-emerald-300/80">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Un unico flusso di lavoro illustrativo
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
