import { createFileRoute } from "@tanstack/react-router";
import {
  AlertTriangle,
  BookOpen,
  Building2,
  FileText,
  Package,
  Users,
  Wrench,
} from "lucide-react";

export const Route = createFileRoute("/guida")({
  head: () => ({
    meta: [
      { title: "Guida operativa · BaseGrid" },
      {
        name: "description",
        content: "Guida pratica per configurare e usare BaseGrid nella gestione quotidiana dell'impresa.",
      },
    ],
  }),
  component: OperationalGuide,
});

const sections = [
  {
    id: "clienti",
    title: "1. Clienti e sedi",
    icon: Building2,
    steps: [
      "Apri Dashboard e scegli “Clienti & Cantieri” dal menu laterale.",
      "Crea prima il cliente con i recapiti disponibili; poi registra la sede con indirizzo e città.",
      "Prima di salvare un nuovo intervento, controlla che cliente e sede siano quelli corretti: lo storico deve restare associato all'azienda e al luogo giusti.",
    ],
  },
  {
    id: "impianti",
    title: "2. Impianti e asset",
    icon: Wrench,
    steps: [
      "Apri “Impianti & Asset” e registra l'apparecchiatura presso la sede pertinente.",
      "Compila i dati identificativi disponibili, come nome, tipo, marca, modello o matricola, senza inventare valori mancanti.",
      "Mantieni aggiornati stato e informazioni tecniche quando cambiano; verifica il collegamento al cliente e alla sede.",
    ],
  },
  {
    id: "interventi",
    title: "3. Interventi",
    icon: Wrench,
    steps: [
      "Apri “Gestione Interventi” e crea o seleziona l'intervento da gestire.",
      "Controlla cliente, sede, assegnazione del tecnico, data e stato prima di salvare.",
      "Aggiorna lo stato durante il lavoro. Non segnare un intervento completato finché le attività non sono realmente concluse.",
      "Quando disponibile, usa l'azione di creazione del rapportino dall'intervento per mantenere il collegamento tra lavoro e documento.",
    ],
  },
  {
    id: "rapportini",
    title: "4. Rapportini e PDF",
    icon: FileText,
    steps: [
      "Apri “Archivio Rapportini” o crea un rapportino partendo dall'intervento.",
      "Verifica data, tecnico, ore di lavoro e viaggio, materiali, note e altri dati richiesti.",
      "Raccogli la firma soltanto con il consenso del cliente e controlla il documento prima dell'anteprima, del download o della stampa del PDF.",
      "Correggi i dati nel sistema se trovi errori: non considerare un PDF generato una prova che i dati inseriti siano corretti.",
    ],
  },
  {
    id: "materiali",
    title: "5. Materiali",
    icon: Package,
    steps: [
      "Apri “Materiali” per registrare o consultare i materiali utilizzati secondo le funzioni mostrate nell'interfaccia.",
      "Riporta quantità e descrizioni reali e collega l'utilizzo al lavoro corretto quando l'interfaccia lo consente.",
      "Verifica le disponibilità prima di basarti sui dati per decisioni operative: la presenza della sezione non sostituisce una verifica fisica del magazzino.",
    ],
  },
  {
    id: "team",
    title: "6. Collaboratori e permessi",
    icon: Users,
    steps: [
      "Apri “Collaboratori & Team” per gestire gli utenti aziendali consentiti dal tuo ruolo.",
      "Invita soltanto persone autorizzate e assegna il ruolo minimo necessario per il lavoro da svolgere.",
      "La configurazione iniziale deve essere completata dal titolare; se sei un collaboratore e vieni bloccato, contatta il titolare dell'azienda.",
    ],
  },
  {
    id: "impostazioni",
    title: "7. Profilo e impostazioni aziendali",
    icon: Building2,
    steps: [
      "“Profilo Utente” riguarda il tuo account personale; “Impostazioni Aziendali” riguarda i dati condivisi dell'impresa.",
      "Controlla ragione sociale, indirizzo, partita IVA se applicabile, email e telefono aziendali, area servita, servizi offerti, lingua, fuso orario e tariffa oraria predefinita.",
      "Le note predefinite possono comparire nei rapportini. Il logo è facoltativo: controlla l'anteprima del PDF dopo averlo salvato.",
      "La partita IVA e le informazioni aziendali non attivano da sole integrazioni fiscali o contabili.",
    ],
  },
];

