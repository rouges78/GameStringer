# Piano dei crediti di traduzione (bozza, 18/12/2026)

Obiettivo: un'entrata piccola ma regolare per GameStringer, che chi copia il
codice non possa copiare. Il programma resta gratuito. Si paga solo la
traduzione AI fatta dal nostro server, per chi non ha una chiave API sua o
non vuole usare un modello locale.

> I prezzi dei servizi esterni qui sotto sono a memoria e **vanno verificati**
> prima di qualunque scelta. Le cifre di costo per gioco vanno **misurate**
> con una corsa vera, non stimate.

## Perché protegge dagli sciacalli

Il codice si può copiare, anche quello già uscito nei 6 fork. Il servizio no:
le chiavi dei modelli, il conteggio dei crediti e i pagamenti stanno sul
server. Una copia del programma, ribattezzata o rivenduta, senza il nostro
server traduce solo con le chiavi di chi la usa. La licenza (Source Available
1.1) vieta già uso commerciale, rivendita e SaaS senza permesso.

## Come funziona per l'utente

1. In «Opzioni avanzate» → motore AI c'è una voce in più: «GameStringer
   (crediti)». Nessuna pagina nuova: è un motore accanto agli altri.
2. Accesso con l'account che l'app ha già (Supabase).
3. Prima di String it l'app dice quanti crediti servono per quel gioco
   (le stringhe si contano già) e quanti ne restano.
4. Se mancano, un pulsante apre la pagina d'acquisto del negozio esterno.

## Architettura (con quello che c'è già)

- **Supabase** (già in uso): tabella `credit_ledger` (accrediti e consumi,
  mai saldi modificati a mano) e vista del saldo per utente; RLS: ognuno
  legge solo il suo.
- **Edge Function `translate`**: riceve il lotto di testi, controlla il saldo,
  chiama il modello con la chiave che sta solo sul server, scala i crediti
  in base ai token reali, risponde. Limite di velocità per utente.
- **Webhook del negozio** → Edge Function `credit-topup`: verifica la firma
  e scrive l'accredito. Mai fidarsi dell'app per gli accrediti.
- **App**: un provider in più nella catena di traduzione esistente
  (`lib/ai/`), con il token di sessione invece di una chiave API.

## Il negozio: meglio un «Merchant of Record»

Vendere software a privati in tutta l'UE significa gestire l'IVA di ogni
paese. Un *Merchant of Record* (Lemon Squeezy, Paddle) vende al posto tuo,
incassa l'IVA, emette le ricevute e ti gira il netto. Commissione intorno
al 5% + 0,50 $ a vendita (da verificare). Stripe da solo costa meno, ma l'IVA
resta a te.

**Prima di vendere, una domanda a un commercialista o a un CAF/patronato:**
come dichiarare queste entrate, e se toccano eventuali sussidi o indennità
che ricevi. Non è un dettaglio: alcune prestazioni hanno limiti di reddito.

## Prezzi: la regola, non ancora le cifre

- Costo per gioco = token del gioco × prezzo del modello al token.
  I token si misurano su una corsa vera (es. Scarlet Hollow: 83.534 stringhe;
  Look Outside: 21.081).
- Prezzo del credito = costo × 2,5–3, per coprire commissioni, ritentativi e
  corse fallite che si rimborsano in crediti.
- Pacchetti piccoli (es. «un gioco medio») e uno più grande con sconto.
- Credito di prova gratuito alla registrazione, piccolo, una volta per account.

## Fasi

1. **Misurare** il costo vero per gioco con 2–3 giochi del banco (gratis).
2. **Server in prova**: ledger, Edge Function, crediti finti, tetto di spesa
   sulla chiave del modello (gratis su Supabase free; si paga solo il modello).
3. **Negozio** in modalità test, poi vero (da questo passo in poi si incassa).
4. **App**: il motore «GameStringer (crediti)» e il conteggio prima di
   String it.

## Cosa serve decidere a Davide

- Il congelamento vieta nuove pagine e strumenti. Qui non c'è una pagina
  nuova, ma c'è un servizio nuovo: lo decide il proprietario.
- Quale negozio (Lemon Squeezy o Paddle) dopo aver verificato commissioni e
  requisiti per un privato in Italia.
- Il modello da usare sul server (costo contro qualità), dopo la misura.

## Rischi

- **Abuso**: account creati per il credito di prova → crediti di prova
  piccoli, un account per email verificata, limiti di velocità.
- **Costi fuori controllo**: tetto di spesa mensile sulla chiave del
  modello e l'Edge Function che rifiuta quando il saldo non basta.
- **Rimborsi**: una corsa fallita rende i crediti, automaticamente.
