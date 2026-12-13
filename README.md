# Uniamoci — versione per Render

Gruppi d'acquisto: più consumatori si uniscono per un prodotto, più il prezzo scende.
La piattaforma mette in comunicazione **fornitori e acquirenti**.
Pistacchio è solo il **proprietario della piattaforma**: non vende prodotti e
guadagna solo una percentuale su acquisto e vendita.

## Come funziona

- Il **consumatore** crea un gruppo per qualsiasi prodotto (nome, categoria, città,
  budget, scadenza). Altri si uniscono e il contatore sale.
- Il **fornitore** vede i gruppi e fa offerte a scaglioni: prezzi per 50, 100 e
  200 persone di base, modificabili.
- Quando si raggiunge uno scaglione o scade il gruppo, l'acquisto si conclude
  **automaticamente** con la migliore offerta: ordini creati e notifiche inviate.
- Ogni gruppo ha una **community** con messaggi. Acquirente e fornitore hanno anche
  una **chat diretta**; i contatti si vedono solo tra le parti, dopo la conclusione.
- **Percentuali di default: 2% sull'acquisto** (la paga l'acquirente)
  e **3% sulla vendita** (la paga il fornitore).
  Esempio: prezzo base 90 € → acquirente paga 91,80 €, fornitore riceve 87,30 €,
  proprietario 4,50 € a ordine. Le percentuali si cambiano dal cruscotto Proprietario.
- Accesso con **nome + codice personale** scelto da ciascuno, senza password complicate.
  Il cruscotto Proprietario è protetto da nome + codice personale del proprietario
  (il primo accesso come proprietario registra quel nome e quel codice: ricordali bene).
- ⚠️ **Pagamento vero con carta NON collegato.** Acquirente e fornitore concordano
  il pagamento in chat e segnano lo stato dell'ordine (in attesa di pagamento,
  pagato, spedito, consegnato). Per incassare con carta servirà collegare un
  sistema come Stripe.

## Dati

I dati sono salvati sul server in `data/data.json` (file JSON, niente database
esterno a pagamento). Il proprietario può scaricare il backup da
`/api/owner/backup?ownerId=...` o dal cruscotto.

Attenzione: sul piano gratuito di Render il disco non è garantito persistente
tra un riavvio e l'altro. Fai un backup regolare dal cruscotto. Se i dati
devono essere garantiti, serve un disco persistente o un database esterno.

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
- `package.json` — avvio con `npm start`.
- `render.yaml` — configurazione per Render.
- `data/data.json` — creato al primo avvio; qui ci sono gruppi, ordini e utenti.