function OperationalGuide() {
  return (
    <main className="min-h-screen bg-[#090D16] px-4 py-10 text-white sm:px-8">
      <div className="mx-auto max-w-4xl">
        <a
          href="/dashboard"
          className="inline-flex min-h-11 items-center rounded-lg border border-white/10 px-4 text-sm text-white/75 hover:bg-white/5"
        >
          ← Torna a BaseGrid
        </a>
        <header className="mt-8 rounded-2xl border border-emerald-300/20 bg-emerald-300/5 p-6 sm:p-8">
          <div className="flex items-center gap-3 text-emerald-200">
            <BookOpen className="h-7 w-7" aria-hidden="true" />
            <p className="text-xs font-semibold uppercase tracking-[0.18em]">Manuale operativo</p>
          </div>
          <h1 className="mt-4 text-3xl font-semibold tracking-tight sm:text-4xl">
            Usa BaseGrid, passo dopo passo
          </h1>
          <p className="mt-4 max-w-3xl text-sm leading-7 text-white/70 sm:text-base">
            Il percorso consigliato è: configura l'azienda, crea clienti e sedi, registra gli
            impianti, pianifica gli interventi, compila i rapportini e verifica i PDF. I nomi delle
            sezioni qui sotto corrispondono alle aree disponibili nell'interfaccia.
          </p>
          <nav aria-label="Indice della guida" className="mt-6 flex flex-wrap gap-2">
            {sections.map((section) => (
              <a
                key={section.id}
                href={`#${section.id}`}
                className="rounded-full border border-white/10 px-3 py-2 text-xs text-white/75 hover:border-emerald-300/40 hover:text-white"
              >
                {section.title.replace(/^\d+\. /, "")}
              </a>
            ))}
            <a
              href="#limiti"
              className="rounded-full border border-amber-300/20 px-3 py-2 text-xs text-amber-200"
            >
              Limiti attuali
            </a>
          </nav>
        </header>

        <div className="mt-6 grid gap-4">
          {sections.map((section) => {
            const Icon = section.icon;
            return (
              <section
                key={section.id}
                id={section.id}
                className="scroll-mt-6 rounded-2xl border border-white/10 bg-white/[0.03] p-5 sm:p-7"
              >
                <div className="flex items-center gap-3">
                  <Icon className="h-5 w-5 text-emerald-300" aria-hidden="true" />
                  <h2 className="text-xl font-semibold">{section.title}</h2>
                </div>
                <ol className="mt-4 list-decimal space-y-3 pl-5 text-sm leading-7 text-white/70">
                  {section.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
                <a
                  href="/dashboard"
                  className="mt-5 inline-flex min-h-10 items-center text-sm font-medium text-emerald-200 hover:text-emerald-100"
                >
                  Apri BaseGrid →
                </a>
              </section>
            );
          })}
        </div>

        <section
          id="limiti"
          className="mt-6 scroll-mt-6 rounded-2xl border border-amber-300/20 bg-amber-300/5 p-5 sm:p-7"
        >
          <div className="flex items-center gap-3">
            <AlertTriangle className="h-5 w-5 text-amber-200" aria-hidden="true" />
            <h2 className="text-xl font-semibold">Limiti da conoscere</h2>
          </div>
          <ul className="mt-4 list-disc space-y-3 pl-5 text-sm leading-7 text-white/75">
            <li>
              <strong>Abbonamenti e prova gratuita:</strong> il checkout online non è configurato.
              Questa guida non attiva pagamenti, piani o una prova di sette giorni; non inserire
              dati di pagamento aspettandoti un'attivazione automatica.
            </li>
            <li>
              <strong>Fatturazione fiscale e contabilità:</strong> non considerare BaseGrid
              un'integrazione fiscale o contabile; i dati aziendali e i rapportini non equivalgono a
              fatture elettroniche.
            </li>
            <li>
              <strong>Funzioni non presenti nel menu attuale:</strong> non sono esposte come aree
              operative dedicate le sezioni autonome di preventivi/commesse, calendario e
              manutenzioni. Non basare processi aziendali su queste funzioni finché non sono
              disponibili e verificate nell'app.
            </li>
            <li>
              <strong>Controllo dei dati:</strong> la guida descrive i flussi visibili, ma non
              sostituisce la verifica dei dati inseriti, delle autorizzazioni e dei documenti prima
              di condividerli.
            </li>
          </ul>
        </section>

        <footer className="py-8 text-center text-xs leading-6 text-white/40">
          BaseGrid · Guida pratica aggiornata in base alle aree presenti nell'interfaccia. Le
          funzioni possono cambiare con i rilasci.
        </footer>
      </div>
    </main>
  );
}
