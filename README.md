# Uniamoci 2.0 — versione per Render

Gruppi d'acquisto: più consumatori si uniscono per un prodotto, più il prezzo scende.
La piattaforma mette in comunicazione **fornitori e acquirenti**.
Pistacchio è solo il **proprietario della piattaforma**: non vende prodotti e
guadagna solo una commissione sulle vendite concluse.

## Novità della 2.0

- **Catalogo tipo Amazon**: prodotti visibili con ricerca, categorie e filtri
  "Prodotti dei fornitori" / "Richieste dei consumatori". Dalla scheda prodotto
  ci si unisce direttamente al gruppo d'acquisto. I consumatori possono
  proporre/cercare un prodotto e i fornitori competono con le loro offerte.
- **Scaglioni 1/10/50/100/500 con simulatore**: esempio 1 persona 100 €,
  10 persone 85 €, 50 persone 70 €, 100 persone 55 €, 500 persone 40 €.
  Restano possibili anche scaglioni personalizzati. Lo scaglione "1 persona"
  è il prezzo di partenza e non chiude il gruppo: il gruppo si chiude al
  primo scaglione di sconto raggiunto (es. 10 persone), alla scadenza, o
  quando chi l'ha creato lo chiude a mano.
- **Commissione totale 5% sulle vendite concluse**, divisa di base
  2% a carico dell'acquirente + 3% a carico del fornitore. Il proprietario
  può cambiare solo la divisione dal cruscotto (la somma deve restare 5%).
  Esempio: prezzo base 90 € → acquirente paga 91,80 €, fornitore riceve
  87,30 €, proprietario 4,50 € a ordine. Con prezzo base 100 € a 1 persona:
  acquirente 102 €, fornitore 97 €, proprietario 5 €.
- **Consegne effettuate dai fornitori**: nell'offerta il fornitore indica
  consegna a casa, ritiro in negozio o entrambi, con costo, tempi e punto
  di ritiro. L'acquirente sceglie dall'ordine e l'app calcola il totale.
  Stati: spedito / pronto per il ritiro / consegnato / ritirato, con
  conferma di consegna da entrambe le parti.
- **Reclami**: l'acquirente apre un reclamo dall'ordine (motivo e
  descrizione), il fornitore risponde, l'acquirente conferma la soluzione
  e il reclamo diventa "risolto". Il proprietario supervisiona tutti i
  reclami dal cruscotto.

## Come funziona

- Il **consumatore** crea un gruppo per qualsiasi prodotto (nome, categoria, città,
  budget, scadenza) o propone un prodotto dal catalogo. Altri si uniscono e il contatore sale.
- Il **fornitore** inserisce prodotti nel catalogo con prezzo base e scaglioni,
  oppure vede le richieste e fa offerte a scaglioni, indicando la consegna.
- Quando si raggiunge uno scaglione o scade il gruppo, l'acquisto si conclude
  **automaticamente** con la migliore offerta: ordini creati e notifiche inviate.
- Ogni gruppo ha una **community** con messaggi. Acquirente e fornitore hanno anche
  una **chat diretta**; i contatti si vedono solo tra le parti, dopo la conclusione.
- Accesso con **nome + codice personale** scelto da ciascuno, senza password complicate.
  Il cruscotto Proprietario è protetto da nome + codice personale del proprietario
  (il primo accesso come proprietario registra quel nome e quel codice: ricordali bene).
- ⚠️ **Pagamento vero con carta NON collegato.** Acquirente e fornitore concordano
  il pagamento in chat e segnano lo stato dell'ordine (in attesa di pagamento,
  pagato, spedito / pronto per il ritiro, consegnato / ritirato). Per incassare
  con carta servirà collegare un sistema come Stripe.

## Dati

I dati sono salvati sul server in `data/data.json` (file JSON, niente database
esterno a pagamento). Il proprietario può scaricare il backup da
`/api/owner/backup?ownerId=...` o dal cruscotto.

Attenzione: sul piano gratuito di Render il disco non è garantito persistente
tra un riavvio e l'altro. Fai un backup regolare dal cruscotto. Se i dati
devono essere garantiti, serve un disco persistente o un database esterno.

## Reset (solo proprietario)

In fondo al cruscotto Proprietario c'è il pulsante **Resetta**, visibile e
utilizzabile solo dal proprietario sbloccato (nome + codice personale).
Toccandolo si sceglie cosa azzerare, poi bisogna spuntare la conferma che
la cancellazione è definitiva e premere "Conferma reset" (c'è "Annulla"
per tornare indietro). Un non-proprietario non può resettare nulla
(il server rifiuta con 403 e non cancella niente).

- **Resetta i dati**: cancella gruppi, prodotti del catalogo, offerte,
  ordini, reclami, messaggi, chat, notifiche e account di
  consumatori/fornitori. Tiene il proprietario registrato e le percentuali
  impostate.
- **Resetta tutto**: cancella anche il proprietario e le impostazioni.
  Le percentuali tornano a 2% acquisto + 3% vendita e dopo l'app chiede
  di registrarsi di nuovo come proprietario.

Endpoint: `POST /api/owner/reset` con `{ ownerId, mode: "dati" | "tutto",
confirm: true }`. Prima di resettare, scarica il backup dal cruscotto.

## Avvio in locale

```bash
cd uniamoci-render
npm install   # non installa nulla: non ci sono dipendenze
npm start
```

Poi apri http://localhost:3000

## Pubblicare su Render (passi per Pistacchio)

1. Crea un repository su GitHub (es. `UNIAMOCI`) e carica questa cartella.
2. Su [render.com](https://render.com): **New → Web Service** oppure
   **New → Blueprint** (usa il file `render.yaml` già pronto).
3. Collega il repository, piano **Free**, Start Command `npm start`.
4. Render dà un link pubblico tipo `https://uniamoci.onrender.com`.
   Il primo caricamento può essere lento: il piano gratuito si "addormenta"
   se nessuno lo usa per un po'.
5. Non serve nessuna chiave API e nessun segreto: non ce ne sono in questo progetto.

## Struttura

- `server.js` — server Node.js (solo moduli standard), API e salvataggio dati.
- `public/index.html` — pagina dell'app.
- `public/app.js` — logica dell'app nel browser.
- `public/style.css` — stile semplice, pensato per il telefono.
- `package.json` — avvio con `npm start`, versione 2.0.0.
- `render.yaml` — configurazione per Render.
- `data/data.json` — creato al primo avvio; qui ci sono gruppi, ordini, reclami e utenti.
