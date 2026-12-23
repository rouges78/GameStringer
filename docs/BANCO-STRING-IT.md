# Banco di prova di String it — esiti sui giochi veri

`src-tauri/bench/string-it-plan.tsv` misura quale metodo il piano **sceglie**.
Questo file registra se poi il metodo **riesce**, gioco per gioco, e fino a
dove lo ha visto una persona sullo schermo. È la misura di "String it regge"
che il congelamento della larghezza (CLAUDE.md) aspetta: obiettivo 20–30
giochi, ognuno con una riga aggiornata.

## Come si segna un esito

- **A schermo** si scrive solo se una persona ha visto il testo tradotto
  dentro il gioco. Va detto *dove*: menu, prologo, capitolo 1, finale.
  "Il bundle si carica" o "il log è pulito" non valgono come visto.
- **Completo** = tutto il testo del gioco passa, non solo una tabella o un batch
  di prova. Se un limite noto taglia una parte (FText CultureInvariant su
  Unreal, frasi troppo lunghe su Visionaire), va scritto in Note.
- **Ripristino** = premuto "Ripristina file originali" nella scheda del gioco,
  il gioco riparte in lingua originale e Steam "verifica file" non trova
  differenze.
- Data in formato AAAA-MM-GG, versione dell'app o commit.

## Una corsa, passo per passo

1. Cartella pulita: niente `.gs_bak`, checkpoint o BepInEx residui (Steam
   "verifica file" prima di cominciare).
2. Foto prima, con hash:
   `node scripts/bench-snapshot.js snap "<cartella gioco>" "<tmp>/prima.json" --hash`
3. Premere String it, lingua di destinazione scelta, profilo AI annotato.
4. Foto dopo, per sapere cosa è stato scritto:
   `node scripts/bench-snapshot.js diff "<cartella gioco>" "<tmp>/prima.json" --hash`
   (se non cambia nulla, il pulsante non ha scritto niente: è un esito).
5. Avviare il gioco e guardare lo schermo; annotare *dove*.
6. "Ripristina file originali", poi:
   `node scripts/bench-snapshot.js diff "<cartella gioco>" "<tmp>/prima.json" --hash --expect-clean`
   Esce con 0 solo se la cartella è identica a quella di prima: è la colonna
   **Ripristino**.
7. La riga del banco, dal referto della corsa
   (`%LOCALAPPDATA%\GameStringer\runs\<gioco>\<inizio>.json`):
   `node scripts/bench-snapshot.js row "<gioco>" --report <referto.json> --engine "<motore>" --method <metodo> --dir "<cartella gioco>" --before "<tmp>/prima.json" --screen "menu, prologo"`
   «Completo» viene dai conteggi del referto (≥95% → sì), «Ripristino» dal
   confronto con la foto. «A schermo» resta «—» finché una persona non ha
   guardato e non lo passa con `--screen`.

`npm run bench:status` conta le righe che reggono (le tre colonne a «sì») e i
motori distinti fra quelle, contro 20 su 25 e 8 motori.

## Soglia "regge" (accettata dal proprietario il 2026-12-10)

Un gioco "regge" quando tutte e tre le condizioni valgono nella stessa corsa:

- **Completo**: almeno il 95% dei testi estraibili dal metodo è scritto
  tradotto (non uguale all'originale), e il resto è nelle Note con la causa;
- **A schermo**: visto in menu e in almeno un punto di gioco vero;
- **Ripristino**: il controllo sopra esce con 0.

Il pulsante "regge" sul banco quando 20 giochi su 25 passano, con almeno 8
motori diversi fra quelli che passano.

## Esiti

Le righe con data sono quelle documentate in `docs/METODI-DI-TRADUZIONE.md`
(sezione "Scelta del metodo"). Le altre aspettano la prima corsa.

| Gioco | Motore | Metodo | Data | Testi tradotti / scritti | A schermo | Completo | Ripristino | Note |
|---|---|---|---|---|---|---|---|---|
| Lost Host Demo | Unity | `unity-loc-tables` | 2026-11-12 | 291 / 319 | no (non guardato) | sì, demo | ripristinato a mano | lingua sostituita: nl al posto di una delle 14 |
| Mouthwashing | Unity | `unity-xunity` | 2026-11-13 | 49 | sì, menu | no | — | tradotto da Google dentro XUnity, non dalla catena AI (vedi PR #252) |
| AILA | Unreal Engine | `unreal-locres` | 2026-11-13 | — | sì, menu principale | no | — | i `.locres` coprono solo una parte: FText CultureInvariant non raggiungibile |
| DREAD FLATS | Unreal Engine | `unreal-locres` | 2026-12-10 | 33.702 / 35.824, ma tutte del motore | no | **no: 0 testi del gioco** | **sì** (dopo la correzione: identica alla foto con hash) | il pak ha solo `Engine.locres` e plugin online: tradotto l'editor, non il gioco. Corretto: ora `.locres` solo di motore = niente, e il piano passa al runtime. 77 righe rotte (eco del prompt, segnaposto inventati), ora scartate. Ripristino: al primo colpo restava `GameStringer/translation_session.json`; ora «Ripristina» la sposta in `%LOCALAPPDATA%\GameStringer\sessions\`, e il secondo controllo è uscito pulito. Seconda corsa (11:44, gioco chiuso): «nessun .locres», cartella intatta, il pannello ora dice «avvialo e la traduzione partirà a schermo» e propone l'OCR (prima questi messaggi sparivano nei toast). Prossimo: avviare il gioco e misurare runtime/OCR a schermo. 17/12: le righe OCR del menu («Play», «Continue», «DREAD FLATS: Continued») sono tutte in `蓝图/多语言.uasset`, la tabella multilingua del gioco (senza italiano): strada statica possibile, non ancora scritta (METODI, «Dallo schermo ai file») |
| DREAD FLATS | Unreal Engine 5.3 | tabella lingue (`scripts/ue-language-table.js`, a mano, fuori da String it) | 2026-12-17 | 29 / 31 della tabella dell'interfaccia (FPS e Volume restano uguali) + 21 / 21 note (`DT_noteDetails`, note non viste a schermo) | sì, menu principale (Gioca, Continua, Opzioni, DREAD FLATS: il seguito, Esci), visto due volte | **no**: interfaccia, note e pannelli dei comandi (texture `interface_41E`/`42E` ridisegnate) scritti, avvertenza iniziale e due schermate finali (texture DXT1) ridisegnate; restano in cinese le pagine dipinte nel mondo, che il gioco non ha in nessun'altra lingua (il taccuino le dà tradotte) | sì (tolti i 3 file `project_A_GameStringer_it_P.*` da `Paks/`: identica alla foto con hash, exit 0; patch poi rimessa) | campo inglese della tabella `多语言` riscritto in italiano; `retoc to-legacy` → scrittura → `to-zen --version UE5_3`; l'originale riconvertito è identico byte per byte al chunk del gioco. Opzioni viste a schermo da Davide, accenti compresi (Qualità, Sensibilità) |
| DREAD FLATS | Unreal Engine 5.3 | `unreal-language-table` | 2026-12-23 | 45 / 52 (`cloud:ollama`) | no (non guardato) | no: 86% | **sì** (37 file identici, hash) | prima corsa vera col ciclo unico dei metodi (AR-01). 7 righe rimaste in originale; il 19/12 lo stesso metodo ne aveva scritte 51: causa trovata con la corsa dopo: richieste a Ollama interrotte a 60 secondi |
| DREAD FLATS | Unreal Engine 5.3 | `unreal-language-table` | 2026-12-23, seconda corsa | 50 / 52 (`cloud:ollama`, `qwen3.5:35b-a3b`) | no (non guardato) | sì: 96% | **sì** (37 file identici, hash) | 4 min 40 s. Il modello pesa 24 GB su 16 di scheda video: 3 richieste interrotte a 60 secondi (9 nella corsa prima); la catena rende l’originale e il referto le conta «non tradotte» |
| DREAD FLATS | Unreal Engine 5.3 | `unreal-language-table` | 2026-12-23, terza corsa | 51 / 52 (`cloud:ollama`, `qwen3.5:35b-a3b`) | no (non guardato) | sì: 98% | **sì** (37 file identici, hash) | 2 min 51 s, col ritentativo delle righe scadute nel codice: nessuna richiesta è scaduta, quindi non è servito. 1 riga resa uguale dal modello |
| DREAD FLATS | Unreal Engine 5.3 | `unreal-language-table` | 2026-12-24 | 50 / 52 (`cloud:ollama`, `qwen3.5:35b-a3b`) | no (non guardato) | sì: 96% | **sì** (37 file identici, hash) | circa 1 min, con le voci di menu comuni (`lib/translation/menu-terms.ts`): «Schermo», «Vibrazione telecamera», «FPS» nei file scritti. Le 2 righe contate «non tradotte» sono quasi certamente FPS e Volume, uguali in italiano: il referto non le nomina |
| art of rally | Unity | `unity-xunity` | — | — | — | — | — | non più installato (2026-12-10) |
| Fobia | Unreal Engine | `unreal-locres` | — | — | — | — | — | il gioco ha già l'italiano: String it lo segnala prima di partire |
| Townfall | Unreal Engine | `unreal-locres` | — | — | — | — | — | |
| Scarlet Hollow | Ren'Py | `renpy-tl` | 2026-12-16 | 81.902 / 83.534 | sì, menu principale (dialoghi non visti: il gioco accetta solo clic veri) | sì (98%) | sì (identica alla foto con hash) | esclusi dal confronto: 122 cache che Ren'Py e Python riscrivono all'avvio (`game/cache/*.rpyb`, `renpy/**/__pycache__`), `log.txt` del gioco e il nostro checkpoint `gs_renpy_progress_it.json`. Ollama locale `gemma4:e4b`; due corse (94,9% → 98,0%), vedi METODI. Da riguardare: testo che esce dai box (13/11) |
| Danganronpa Trigger Happy Havoc | Spike Chunsoft | `danganronpa-wad` | 2026-11-13 | 192 / 47.999 | sì, prologo | no | — | font senza è/ì/ò/ù (sostituzione); testo fuori dal box |
| Foolish Mortals | Visionaire Studio | `visionaire-vis` | — | — | — | — | — | noto: le frasi più lunghe dell'originale vengono scartate |
| Memoria | Visionaire Studio | `visionaire-vis` | 2026-12-23 | 13.789 / 13.849 (13.064 cambiate, 725 lasciate uguali) | sì (provato in gioco da Davide) | sì (99%) | sì (identica alla foto con hash, provato prima della corsa) | HY-MT con Ollama, circa 39 minuti; codici tutti intatti; qualche nome comune resta in inglese |
| Look Outside | Hendrix Localization | `hendrix-csv` | 2026-12-16 | 20.280 / 21.081 | sì, menu del titolo e scelta della modalità | sì (96%) | sì (identica alla foto con hash) | esclusi dal confronto: game_messages.csv.gsprogress_it.json (checkpoint, già presente prima), debug.log (lo scrive il gioco). Cloud, ripresa dal checkpoint di corse precedenti: tre pressioni di String it, l'ultima ha chiuso. Resta in inglese ciò che il gioco legge fuori dal CSV: «Quit Game», descrizioni delle modalità (`data/Items.json`) |
| The Incident at Galley House | Godot | `runtime-hook` | — | — | — | — | — | String it oggi manda alla pagina Godot |
| Resident Evil Requiem | RE Engine | `generic-workflow` | — | — | — | — | — | |
| Gabriel Knight 2 | sconosciuto | `generic-workflow` | — | — | — | — | — | |
| The Dig | sconosciuto | `generic-workflow` | — | — | — | — | — | |
| DELTARUNE (demo) | GameMaker | `generic-workflow` (GameMaker) | 2026-12-16 | 5.832 / 6.121 | sì, introduzione del capitolo 1 | sì (95%) | sì (identica alla foto con hash) | solo capitolo 1 (`lang_en_ch1.json`): il capitolo 2 ha l'inglese dentro `data.win`, anche la scelta del capitolo resta in inglese. Ollama locale (hy-mt1.5, poi translategemma per i tentativi). Accenti scritti come apostrofo (FN-03), 0 righe con codici diversi dall'originale. Quarta corsa del giorno: 70,5% → 87,6% → 95,3% con le correzioni in METODI |

Mancano giochi per: RPG Maker MV/MZ puro, Tyrano, Wolf RPG, Unity IL2CPP.
Servono anche giochi che *non* hanno la lingua di destinazione e sono
popolari, perché il banco somigli a una libreria vera.

## Quando aggiornare

Dopo ogni corsa di String it su un gioco del banco, anche se fallisce: un
fallimento scritto qui vale più di un successo non verificato.
