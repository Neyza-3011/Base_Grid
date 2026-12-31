# P0.10 — Legal and privacy publication gate

## Decisione attuale

**Overall status: `BLOCKED`.** Questa checklist documenta i prerequisiti per pubblicare BaseGrid; non è un'informativa legale e non certifica la conformità.

Baseline repository verificata: `cfd6f7a575a2a9da1a57a734b07f22bd603607e1` (24 dicembre 2026, merge PR #341). La CI GitHub Actions sul commit main è stata avviata ma risulta ancora `IN_PROGRESS` al momento di questo aggiornamento; non viene dichiarata verde. Il contenuto del container Google Tag Manager configurato fuori dal repository, le impostazioni reali dei provider, l'identità del titolare e i contratti applicabili non sono verificati da questa checklist.

## Evidenze repository

- La PR #645 ha rimosso da `main` il componente `AnalyticsConsent.tsx` e il loader applicativo Google Analytics/GTM. Questa modifica del codice non dimostra da sola che la build live sia priva di script, cookie o richieste Google aggiunti da configurazioni esterne.
- La PR #341 ha compattato il banner e mantenuto le scelte di rifiuto, personalizzazione e accettazione. Questo intervento UX non completa il gate legale e non sostituisce le prove browser/network sul comportamento effettivo del consenso.
- `frontend/src/components/landing/Sections.tsx` contiene link Privacy Policy, Cookie Policy e Termini di Servizio con `href="#"`.
- `frontend/src/routes/__root.tsx` imposta già `<html lang="it">`; questa parte del requisito è presente nel codice, ma va mantenuta coerente con le lingue effettivamente offerte.
- Il precedente `frontend/src/lib/analytics.ts` è stato eliminato dalla PR #645. Il root frontend ora integra Vercel Speed Insights con etichette di route limitate; resta necessario verificare la build distribuita e il traffico di rete per confermare che nessun tag GTM/GA sia iniettato da configurazioni esterne.
- Le vecchie preferenze analytics della PR #295 non descrivono più il comportamento del frontend corrente dopo la rimozione in #645. Le informative e la verifica live dei provider restano gate separati.
- La configurazione live di Google Analytics/GTM, i cookie reali e i flussi di dati dei provider restano `UNVERIFIED`.

## Dati necessari dal soggetto che offrirà BaseGrid

Non pubblicare documenti con dati inventati o segnaposto.

- [ ] Identità legale del titolare/fornitore del servizio: denominazione completa e forma giuridica.
- [ ] Sede legale e recapiti ufficiali utilizzabili dagli interessati.
- [ ] Codice fiscale e/o partita IVA, se applicabili.
- [ ] Email dedicata per richieste privacy e contatto generale per assistenza.
- [ ] Rappresentante legale o referente autorizzato alla sottoscrizione dei contratti.
- [ ] Valutazione se sia necessario nominare un DPO/RPD.
- [ ] Individuazione dei ruoli privacy di BaseGrid rispetto ai dati propri dell'account e ai dati dei clienti gestiti per conto delle imprese utilizzatrici.
- [ ] Conferma di chi accetterà contratti, condizioni commerciali e accordi sul trattamento dei dati.

## Informativa privacy — requisiti da verificare

Preparare e sottoporre a revisione un'informativa basata sui flussi effettivi. Ai sensi dell'art. 13 GDPR, valutare almeno:

- [ ] Identità e contatti del titolare e, se applicabile, del rappresentante e del DPO.
- [ ] Finalità distinte e base giuridica per ogni trattamento; interessi legittimi specifici quando invocati.
- [ ] Categorie di dati trattati, origine dei dati e campi obbligatori/facoltativi.
- [ ] Destinatari e categorie di responsabili/sub-responsabili.
- [ ] Trasferimenti fuori dallo SEE, relativa base e garanzie applicabili, se presenti.
- [ ] Periodi di conservazione o criteri concreti per determinarli.
- [ ] Diritti degli interessati, modalità di esercizio, diritto di reclamo all'autorità di controllo e diritto di revocare il consenso quando applicabile.
- [ ] Processi di account, autenticazione, verifica email, reset password, Google OAuth, audit/logging, assistenza e sicurezza.
- [ ] Dati di clienti, sedi, asset, interventi, ore, materiali, foto, firme, rapportini PDF e documenti: ruoli, istruzioni, accessi, retention e cancellazione.
- [ ] Decisioni automatizzate/profilazione: dichiarare l'eventuale presenza solo dopo averla verificata.
- [ ] Procedure per richieste degli interessati, cancellazione, incidenti e data breach.
- [ ] Accordi e istruzioni art. 28 GDPR quando BaseGrid agisce come responsabile del trattamento per un cliente aziendale.

## Cookie e strumenti di tracciamento

- [ ] Inventariare cookie, local storage e altre tecnologie realmente usate, distinguendo tecnici necessari e strumenti facoltativi.
- [ ] Verificare nel container GTM pubblicato tutti i tag, trigger, variabili, provider e richieste di rete. Il codice applicativo non permette di dedurre la configurazione live del container.
- [ ] Per ogni strumento facoltativo, documentare finalità, fornitore, dati raccolti, durata e collegamento all'informativa.
- [ ] Verificare che nessun tag facoltativo venga caricato o invii dati prima del consenso, inclusi tag automatici e misurazione delle interazioni.
- [ ] Presentare scelte di accettazione e rifiuto ugualmente facili da trovare e usare; non preselezionare categorie facoltative.
- [ ] Consentire preferenze granulari quando esistono finalità diverse e consentire di riaprire/modificare/revocare la scelta in modo semplice.
- [ ] Memorizzare la scelta in modo affidabile, con comportamento fail-closed in caso di stato assente o non valido.
- [ ] Rendere accessibile da ogni pagina il collegamento alle informative e alle preferenze.
- [ ] Verificare il comportamento con browser pulito, accettazione, rifiuto, personalizzazione, revoca, reload, nuova visita e route non consentite.
- [ ] Registrare prove di test senza raccogliere o pubblicare dati personali reali.

## Termini di servizio e pubblicazione commerciale

- [ ] Definire il soggetto contrattuale, ambito del servizio, requisiti dell'account, ruoli e usi vietati.
- [ ] Definire prezzi, rinnovi, modalità di attivazione, pagamenti, sospensione e cessazione. Non promettere checkout, trial o funzioni di fatturazione non implementati e verificati.
- [ ] Descrivere disponibilità, supporto, limiti, responsabilità, proprietà intellettuale, legge applicabile e gestione delle controversie con revisione professionale.
- [ ] Pubblicare recapiti funzionanti e rimuovere i link `#` soltanto quando le pagine definitive sono disponibili.
- [ ] Verificare gli obblighi applicabili al caso concreto: privacy, consumatori/rapporti B2B, contratti, sicurezza, conservazione documentale, fiscalità e struttura del soggetto fornitore.
- [ ] Effettuare revisione legale/fiscale con un professionista competente prima del rilascio commerciale.

## Test di accettazione prima della pubblicazione

- [ ] Privacy Policy, Cookie Policy e Termini accessibili da tutte le pagine e senza segnaposto.
- [ ] Informative coerenti con il codice e con i provider realmente attivi.
- [ ] Dopo un deploy autorizzato, verificare tramite browser/network e ispezione cookie che il frontend non carichi Google Analytics/GTM da codice applicativo, bundle, provider o configurazioni esterne. Registrare separatamente gli esiti e non dedurre la verifica live dalla sola assenza dei vecchi file.
- [ ] Nessun tracciamento facoltativo prima del consenso, dimostrato con network trace in browser pulito.
- [ ] Scelta persistente e modificabile; nessun banner riproposto a ogni navigazione senza motivo.
- [ ] Verifica mobile, tastiera, focus, contrasto e screen reader del banner.
- [ ] Evidenze della configurazione dei provider, contratti/accordi necessari e revisione legale conservate in luogo accessibile agli autorizzati, senza segreti nel repository.

## Fonti ufficiali

- Garante per la protezione dei dati personali, *Linee guida cookie e altri strumenti di tracciamento* (10 giugno 2021): https://www.garanteprivacy.it/home/docweb/-/docweb-display/docweb/9677876
- Regolamento (UE) 2016/679, in particolare artt. 5, 12, 13, 25 e 28: https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng/

Questa checklist è un gate tecnico-operativo, non consulenza legale. La decisione finale dipende dal modello commerciale reale, dai trattamenti effettivi e dalla revisione del professionista incaricato.

## Google Identity Services — produzione

L'errore Google `400: origin_mismatch` è un rifiuto della configurazione OAuth lato Google, non un errore risolvibile soltanto modificando il componente React.

- In Google Cloud Console, aprire **APIs & Services → Credentials → OAuth 2.0 Client ID** usato da `VITE_GOOGLE_CLIENT_ID`.
- In **Authorized JavaScript origins**, registrare gli origin esatti usati dagli utenti: `https://basegrid.it` e `https://www.basegrid.it`. Gli origin non devono contenere path, query o slash finale.
- Usare lo stesso OAuth Client ID nel frontend (`VITE_GOOGLE_CLIENT_ID`) e nel backend Render (`GOOGLE_CLIENT_ID`); abilitare `GOOGLE_AUTH_ENABLED=true` solo quando entrambi sono coerenti.
- Salvare la configurazione Google, attendere la propagazione e testare login e signup su entrambi i domini. Non aggiungere origini preview o localhost alle credenziali production se non strettamente necessario.
- Verificare che il backend convalidi audience/issuer del token Google e che il browser riceva sessione via cookie; non considerare il solo rendering del pulsante come prova di login funzionante.

Non inserire client secrets o token nel repository. La modifica di Google Cloud Console è una configurazione esterna manuale e deve essere verificata separatamente.

