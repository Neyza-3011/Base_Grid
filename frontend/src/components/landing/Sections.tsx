import { useState } from "react";
import {
  Check,
  Zap,
  Shield,
  FileText,
  Building2,
  Wrench,
  CalendarDays,
  Clock3,
  ClipboardCheck,
  ArrowRight,
} from "lucide-react";

export function HowItWorks() {
  const steps = [
    {
      icon: Building2,
      title: "1. Organizza la base clienti",
      desc: "Crea clienti, sedi e asset per ritrovare le informazioni dell’impianto quando serve.",
    },
    {
      icon: CalendarDays,
      title: "2. Gestisci gli interventi",
      desc: "Registra l’attività, assegna il tecnico e mantieni il lavoro operativo organizzato.",
    },
    {
      icon: ClipboardCheck,
      title: "3. Registra il lavoro svolto",
      desc: "Raccogli ore, materiali e informazioni dell’intervento direttamente nel flusso operativo.",
    },
    {
      icon: FileText,
      title: "4. Prepara il rapportino",
      desc: "Genera il PDF con i dati registrati e la firma raccolta sul dispositivo, quando prevista.",
    },
  ];

  return (
    <section id="come-funziona" className="relative border-t border-white/5 py-20 sm:py-28">
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <div className="max-w-3xl">
          <span className="text-xs uppercase tracking-[0.2em] text-primary/80">Come funziona</span>
          <h2 className="mt-3 text-3xl font-semibold tracking-tight text-white sm:text-5xl">
            Un flusso chiaro, dalla richiesta al lavoro documentato.
          </h2>
          <p className="mt-5 max-w-2xl text-base leading-relaxed text-white/60">
            Meno informazioni disperse tra fogli, messaggi e file separati. BaseGrid mette in
            relazione i dati operativi che servono all’impresa per seguire l’intervento e preparare
            il rapportino.
          </p>
        </div>
        <div className="mt-12 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {steps.map((step, index) => (
            <article
              key={step.title}
              className="group rounded-2xl border border-white/10 bg-white/[0.025] p-6 transition-[transform,background-color,border-color,box-shadow] duration-500 hover:-translate-y-1 hover:border-primary/40 hover:bg-white/[0.045] hover:shadow-[0_24px_70px_-40px_rgba(59,130,246,0.65)] motion-reduce:transition-none"
              style={{ transformStyle: "preserve-3d" }}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium tracking-[0.18em] text-white/40">
                  PASSAGGIO 0{index + 1}
                </span>
                <span className="grid h-11 w-11 place-items-center rounded-xl border border-primary/20 bg-primary/10 text-primary transition-transform duration-500 group-hover:rotate-[-6deg] group-hover:scale-110 motion-reduce:transition-none">
                  <step.icon className="h-5 w-5" />
                </span>
              </div>
              <h3 className="mt-7 text-lg font-semibold text-white">{step.title}</h3>
              <p className="mt-3 text-sm leading-relaxed text-white/60">{step.desc}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

export function Features() {
  const items = [
    {
      icon: Building2,
      title: "Clienti e sedi",
      description: "Organizza le anagrafiche e collega le sedi al cliente corretto.",
      detail: "Meno tempo a cercare indirizzi e riferimenti prima dell’uscita.",
    },
    {
      icon: Wrench,
      title: "Asset e impianti",
      description: "Tieni in ordine le informazioni sugli asset associati a clienti e sedi.",
      detail: "Una base operativa più chiara per seguire gli impianti nel tempo.",
    },
    {
      icon: CalendarDays,
      title: "Interventi e tecnici",
      description: "Gestisci le attività operative e le informazioni legate all’intervento.",
      detail: "Ufficio e squadra lavorano su dati collegati, non su appunti isolati.",
    },
    {
      icon: Clock3,
      title: "Ore e materiali",
      description: "Registra il lavoro e i materiali utilizzati nel contesto dell’intervento.",
      detail: "Informazioni più complete per controllare quanto è stato svolto.",
    },
    {
      icon: FileText,
      title: "Rapportini e PDF",
      description: "Genera rapportini con i dati registrati e il branding aziendale supportato.",
      detail: "Un documento da controllare e condividere con il cliente o l’ufficio.",
    },
    {
      icon: Shield,
      title: "Ruoli e accessi",
      description: "Ruoli applicativi distinti per i diversi profili operativi.",
      detail: "Ogni utente accede alle funzioni consentite dal proprio ruolo.",
    },
  ];

  return (
    <section id="funzionalita" className="relative border-t border-white/5 py-20 sm:py-28">
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <div className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
          <div className="max-w-3xl">
            <span className="text-xs uppercase tracking-[0.2em] text-primary/80">Il software</span>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight text-white sm:text-5xl">
              Le funzioni essenziali per seguire il lavoro dell’impresa elettrica.
            </h2>
          </div>
          <p className="max-w-sm text-sm leading-relaxed text-white/60">
            Non un semplice generatore di PDF: un flusso operativo che collega anagrafiche,
            impianti, interventi e documentazione.
          </p>
        </div>
        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item, index) => (
            <article
              key={item.title}
              className="group relative overflow-hidden rounded-2xl border border-white/10 bg-white/[0.025] p-6 transition-[transform,border-color,background-color] duration-500 hover:-translate-y-1 hover:border-primary/40 hover:bg-white/[0.045] motion-reduce:transition-none"
              style={{ transformStyle: "preserve-3d" }}
            >
              <div className="absolute -right-10 -top-10 h-28 w-28 rounded-full bg-primary/0 blur-2xl transition-colors duration-500 group-hover:bg-primary/15" />
              <div className="relative">
                <div className="grid h-11 w-11 place-items-center rounded-xl border border-primary/20 bg-primary/10 text-primary transition-transform duration-500 group-hover:rotate-[-5deg] group-hover:scale-110 motion-reduce:transition-none">
                  <item.icon className="h-5 w-5" />
                </div>
                <h3 className="mt-5 text-lg font-semibold text-white">{item.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-white/70">{item.description}</p>
                <p className="mt-4 border-t border-white/10 pt-4 text-xs leading-relaxed text-white/45">
                  {item.detail}
                </p>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

export function TimeSavings() {
  const [interventionsPerWeek, setInterventionsPerWeek] = useState(20);
  const [currentMinutes, setCurrentMinutes] = useState(15);
  const [targetMinutes, setTargetMinutes] = useState(5);

  const safeInterventions = Math.max(0, Math.min(500, interventionsPerWeek));
  const safeCurrentMinutes = Math.max(0, Math.min(500, currentMinutes));
  const safeTargetMinutes = Math.max(0, Math.min(500, targetMinutes));
  const minutesSavedPerIntervention = Math.max(0, safeCurrentMinutes - safeTargetMinutes);
  const minutesSavedWeekly = safeInterventions * minutesSavedPerIntervention;
  const monthlyHours = (minutesSavedWeekly * 4.33) / 60;
  const annualHours = (minutesSavedWeekly * 52) / 60;
  const formatHours = (hours: number) =>
    new Intl.NumberFormat("it-IT", { maximumFractionDigits: 1 }).format(hours);

  return (
    <section id="tempo-risparmiato" className="relative border-t border-white/5 py-20 sm:py-28">
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <div className="grid gap-10 lg:grid-cols-[0.9fr_1.1fr] lg:items-start">
          <div className="max-w-xl">
            <span className="text-xs uppercase tracking-[0.2em] text-primary/80">
              Il tempo che puoi recuperare
            </span>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight text-white sm:text-5xl">
              Quanto tempo assorbono oggi i tuoi rapportini?
            </h2>
            <p className="mt-5 text-base leading-relaxed text-white/60">
              Inserisci i tuoi volumi e una stima del tempo necessario prima e dopo l’adozione di un
              flusso digitale. Il risultato è un calcolo indicativo, non una promessa di risparmio
              misurato.
            </p>
            <div className="mt-6 rounded-xl border border-white/10 bg-white/[0.025] p-4">
              <p className="text-sm font-medium text-white">Come interpretare la stima</p>
              <p className="mt-1.5 text-sm leading-relaxed text-white/55">
                Il tempo effettivo dipende da come lavora la tua impresa, dalla completezza dei dati
                e dall’adozione del team. Confronta i risultati con una settimana reale prima di
                prendere decisioni.
              </p>
            </div>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/[0.025] p-5 sm:p-7">
            <div className="grid gap-5 sm:grid-cols-3">
              <div>
                <label
                  htmlFor="bg-interventions-week"
                  className="block text-xs font-medium leading-relaxed text-white/65"
                >
                  Interventi a settimana
                </label>
                <input
                  id="bg-interventions-week"
                  type="number"
                  min={0}
                  max={500}
                  step={1}
                  value={interventionsPerWeek}
                  onChange={(event) =>
                    setInterventionsPerWeek(
                      Math.max(0, Math.min(500, Number(event.target.value) || 0)),
                    )
                  }
                  className="mt-2 h-11 w-full rounded-lg border border-white/15 bg-[#090D16] px-3 text-sm text-white outline-none transition focus:border-primary/70 focus:ring-2 focus:ring-primary/20"
                />
              </div>
              <div>
                <label
                  htmlFor="bg-current-minutes"
                  className="block text-xs font-medium leading-relaxed text-white/65"
                >
                  Minuti oggi per rapportino
                </label>
                <input
                  id="bg-current-minutes"
                  type="number"
                  min={0}
                  max={500}
                  step={1}
                  value={currentMinutes}
                  onChange={(event) =>
                    setCurrentMinutes(Math.max(0, Math.min(500, Number(event.target.value) || 0)))
                  }
                  className="mt-2 h-11 w-full rounded-lg border border-white/15 bg-[#090D16] px-3 text-sm text-white outline-none transition focus:border-primary/70 focus:ring-2 focus:ring-primary/20"
                />
              </div>
              <div>
                <label
                  htmlFor="bg-target-minutes"
                  className="block text-xs font-medium leading-relaxed text-white/65"
                >
                  Minuti stimati con BaseGrid
                </label>
                <input
                  id="bg-target-minutes"
                  type="number"
                  min={0}
                  max={500}
                  step={1}
                  value={targetMinutes}
                  onChange={(event) =>
                    setTargetMinutes(Math.max(0, Math.min(500, Number(event.target.value) || 0)))
                  }
                  className="mt-2 h-11 w-full rounded-lg border border-white/15 bg-[#090D16] px-3 text-sm text-white outline-none transition focus:border-primary/70 focus:ring-2 focus:ring-primary/20"
                />
              </div>
            </div>
            <div className="mt-6 grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
                <p className="text-xs text-white/50">
                  Tempo potenzialmente recuperabile / settimana
                </p>
                <p className="mt-2 text-2xl font-semibold tabular text-white">
                  {formatHours(minutesSavedWeekly / 60)} h
                </p>
              </div>
              <div className="rounded-xl border border-primary/25 bg-primary/[0.09] p-4">
                <p className="text-xs text-white/60">Stima mensile</p>
                <p className="mt-2 text-2xl font-semibold tabular text-white">
                  {formatHours(monthlyHours)} h
                </p>
              </div>
              <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
                <p className="text-xs text-white/50">Stima annuale</p>
                <p className="mt-2 text-2xl font-semibold tabular text-white">
                  {formatHours(annualHours)} h
                </p>
              </div>
            </div>
            <p className="mt-4 text-[11px] leading-relaxed text-white/40">
              Calcolo: interventi settimanali × minuti di differenza per rapportino. La stima
              mensile usa 4,33 settimane; quella annuale 52. I valori iniziali sono un esempio
              modificabile, non dati osservati sui clienti BaseGrid.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

export function Pricing({ onSignup }: { onSignup: () => void }) {
  const tiers = [
    {
      name: "Starter",
      price: "39",
      audience: "Fino a 3 utenti",
      description: "Per piccole imprese elettriche.",
      features: [
        "Gestione clienti, sedi e interventi",
        "Registrazione di ore e materiali",
        "Rapportini PDF e firma su display",
        "Ruoli e accessi per il team",
      ],
      highlight: false,
    },
    {
      name: "Team",
      price: "69",
      audience: "Fino a 6 utenti",
      description: "Per aziende con più tecnici e interventi ricorrenti.",
      features: [
        "Tutto ciò che include Starter",
        "Registro asset e impianti collegati",
        "Coordinamento di un team più ampio",
      ],
      highlight: true,
    },
    {
      name: "Business",
      price: "99",
      audience: "Fino a 10 utenti",
      description: "Per imprese con un’organizzazione più strutturata.",
      features: [
        "Tutto ciò che include Team",
        "Logo aziendale nei rapportini PDF",
        "Più capacità per l'ufficio e i tecnici",
      ],
      highlight: false,
    },
    {
      name: "Business Plus",
      price: "149",
      audience: "Da 11 a 20 utenti, secondo il pacchetto",
      description: "Per aziende con più squadre e flussi di lavoro più complessi.",
      features: [
        "Tutte le funzionalità Business",
        "Fino a 20 utenti per pacchetto",
        "Adatto a team operativi più numerosi",
      ],
      highlight: false,
    },
  ];

  return (
    <section id="prezzi" className="relative border-t border-white/5 py-20 sm:py-28">
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <div className="mx-auto max-w-3xl text-center">
          <span className="text-xs uppercase tracking-[0.2em] text-primary/80">Prezzi</span>
          <h2 className="mt-3 text-3xl font-semibold tracking-tight text-white sm:text-5xl">
            Un piano adatto alla dimensione della tua squadra.
          </h2>
          <p className="mt-5 text-base leading-relaxed text-white/60">
            Tutti i prezzi sono mensili. Scegli in base al numero di persone che devono usare
            BaseGrid.
          </p>
        </div>
        <div className="mt-12 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {tiers.map((tier) => (
            <article
              key={tier.name}
              className={`relative flex flex-col rounded-2xl border p-6 transition-[transform,border-color,box-shadow,background-color] duration-500 hover:-translate-y-1 hover:shadow-[0_24px_70px_-40px_rgba(59,130,246,0.65)] motion-reduce:transition-none ${
                tier.highlight
                  ? "border-primary/50 bg-gradient-to-b from-primary/15 via-white/[0.035] to-white/[0.015]"
                  : "border-white/10 bg-white/[0.025] hover:border-white/20"
              }`}
              style={{ transformStyle: "preserve-3d" }}
            >
              {tier.highlight && (
                <span className="absolute -top-3 left-5 rounded-full border border-primary/30 bg-[#10182a] px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-blue-200">
                  Per squadre
                </span>
              )}
              <h3 className="mt-1 text-lg font-semibold text-white">{tier.name}</h3>
              <p className="mt-2 min-h-[42px] text-sm leading-relaxed text-white/55">
                {tier.description}
              </p>
              <div className="mt-6 flex items-baseline gap-1">
                <span className="text-4xl font-bold tracking-tight text-white tabular">
                  €{tier.price}
                </span>
                <span className="text-sm text-white/45">/mese</span>
              </div>
              <p className="mt-3 min-h-[44px] text-sm font-medium text-white/80">{tier.audience}</p>
              <div className="my-5 h-px bg-white/10" />
              <ul className="flex-1 space-y-3">
                {tier.features.map((feature) => (
                  <li
                    key={feature}
                    className="flex items-start gap-2.5 text-xs leading-relaxed text-white/65"
                  >
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                    {feature}
                  </li>
                ))}
              </ul>
              <button
                onClick={onSignup}
                className={`mt-7 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold transition active:scale-[0.98] ${
                  tier.highlight
                    ? "bg-primary text-white btn-glow hover:bg-primary/90"
                    : "border border-white/15 bg-white/[0.04] text-white hover:bg-white/[0.09]"
                }`}
              >
                Prova 14 giorni <ArrowRight className="h-4 w-4" />
              </button>
            </article>
          ))}
        </div>
        <p className="mx-auto mt-7 max-w-3xl text-center text-xs leading-relaxed text-white/45">
          La prova dura 14 giorni, non richiede una carta e non avvia addebiti automatici.
          L’attivazione del piano a pagamento viene gestita separatamente: il checkout online non è
          ancora disponibile.
        </p>
      </div>
    </section>
  );
}

export function Support({ onSignup }: { onSignup: () => void }) {
  return (
    <section id="supporto" className="relative py-24 sm:py-32 border-t border-white/5">
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <div className="rounded-3xl overflow-hidden hairline bg-gradient-to-br from-primary/20 via-transparent to-emerald-500/10 p-10 sm:p-16 text-center relative">
          <div className="absolute inset-0 mesh-hero opacity-60" />
          <div className="relative">
            <Zap className="mx-auto h-8 w-8 text-primary" />
            <h2 className="mt-6 text-3xl sm:text-5xl font-semibold tracking-tight text-white">
              Porta ordine nel lavoro quotidiano della tua impresa.
            </h2>
            <p className="mt-4 text-white/70 max-w-xl mx-auto">
              Prova il flusso operativo con il tuo team e valuta quanto si adatta al modo in cui
              gestite gli interventi.
            </p>
            <div className="mt-8 flex justify-center">
              <button
                onClick={onSignup}
                className="mx-auto inline-flex h-12 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-white px-6 text-center font-medium text-slate-900 transition hover:bg-white/90 active:scale-95"
              >
                Prova 14 giorni <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export function Footer() {
  return (
    <footer className="border-t border-white/5 py-12">
      <div className="mx-auto max-w-7xl px-5 sm:px-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
        <div className="text-sm text-white/50">
          © {new Date().getFullYear()} BaseGrid. Tutti i diritti riservati.
        </div>
        <nav aria-label="Navigazione footer" className="flex flex-wrap gap-5 text-sm text-white/60">
          <a href="#funzionalita" className="hover:text-white transition-colors">
            Funzionalità
          </a>
          <a href="#come-funziona" className="hover:text-white transition-colors">
            Come funziona
          </a>
          <a href="#prezzi" className="hover:text-white transition-colors">
            Prezzi
          </a>
          <a href="#supporto" className="hover:text-white transition-colors">
            Prova gratuita
          </a>
        </nav>
      </div>
    </footer>
  );
}
