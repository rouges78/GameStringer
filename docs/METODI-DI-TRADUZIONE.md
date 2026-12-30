# Registro dei metodi di traduzione

**Quaderno di bordo di come si tira fuori il testo dai giochi.** Ogni volta che
si scopre come (o perché non si riesce a) estrarre, tradurre o reiniettare testo
in un engine, la scoperta finisce qui.

## Perché esiste

Le scoperte costano misure: aprire container da centinaia di MB, confrontare
tool, contare stringhe, sbagliare strada e capire perché. Se il risultato resta
in una chat o in un commento sepolto a riga 2817 di un file Rust, la volta dopo
si ricomincia da zero — e GameStringer, che deve arrivarci da solo, non ci arriva.

Regola: **una scoperta non registrata è una scoperta persa.**

## Formato di una voce

Ogni voce ha, nell'ordine:

1. **Il fatto** in una riga, in forma affermativa.
2. **Come è stato misurato** — comandi riproducibili e numeri veri, non stime.
3. **Quando** e su quale gioco.
4. **Dove vive nel codice** — file e funzione, così la scoperta è collegata.
5. **La trappola**, se ce n'è stata una: il ragionamento sbagliato da non rifare.

Se una voce diventa lunga, va in un documento suo e qui resta il riassunto con il
link (come per Unreal IoStore).

---

## Unreal Engine

### La profondità della cartella `Paks` va cercata, mai assunta

**Il fatto.** I finder di container e pak assumevano esattamente un livello di
sottocartella (`<gioco>/<sub>/Content/Paks`). Un gioco che ne annida due sparisce:
niente `.utoc`, niente `.pak`, e l'app dichiara «non espone testi estraibili» su
un gioco pieno di testo.

**Misura.** The Skin Stapler, 19/08/2026: percorso reale
`<install>/TheSkinStapler/TheSkinStapler/Content/Paks/`. Dopo la correzione
l'estrazione restituisce **1679 voci** dal `Game.locres` del gioco (1007 stringhe
uniche nella tabella: più chiavi possono puntare allo stesso testo).

**Nel codice.** `unreal_localization.rs::find_all_paks_dirs()` è l'unico modo di
cercare le cartelle `Paks` — ricorsivo fino a 5 livelli, con verifica che la
cartella contenga davvero `.pak`/`.utoc`. `find_paks_dir`, `find_utoc_files` e
`find_pak_files` ci si appoggiano tutti.

**Seconda trappola, stessa cartella (21/08/2026).** Non è solo una questione di
profondità: ogni gioco UE ha **almeno due** cartelle `Paks`, e quella che si
incontra per prima è quasi sempre il richiamo sbagliato —
`Engine/Programs/CrashReportClient/Content/Paks`, decine di MB di crash
reporter. Misurando quella si conclude che il gioco non ha localizzazione:
REANIMAL dava 45 MB e «nessun locres» contro i 15,6 GB della cartella vera, e
TerraTech Legion 46 MB contro 5,5 GB. Chi scrive uno script di analisi deve
scartare i percorsi sotto `Engine/Programs`, non fermarsi al primo `Paks`
trovato — che è esattamente quello che fa `find_all_paks_dirs()`, e il motivo
per cui va usata quella invece di una `find` improvvisata. Il controllo che
smaschera l'errore: The Skin Stapler DEVE risultare positivo (1679 voci), e
finché un metodo dice il contrario è il metodo a essere rotto.

**Trappola.** Il sintomo era una contraddizione a schermo: il pulsante prometteva
«.locres trovati», il pannello sotto negava. Erano **tre finder con due
profondità diverse in due file diversi** — `find_paks_dir` cercava già in modo
ricorsivo e trovava la cartella, gli altri due no. Quando due parti della UI si
contraddicono, sospetta due implementazioni della stessa domanda prima di
sospettare i dati.

**Ipotesi scartate** (verificate, non intuite): non mancava il codice che legge i
pak — `extract_iostore_localization` aveva già un fallback funzionante sui pak
classici, semplicemente irraggiungibile per via del return anticipato; e non era
Oodle, già presente nella cache tool.

Dettaglio completo: [UNREAL-DOVE-STANNO-I-LOCRES.md](UNREAL-DOVE-STANNO-I-LOCRES.md).

### I `.locres` possono stare nel container O nel `.pak` affiancato

**Il fatto.** Non c'è una regola sola. Vanno provati entrambi, e il codice lo fa.

**Misura.** Gioco di collaudo del 02/08/2026: `Game.locres` **dentro** il
container IoStore, 752 voci. The Skin Stapler, 19/08/2026: nessun `.locres` nel
container, quattro nel `.pak` affiancato, di cui uno del gioco con 1679 voci.
I `.locres` non sono asset, quindi non sono obbligati a passare dalla conversione
in Zen — ma niente vieta che ci finiscano.

**Nel codice.** `extract_iostore_localization()` prova prima il container, poi i
`.pak` classici (filtrando Engine e plugin, preferendo la cartella `/en/`), poi
come ultima risorsa i `.uasset` di localizzazione.

**Trappola.** Non scrivere «i locres stanno sempre in X». Ogni volta che sembra
esserci una regola secca sul packaging Unreal, probabilmente si è visto un gioco
solo.

### Pak con indice cifrato: la chiave la mette l'utente, non la ricaviamo noi

**Il fatto.** Alcuni giochi UE cifrano l'indice del `.pak` (AES-256, modalità
**ECB**, blocchi indipendenti da 16 byte) per scoraggiare il datamining. Con la
chiave l'indice si apre normalmente; la dimensione cifrata è quella dell'indice
arrotondata a multipli di 16.

**Scelta deliberata, non limite tecnico.** La chiave si potrebbe ricostruire
scandendo l'eseguibile del gioco — è ciò che fa il concorrente RuneTranslate —
ma sarebbe aggirare una misura tecnica di protezione, e `ANTI_PIRACY.md`
dichiara pubblicamente che non lo facciamo. La chiave la fornisce l'utente,
come in `repak --aes-key` e `retoc --aes-key`. Chi non ce l'ha resta fuori: è il
prezzo accettato della coerenza con quel documento.

**Nel codice.** `unreal_iostore.rs`: `parse_aes_key()` (accetta base64 a 44
caratteri o esadecimale a 64), `key_opens_pak_index()`, `decrypt_pak_index()`.
La chiave vive nello store cifrato insieme alle API key, sotto `PAK_AES::<gioco>`.
Comandi `set_pak_aes_key` / `has_pak_aes_key` / `clear_pak_aes_key`.

**Validare prima di parsare.** L'indice comincia con la FString del mount point,
un percorso tipo `../../../Gioco/Content/`. Bastano i primi 32 byte decifrati:
se la lunghezza è plausibile e i byte sono testo stampabile, la chiave è quella.
Senza questo controllo una chiave sbagliata produce byte casuali e l'errore
compare 200 righe più in là, dove nessuno lo collega alla chiave.

**Trappola.** «Indice cifrato» non va trattato come «gioco senza testo». Sono
due esiti diversi per l'utente: da una porta chiusa a chiave si può entrare
procurandosi la chiave, da una stanza vuota no. Nel codice il marcatore
`PAK_NEEDS_AES` risale fino alla UI proprio per tenerli separati.

**Seconda trappola (15/11/2026): il marcatore partiva solo sui giochi con `.utoc`.**
`extract_iostore_localization` usciva con «Nessun file .utoc trovato» prima di
arrivare al fallback sui `.pak` classici. Un gioco UE4 ha il solo `.pak`: se
l'indice è cifrato il marcatore non partiva mai e l'utente leggeva «non espone
testi estraibili». Misura: Fobia - St. Dinfna Hotel, un `.pak` da 3,3 GB con
indice cifrato, nessun `.utoc`. Ora si esce subito solo se mancano sia i `.utoc`
sia i `.pak`. Controllo riproducibile (sola lettura, deve finire con
`PAK_ENCRYPTED_NEEDS_AES_KEY`):

```bash
cd /c/GIT/GameStringer/src-tauri
GS_UE_GAME_PATH="E:/SteamLibrary/steamapps/common/FobiaStDinfnaHotel" cargo test --lib -- --ignored estrazione_su_gioco_reale --nocapture
```

### UE5 IoStore: un `_P.pak` da solo non si monta, serve la tripletta

**Il fatto.** Nei giochi UE5 IoStore (5.6+) un `_P.pak` da solo viene ignorato dal
motore in silenzio: il pak esiste, la UI dice «patch installata», il gioco resta
in lingua originale. Serve la tripletta `_P.pak` + `_P.utoc` + `_P.ucas`. La
coppia può essere **fittizia** (202+64 byte, zero asset): i `.locres` non sono
asset, quindi `retoc to-zen` produce una coppia vuota ma valida che, rinominata
col nome base del pak, lo fa montare.

**Misura.** 02/08/2026 su gioco reale: senza coppia patch invisibile, con la
coppia l'italiano è a schermo.

**Nel codice.** `retoc_wrapper.rs` (intestazione del modulo), costante
`RETOC_CONTAINER_VERSION = "UE5_7"`.

**Trappola.** L'asset GitHub di trumank si chiama `retoc_cli-…`, non `retoc-…`:
col nome sbagliato il download dà 404. E il «Rimuovi» cancella la tripletta
mentre l'apply ricreava solo il pak — patch orfana di nuovo, senza errori. La
coppia la deve scrivere l'apply, non l'utente a mano.

### Il reader di pak deve leggere la versione, non assumerla

**Il fatto.** L'indice di un `.pak` va parsato leggendo la versione dal footer.
Un parser con versione cablata fallisce **in silenzio** sui pak di altre versioni.

**Misura.** 02/08/2026: contatore con versione 4 cablata su un pak repak-V11 →
«0 stringhe tradotte» su una patch perfettamente funzionante.

**Nel codice.** `unreal_iostore.rs::pak_read_footer()`, usato da
`count_pak_translated_entries()`. Copre legacy v3–v9 e path-hash v10+.

### Senza Oodle il container è quasi tutto illeggibile

**Il fatto.** I blocchi dei container UE5 sono compressi Oodle. Senza la DLL si
leggono solo i blocchi non compressi, ed è troppo poco per servire a qualcosa.

**Misura.** 29/07/2026: 2,6–6,4% di blocchi in chiaro, e i file alla portata sono
enum e material function — **0,13 stringhe per file**.

**Nel codice.** `unreal_iostore.rs::OodleLib::load()` e
`find_oodle_dll_with_game()`.

**Trappola.** UE 5.8 (2025) ha rinominato la DLL da `oo2core_9_win64.dll` a
`oo2core.dll` nuda, in `runtimes/win-x64/native/`. Da non confondere con
`oo2tex_*` / `oo2texrt_*` (Oodle Texture): quelle non decomprimono i `.locres`.

**Nota aperta (19/08/2026).** `find_oodle_dll_with_game(Option<&Path>)` ha un ramo
che cerca la DLL nella cartella del gioco (`Binaries/Win64`, e la variante
annidata `<Gioco>/<Progetto>/Binaries/Win64`), ma l'unico chiamante è
`find_oodle_dll()` che passa `None`: quel ramo oggi è irraggiungibile. Molti
giochi UE spediscono la DLL accanto all'eseguibile, quindi passarle il path del
gioco allargherebbe la copertura a costo zero. Su The Skin Stapler non cambia
nulla — quel gioco non la spedisce — ma non è il caso generale.

### Un gioco senza `.locres` suoi: non si traduce `Engine.locres` (10/12/2026)

**Il fatto.** Se il pak ha solo i `.locres` del motore e dei plugin, il gioco
non ha testo localizzato: quei file vanno lasciati stare. Prima l'estrazione
ci ripiegava sopra («se non restano `.locres` del gioco, prendi tutti»).

**Misura.** DREAD FLATS, String it con hymt/translategemma, un'ora: 24
`.locres` nel `project_A-Windows.pak`, tutti `Engine/Content/Localization/Engine/*`
e `Engine/Plugins/Online/*`. Tradotte 35.824 voci, i namespace più grandi
`CustomizableObjectEditor` (496), `AssetTypeActions` (468), `UnrealEd` (399),
`ContentBrowser`, `NiagaraCompiler`: testo dell'editor che un giocatore non
vede. Del gioco, zero. La foto prima/dopo (`scripts/bench-snapshot.js`) dice
5 file aggiunti e nessun originale toccato: la patch era «giusta» e inutile.

```bash
# da C:\GIT\GameStringer: quali .locres ha il pak, nel log di tauri:dev
grep -a "📄 .*\.locres" <log>
```

**Nel codice.** `unreal_iostore.rs::game_locres_only` (container IoStore e
pak classici): scarta i `.locres` di motore/plugin senza ripiego. Con zero
`.locres` del gioco l'estrazione restituisce vuoto e il pulsante passa al
messaggio «nessun .locres» e al ripiego runtime del piano.

**Trappole.**

1. **«`/plugins/`» scarta anche i plugin del progetto** (`<Progetto>/Plugins/X/...`),
   che potrebbero avere testo del gioco. Prima il ripiego li salvava per
   caso; ora no. Non visto su un gioco vero.
2. **Il modello restituisce il prompt.** Sulla stessa corsa, 77 righe non
   potevano entrare nel gioco: «Output» → «Regole: – Questo testo proviene da
   un videogioco…», «Export as JSON» → un blocco ```json, «Lorem» → un
   paragrafo, «Bake To Control Rig» → una spiegazione, `{Direction}` →
   `{Direzione}`. Ora `rejectBrokenTranslations` (`lib/ai/placeholder-guard.ts`),
   in coda a `translateWithFallback`, rimette l'originale. Vale per tutti i
   motori, non solo Unreal.
3. **«Ripristina» lasciava la sessione nel gioco.** Tolti i quattro file
   della patch, il confronto con la foto (`bench-snapshot.js --expect-clean`)
   trovava ancora `GameStringer/translation_session.json` (9 MB). Ora il
   ripristino la sposta in `%LOCALAPPDATA%/GameStringer/sessions/<cartella>/`
   (`string_it_restore.rs::scan_session`): il gioco torna identico e la
   traduzione non si perde.

---

## RPG Maker

### RPG Maker 2000/2003 non veniva riconosciuto affatto

**Il fatto.** GameStringer aveva un ramo dedicato che si presentava come
«RPG Maker classico (RPG_RT 2000/2003)» — con tanto di messaggio all'utente e,
da agosto 2026, l'aggancio al fallback a runtime. Quel ramo era
**irraggiungibile proprio per i giochi RPG_RT**: nessuno dei tre strati di
rilevamento sapeva riconoscerli.

**Come è emerso.** Installando Yume Nikki (RPG Maker 2003, gratuito su Steam,
app 650700) per provare il flusso completo. Interrogando i comandi direttamente
con `cargo run --example probe_rpgmaker -- "<percorso>"`:

```text
detect_rpgmaker_game -> ERRORE: Non sembra essere un gioco RPG Maker
```

…su una cartella che contiene `RPG_RT.exe`, `RPG_RT.ldb`, `RPG_RT.lmt`,
`RPG_RT.ini` e 60+ `Map####.lmu`.

**Perché.** Tre strati, tutti ciechi allo stesso modo:

1. `engine_detector::is_rpg_maker()` cercava `www/data/System.json` (MV/MZ),
   `Game.rpgproject` e `rgss*.dll` (XP/VX/VXAce). Nessun controllo su `RPG_RT.*`.
2. `RpgMakerVersion` non aveva una variante per 2000/2003: si ricadeva in
   `Unknown`, e `detect_rpgmaker_game` restituiva errore.
3. Nel frontend quell'errore finiva in
   `} catch { /* detect fallito → prosegui col workflow file-based normale */ }`,
   quindi il ramo «classico» veniva saltato **in silenzio**.

**La cura.** Variante `RpgMakerVersion::RT`, rilevamento sui file **dati** e
ricerca in profondità. Per RT `find_data_files` ritorna `Ok(vec![])`: zero file
dati **non è un errore**, è il fatto che manda questi giochi al runtime — se
tornasse `Err`, il rilevamento fallirebbe e il ramo resterebbe irraggiungibile
come prima.

**Due accortezze, entrambe già costate altrove.**

- **Mai cercare l'eseguibile.** Moltissimi giochi RPG_RT rinominano `RPG_RT.exe`
  col titolo. `RPG_RT.ldb` e `RPG_RT.lmt` non si toccano mai: sono quelli il
  marcatore. Una scansione della libreria che cerca `RPG_RT.exe` conclude «non
  ne hai» anche quando ne hai.
- **La profondità va cercata.** Steam installa Yume Nikki in
  `common/Yume Nikki/**yumenikki**/`: cercare solo nella radice non lo trova. È
  identica alla trappola dei `Paks` di Unreal, in un altro punto del codice.
  `find_rpg_rt_dir` cerca fino a 3 livelli e `detect_rpgmaker_game` **riporta la
  cartella trovata**, non la radice, così chi legge il risultato non deve
  rifare la ricerca.

**Dopo.** Dalla radice d'installazione, cioè il percorso che passa l'app:

```text
version: RT
path:    …\Yume Nikki\yumenikki      (risolto, non la radice)
title:   Yume Nikki
data_files: []          estrazione: 0 stringhe
```

Che sono esattamente le condizioni del ramo classico (`isMvMz` falso, stringhe
`<= 0`), quindi ora scatta — e con esso il fallback a runtime della PR #87.

**Anche l'eseguibile va cercato in profondità.** `find_executables_in_folder`
leggeva solo la radice: su `common/Yume Nikki` non trovava nulla, perché
`RPG_RT.exe` sta in `yumenikki/`. L'esito era peggiore di «non trovato»: chi
chiama ripiega sul nome del gioco (`YumeNikki.exe`), che non esiste, e poi cerca
un processo che non esisterà mai — il fallback direbbe «avvia il gioco» a gioco
già avviato. Ora, **se e solo se** la radice è vuota, guarda un livello sotto.
Con questa, la stessa lezione è comparsa in quattro punti indipendenti del
codice: i `Paks` di Unreal, il rilevatore RPG Maker, l'engine detector e la
ricerca dell'eseguibile.

**Prova del flusso completo (21/08/2026).** Con Yume Nikki in esecuzione, premuto
«STRING IT!» nella scheda del gioco. L'app mostrava già la strategia corretta —
«RPG Maker · RT — 0 file, 0 stringhe» — e il flusso è arrivato in fondo:

```text
[gs-hook] connesso a GameStringer via IPC
[gs-hook] dizionario pre-caricato: 0 voci da …\GameStringer\gs-hook-cache.gstc
[gs-hook] sorgente attiva: GDI (ExtTextOutW/DrawTextW) (livello 2)
[gs-hook] sorgente attiva: GDI/GetGlyphOutline (estrazione) (livello 2)
```

Tre conferme indipendenti: il log scritto nell'istante del clic; `RPG_RT.exe` è
a **32 bit**, quindi è stata iniettata la x86 e la selezione dual-arch ha
funzionato; ed esiste una finestra «GameStringer Overlay», che
`ensure_overlay_window()` crea **solo** dentro il ramo di successo
dell'iniezione. È la prima volta che il percorso dal pulsante al gioco viene
percorso per intero.

**La trappola.** Un ramo con un messaggio scritto bene, un commento circostanziato
e persino dei test a valle sembra codice vivo. Questo era morto da sempre, e non
per un difetto suo: per una condizione a monte che non poteva essere vera.
Prima di credere che un percorso funzioni, va provato con un input che lo
imbocchi davvero — qui è bastato installare un gioco.

### MV/MZ: quali campi sono testo, e dove si scrive (18/12/2026)

Trovato rileggendo il codice, non su un gioco: nessuna corsa vera lo aveva
ancora mostrato. Lo scrittore di `data/*.json` (`rpgmaker_patcher.rs`) faceva
tre cose sbagliate insieme:

- **sceglieva i campi per sottostringa**: `faceName`, `characterName`,
  `battlerName`, `title1Name` contengono «name», `titleBgm` contiene «title».
  Sono nomi di file grafici e audio senza estensione (`Actor1`, `Theme6`), quindi
  il filtro sulle estensioni non li fermava;
- **prendeva tutti i parametri dei comandi evento**, compresi script (355/655),
  comandi dei plugin (356/357), immagini (231) e il file del volto (101[0]).
  `note` era fuori per caso, ma i plugin ci leggono i loro tag;
- **scriveva per valore, ovunque**: ogni stringa del file uguale a un originale
  tradotto veniva sostituita. «Actor1» tradotto come nome cambiava anche la
  grafica dell'attore.

Ora estrazione e scrittura passano dalla stessa funzione (`visit_text_strings`):
campi per nome esatto (`TEXT_FIELDS`, con `displayName` della mappa), attraversati
solo `events`/`pages`/`list`, e dei comandi evento solo quelli di testo: 401 e
405 (righe), 102 (scelte), 402 (ramo della scelta), 101[4] (nome di chi parla in
MZ), 320/324/325 (nome, soprannome, profilo). Test in `rpgmaker_patcher.rs`
(`test_json_events_only_text_commands`). Da rifare su un gioco MV/MZ vero.

## Unity

### Fran Bow: sei lingue fisse per frase in `resources.assets`, e i font sono già pronti per l'italiano

**Il fatto.** In Fran Bow (Unity 2021.3.16f1, Mono) ogni frase del gioco è un
array di 6 stringhe, una per lingua, dentro `resources.assets`: è l'unico file
con testo non inglese, i 145 file di scena `levelN` contengono solo inglese. Le
colonne sono fisse, nell'ordine **pt · fr · de · ru · es · en**. L'italiano non
c'è, e aggiungerlo come settima lingua vuol dire toccare il codice del gioco. Le
tabelle font TextMeshPro invece hanno già tutte le accentate italiane: per
l'italiano non serve nessun override di font.

**Misura.** Fran Bow, Steam app 362680, build 11189293, 12/09/2026:

```bash
node scripts/unity-loc-probe.js "C:/Program Files (x86)/Steam/steamapps/common/Fran Bow/Fran Bow_Data"
```

| Cosa | Risultato |
|---|---|
| Tabelle font TMP | 3 (due in `resources.assets` da 250 caratteri, una in `sharedassets0.assets` da 235): a nessuna manca `à è é ì ò ù À È É Ì Ò Ù ’` |
| File con testo non inglese | 1 su 146: `resources.assets` |
| Righe di localizzazione | 8.325, su 8.340 array di 6 stringhe (i 15 scartati sono keyword shader come `UNITY_UI_ALPHACLIP`) |
| Inglese | 300.563 caratteri, 58.186 parole · lunghezza mediana 35, 95° percentile 73, massimo 98 |
| Formattazione | 0 tag rich text, 0 segnaposto `{…}` o `%s` · 11 «a capo» e 8 azioni tra asterischi (`*hic*`) da preservare |
| Spazio a schermo | francese/inglese: mediana 1,16, 95° percentile 1,50 — l'italiano sta in questa fascia, e il gioco la mostra già |

Le stringhe sono nel formato Unity standard (int32 lunghezza + UTF-8, allineate a
4 byte), non Odin, anche se `Sirenix.Serialization.dll` è tra le assembly del
gioco. Le lingue ufficiali, dall'API di Steam:

```bash
curl -s "https://store.steampowered.com/api/appdetails?appids=362680&l=english" \
  | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s)['362680'].data.supported_languages.replace(/<[^>]+>/g,'')))"
```

→ `English, German, Spanish - Spain, Russian, French, Portuguese - Brazil`. E
nei dati del gioco la parola `Italiano` compare zero volte.

**Cosa ne segue per il metodo.** Due strade, **nessuna ancora provata in gioco**:

- **XUnity via BepInEx (la più sicura).** GameStringer riconosce il gioco come
  Mono (`MonoBleedingEdge` presente, `GameAssembly.dll` assente), e fra i
  pacchetti di `unity_patcher.rs` c'è BepInEx 5.4.23.5 x64 per Mono, adatto a
  Unity 2021.3. `needs_font_override("it")` è falso, ed è giusto così: i glifi
  ci sono. Non si tocca `resources.assets`.
- **File-based, sovrascrivendo una colonna.** Due ostacoli misurati. Il testo
  italiano è più lungo, quindi `resources.assets` va riserializzato, non
  patchato in-place: in GameStringer lo fa `tools/unity_inject.py` tramite
  `unity_asset_injector.rs`, parte non coperta dalla CI. E lo scan euristico di
  `unity_assets.rs` **scarterebbe 1.057 righe inglesi su 8.324** («Eww!»,
  «No... Um.», «A door!», «Jump...»), perché `looks_like_game_text` vuole almeno
  uno spazio e più di 5 lettere. Prima dell'euristica, `scan_assets_for_text`
  prova a estrarre i TextAsset, mentre queste frasi stanno in campi di script:
  quale dei due rami parta su questo file **non è stato verificato**.

*Sospetto, non misurato:* nei file di scena compaiono chiavi come
`Mr. Midnight.: Use`, e tra le righe ci sono pezzi di frase. Se il gioco compone
le battute a runtime, un italiano tradotto a pezzi rischia accordi sbagliati con
le preposizioni articolate (a + la → «alla»), mentre XUnity vede la frase già
composta.

**Nel codice.**

- `scripts/unity-loc-probe.js` — la sonda di questa voce, sola lettura.
- `src-tauri/src/commands/unity_patcher.rs` — `BEPINEX5_X64_URL`, rilevamento
  Mono/IL2CPP (`is_il2cpp`), `needs_font_override`.
- `src-tauri/src/commands/unity_assets.rs` — `scan_assets_for_text`,
  `looks_like_game_text`.
- `src-tauri/src/commands/unity_asset_injector.rs` → `tools/unity_inject.py`.
- `src-tauri/src/commands/gamemaker_patcher.rs` — `find_data_win` (vedi trappola 5).

**Trappole.**

1. **La ricerca web ha detto che l'italiano c'è.** Era un riassunto automatico
   sbagliato. La pagina Steam sta dietro la verifica dell'età e un fetch non la
   legge; l'API `appdetails` sì. Le lingue ufficiali si leggono lì, e si
   confermano nei file.
2. **«Mr. Midnight» nei `levelN` sembrava dialogo.** Lì ci sono solo inglese e
   chiavi. Si contano parole-spia per lingua e per file, invece di fidarsi della
   prima occorrenza.
3. **La prima firma di record prendeva il menu, non i dialoghi.** Ancorata ai
   campi che precedono l'array (`-1`, `0`, ID, …, `9`, `6`) trovava 48 righe con
   ID 8726–8773: i nomi delle lingue. Le frasi hanno un'intestazione diversa;
   l'unica cosa comune a tutte è l'array di 6 stringhe.
4. **Un array di 6 stringhe non è per forza una frase.** Anche 15 liste di
   keyword shader hanno quella forma, e gonfiavano ogni conteggio. Il filtro che
   le separa si ricava dai dati: colonna russa in cirillico, oppure uguale
   all'inglese.
5. **La cartella `Fran Bow GameMaker` non confonde nessuno.** Contiene il
   `data.win` della versione originale del 2015. `detect_gamemaker` guarda solo
   la radice, e `find_data_win` pure: il suo ramo commentato «Subdirectories»
   itera la radice e tiene solo i file, quindi nelle sottocartelle non scende.
6. **Ambiente.** In Git Bash non c'è `strings`, e Python sulla console Windows
   (cp1252) si ferma stampando caratteri come `ő`. Per questo la sonda è in
   Node, come le altre in `scripts/`.

### TextAsset in Rust (`unity_serialized.rs`): misurato su un gioco vero, e perché non entra da solo in String it

**Il fatto.** Il riscrittore dei TextAsset tutto in Rust non restituiva il file
identico nemmeno senza sostituzioni: ricompattava gli oggetti con allineamento
a 4 byte e perdeva il riempimento originale e la coda del file. Corretto
l'11/11/2026: ora conserva i vuoti fra gli oggetti e la coda, e quando un testo
cambia lunghezza sposta gli oggetti successivi solo di multipli di 16 byte,
così ognuno mantiene l'allineamento che aveva.

**Misura.** art of rally (Steam, Unity 2019.4.38f1, SerializedFile v21), 11/11/2026,
sola lettura — non scrive nella cartella del gioco:

```bash
cd src-tauri && GS_UNITY_SHOW=1 GS_UNITY_DATA_DIRS="E:/SteamLibrary/steamapps/common/artofrally/artofrally_Data"   cargo test --bin gamestringer real_games_roundtrip -- --ignored --nocapture
```

| Cosa | Prima | Dopo |
|---|---|---|
| File `.assets` riconosciuti | 63 su 63 | 63 su 63 |
| Riscrittura senza sostituzioni identica byte per byte | 1 su 63 | 63 su 63 |
| Allungare un TextAsset e rileggerlo (testo nuovo presente, gli altri invariati) | ok | ok |
| TextAsset trovati | 23, tutti in `resources.assets` | 23 |

**Cosa contengono quei 23 TextAsset.** 9 assetti delle auto (`[body] weight=900 …`),
4 classifiche JSON (`top-times*`, fino a 199 KB), 4 tabelle di caratteri per
l'a capo di TextMeshPro, 2 README di un pacchetto di texture, un numero di
versione, una nota di una cartella, e **un solo** file con testo per il
giocatore: `achievements` (JSON, 14 KB).

**Cosa ne segue.** Tradurre «tutti i TextAsset» romperebbe il gioco: l'assetto
di un'auto è un TextAsset quanto un dialogo. Un metodo statico automatico su
Unity deve prima RICONOSCERE quali TextAsset sono tabelle di localizzazione
(CSV con colonne lingua, JSON con chiavi lingua, formati I2/SimpleLocalization)
e toccare solo quelli, campo per campo. Finché quel riconoscitore non c'è, il
piano di String it tiene XUnity come primo metodo per Unity.

**Trappole.**

1. **«12 giochi Unity installati» erano 1.** Le cartelle `*_Data` in
   `steamapps/common` restano dopo la disinstallazione, con dentro una cartella
   `Languages` o poco altro. Si contano i file `.assets`, non le cartelle.
2. **`data.unity3d` non è coperto.** Lost Host Demo ed Esoteric Ebb tengono
   tutto in un bundle UnityFS: zero file `.assets` sciolti, quindi questo
   riscrittore non li vede.
3. **Rileggere col proprio parser non prova che il gioco carichi il file.** Il
   test «allungo e rileggo» passava anche PRIMA della correzione, con il file
   già diverso dall'originale. L'unica prova forte senza avviare il gioco è
   l'identità byte per byte a sostituzioni vuote.
4. **`| tail` in fondo a un comando di misura taglia la misura.** La prima
   tabella mostrava solo art of rally perché le righe degli altri giochi non
   c'erano; ma l'avrebbe mostrata uguale se fossero state tagliate. Si salva
   l'uscita intera e si conta.

**Nel codice.** `src-tauri/src/commands/unity_serialized.rs` —
`rewrite_text_assets`, test `real_games_roundtrip` (ignorato, vuole
`GS_UNITY_DATA_DIRS`). Nessuna pagina chiama ancora `extract_unity_text_assets`
/ `rewrite_unity_text_assets`.

### Riconoscere le tabelle di localizzazione fra i TextAsset (`unity_loc_tables.rs`)

**Il fatto.** Dall'11/11/2026 un riconoscitore decide quali TextAsset sono
tabelle di localizzazione. È conservativo: dice sì solo se il file dichiara da
solo **almeno due lingue** — CSV/TSV con colonne-lingua nell'intestazione, JSON
con chiavi-lingua al primo livello o nelle voci di un elenco. Nel dubbio dice
no. Il numero di tabelle entra nel piano di String it (`unity_loc_tables`), che
su Unity aggiunge il metodo `unity-loc-tables` **dopo** XUnity e non automatico:
le tabelle si sanno leggere, non ancora riscrivere nel gioco.

**Misura.** Sola lettura, 11/11/2026:

```bash
cd src-tauri && GS_UNITY_GAME_DIRS="E:/SteamLibrary/steamapps/common/artofrally;E:/SteamLibrary/steamapps/common/Lost Host Demo"   cargo test --bin gamestringer real_games_loc_tables -- --ignored --nocapture
```

| Gioco | File `.assets` | TextAsset | Prese per tabelle | Tempo |
|---|---|---|---|---|
| art of rally | 63 | 23 | 0 (giusto: nessuno lo è) | 79 ms |
| Lost Host Demo | 0 (tutto in `data.unity3d`) | — | 0 | 1 ms |

I 79 ms valgono perché `extract_text_assets_from_path` legge dal disco solo la
tabella degli oggetti e i singoli TextAsset, non i file interi (il solo
`resources.assets` è 235 MB).

**Cosa NON è misurato.** Una tabella con più lingue nello STESSO file (CSV con
colonne-lingua, JSON con chiavi-lingua) su un gioco vero: quel sì è coperto
solo da test con dati scritti a mano. Il sì misurato dal vero è quello delle
famiglie di file per lingua, nella voce qui sotto.

**Trappole.**

1. **`id` e `no` sono codici ISO** (indonesiano, norvegese): l'intestazione
   `name,id,no` sembrerebbe una tabella a due lingue. Sono esclusi, insieme a
   `is` e `to`.
2. **Un file che comincia con `[` o `{` si giudica solo come JSON.** `[body]
   weight=900` è l'assetto di un'auto: letto come CSV non avrebbe lingue, ma è
   meglio non provarci nemmeno.
3. **`serde_json` ordina le chiavi.** Le lingue di un JSON escono in ordine
   alfabetico, non di comparsa: non usarne l'ordine per decidere la lingua
   sorgente.
4. **Testo in una lingua sola non è una tabella.** `achievements` di art of
   rally è l'unico TextAsset con testo per il giocatore, ed è rifiutato di
   proposito: senza conoscere il gioco non si sa quali campi tradurre.

**Nel codice.** `src-tauri/src/commands/unity_loc_tables.rs` — `recognize`,
`scan`, comando `scan_unity_loc_tables`; `translation_plan.rs` — `probe`.

### Leggere dentro `data.unity3d` (`unity_fs.rs`), e i file per lingua di Lost Host Demo

**Il fatto.** Molti giochi Unity non hanno file `.assets` sciolti: tutto sta in
un bundle UnityFS. Dall'11/11/2026 c'è un lettore scritto da zero che tiene in
memoria solo l'indice dei blocchi e decomprime, a richiesta, quelli che coprono
i byte chiesti. Il decompressore di `unity_localization.rs` carica il file
intero e decomprime ogni blocco: su un bundle di gigabyte non è usabile.
`unity_serialized::extract_text_assets_from` ora legge da una sorgente
qualunque (`ReadAt`): un file su disco o un file interno al bundle.

**Misura.** Lost Host Demo (Steam, Unity 6000.3.8f1, UnityFS v8), 11/11/2026,
sola lettura:

```bash
cd src-tauri && GS_UNITY_BUNDLES="E:/SteamLibrary/steamapps/common/Lost Host Demo/LostHost_Data/data.unity3d" \
  cargo test --bin gamestringer real_bundles -- --ignored --nocapture
cd src-tauri && GS_UNITY_SHOW=1 GS_UNITY_GAME_DIRS="E:/SteamLibrary/steamapps/common/Lost Host Demo" \
  cargo test --bin gamestringer real_games_loc_tables -- --ignored --nocapture
```

| Cosa | Risultato |
|---|---|
| Bundle su disco | 2,78 GB, flag `0x243` (indice LZ4HC, riempimento a 16 prima dei blocchi) |
| Apertura (solo indice) | 15 ms |
| Blocchi | 43.701, flusso decompresso 5.462 MB |
| File interni | 94: 9 serializzati (`globalgamemanagers`, `resources.assets`, `sharedassets0-2.assets`, `level0-2`…), i `.resS` con texture e audio, e la luce precalcolata in `GI/` |
| Versione dei file serializzati | 22 — **prima lettura di una v22 vera**, il parser la legge |
| TextAsset trovati | 20 (15 in `sharedassets0.assets`, 5 in `resources.assets`) |
| Tabelle riconosciute | 14 su 15 file lingua; art of rally resta a 0 |
| Tempo di due passate complete | 82 ms |

**Lo schema di Lost Host Demo.** La localizzazione è una **famiglia di file per
lingua**: 15 TextAsset `LOST_HOST - <Lingua>`, ognuno un CSV a due colonne
`testo inglese,traduzione`, da 288 a 300 righe. L'italiano c'è già. Il
riconoscitore cercava più lingue nello stesso file e dava zero: ora riconosce
anche le famiglie (almeno due TextAsset dello stesso file, stesso nome, lingua
diversa in coda).

**Cosa ne segue.** Per un gioco fatto così, aggiungere una lingua che manca non
è «riempire una colonna»: o si sovrascrive il file di una lingua che non serve,
o si aggiunge un TextAsset nuovo (e il gioco deve saperlo elencare). È una
scelta da prendere quando si scriverà la scrittura, non prima.

**Trappole.**

1. **`Ukranian`.** Il gioco scrive male «Ukrainian», quindi quel file non è
   riconosciuto: 14 su 15. Non ho aggiunto l'errore di battitura alla lista
   delle lingue; una famiglia già riconosciuta potrebbe però accogliere i
   membri con lo stesso nome e coda sconosciuta.
2. **Il primo campo dopo la firma non dice se un file interno è
   serializzato.** I `.resS` e i file in `GI/` hanno byte casuali dove ci si
   aspetta la versione: si saltano per nome, e per il resto decide
   `is_serialized_file`.
3. **Leggere oltre la fine di un file interno restituirebbe l'inizio del
   successivo**, senza errore, perché il flusso decompresso è unico. Il lettore
   controlla i limiti del nodo (c'è un test).
4. **Esoteric Ebb non ha né `.assets` né `data.unity3d`** nella cartella
   `_Data`: zero TextAsset in 10 ms. Probabilmente usa bundle Addressables in
   `StreamingAssets`; non verificato.

**Nel codice.** `src-tauri/src/commands/unity_fs.rs` — `Bundle::open`,
`read_stream`, `NodeReader`, tratto `ReadAt`; `unity_loc_tables.rs` —
`text_assets`, `recognize_families`, `name_language`. LZMA non è supportato
(errore esplicito).

### Scrivere dentro `data.unity3d`: `Bundle::rewrite_node`

**Il fatto.** Dall'11/11/2026 `unity_fs.rs` sa produrre un bundle nuovo in cui
un file interno è sostituito. Ricomprime solo i blocchi che contengono byte di
quel file (in blocchi LZ4 da 128 KB, la misura di Unity); tutti gli altri si
copiano dall'originale compressi come sono. I file interni successivi slittano
di un multiplo di 16 byte. L'originale non viene mai aperto in scrittura.

**Misura.** Lost Host Demo, 11/11/2026. Si sostituisce il TextAsset
`LOST_HOST - Italian` (una riga in più, con accentate) dentro
`sharedassets0.assets` e si scrive il bundle in una cartella a parte:

```bash
cd src-tauri && GS_UNITY_BUNDLE="E:/SteamLibrary/steamapps/common/Lost Host Demo/LostHost_Data/data.unity3d" \
  GS_UNITY_NODE="sharedassets0.assets" GS_UNITY_ASSET="LOST_HOST - Italian" GS_UNITY_OUT="<cartella con 3 GB liberi>" \
  cargo test --bin gamestringer real_bundle_rewrite -- --ignored --nocapture
```

| Cosa | Risultato |
|---|---|
| Tempo di scrittura | 8,5 s |
| Blocchi ricompressi | 499 su 43.702 (quelli di `sharedassets0.assets`, 63 MB) |
| Byte copiati senza decomprimere | 2.747.970.175 |
| Byte ricompressi | 36.367.265 |
| Dimensione | 2.778.817.629 → 2.784.531.472 (+5,7 MB) |
| File interni identici all'originale | 93 su 94; l'unico diverso è quello sostituito |
| TextAsset modificato, riletto dal bundle nuovo | testo nuovo presente, gli altri 14 invariati |
| Tempo del confronto completo (5,4 GB decompressi due volte) | 120 s |

**Il gioco carica il bundle riscritto: provato l'11/11/2026.** Vedi la voce
qui sotto. Le due ipotesi — blocchi LZ4 «veloce» al posto di LZ4HC, e un blocco
più corto di 128 KB in mezzo al flusso — reggono su Unity 6000.3.

**Trappole.**

1. **Il bundle cresce** di 5,7 MB perché `lz4_flex` comprime meno di LZ4HC. È
   innocuo, ma un confronto «stessa dimensione» fallirebbe sempre.
2. **Il campo dimensione nell'intestazione è la lunghezza del file**: va
   riscritto dopo aver finito, non prima.
3. **`rmdir` su una cartella temporanea fuori dal progetto** è stato bloccato
   dal controllo di sicurezza dell'ambiente. Il test cancella da sé il file che
   crea; per le prove si usa una cartella che non richieda pulizie a mano.

**Nel codice.** `src-tauri/src/commands/unity_fs.rs` — `Bundle::rewrite_node`,
`RewriteStats`, test `real_bundle_rewrite` (ignorato). Nessun comando Tauri lo
espone ancora: non è raggiungibile dall'interfaccia.

### Lost Host Demo: il bundle riscritto si carica, ma il testo che il gioco mostra NON sta nei TextAsset

**Il fatto.** Sostituire il file della lingua **lituana** con un altro non ha
cambiato quello che il gioco mostra. I 15 TextAsset `LOST_HOST - <Lingua>`
esistono, ma il lituano è **anche incorporato nella scena `level0`**: è la
lingua dello sviluppatore (GestLT) e fa da testo predefinito.

> **Due correzioni del giorno stesso.** La prima stesura diceva che il gioco
> legge sempre la copia nella scena e che i CSV sono solo materiale di partenza.
> La seconda la ritrattava: «nella scena c'è solo il lituano, le altre lingue
> passano dai TextAsset». Era sbagliata la seconda. La misura fatta con
> `unity_static` (voce «Il metodo statico dentro String it») conta i testi di
> ogni lingua negli script delle scene: **tutte e 14 le lingue sono
> incorporate**, da 271 a 285 testi ciascuna. La prima stesura era giusta.
> L'errore è nato dal guardare un solo oggetto (`path_id 3540`, la tabella
> lituana) e generalizzare.

**Prova nel gioco**, 11/11/2026, con il consenso del proprietario. Scritto nel
bundle installato il testo italiano al posto di quello lituano
(`replace_node_in_place`, originale tenuto come `data.unity3d.gs_backup`):

| Cosa | Risultato |
|---|---|
| Scrittura nel gioco | 14,7 s, 498 blocchi ricompressi su 43.701 |
| Il gioco parte con il bundle riscritto | sì: `Player.log` riporta «Loading player data from …/data.unity3d», carica le scene fino a `Chapter1` ed esce con «Exit button pressed», senza errori di archivio |
| Il lituano in gioco diventa italiano | **no** |
| Ripristino | originale rimesso, 2.778.817.629 byte come prima |

**Misura che spiega il no.** Ricerca di testo in tutti i file interni del
bundle (sola lettura):

```bash
cd src-tauri && GS_UNITY_BUNDLE="E:/SteamLibrary/steamapps/common/Lost Host Demo/LostHost_Data/data.unity3d" GS_UNITY_GREP="Nustatymai" \
  cargo test --bin gamestringer -- commands::unity_fs::real_bundle_grep::real_bundle_grep --ignored --nocapture --exact
```

| Testo cercato | Bundle originale | Bundle con il lituano sostituito |
|---|---|---|
| `Nustatymai` («Impostazioni» in lituano) | `sharedassets0.assets` 1 volta, `level0` 3 volte | solo `level0` 3 volte |
| `Žaisti` («Gioca» in lituano) | — | `level0` 2 volte |
| `Impostazioni` | — | `sharedassets0.assets` 2 volte, `level0` 1 volta |

Dopo la sostituzione il lituano è sparito dal TextAsset ma è rimasto in
`level0`: il menu continua a leggerlo da lì.

**Cosa ne segue.**

1. **Un TextAsset di localizzazione che esiste non è per forza quello che il
   gioco legge.** Il riconoscitore dice «qui ci sono tabelle», non «il gioco le
   usa». Prima di proporre un metodo statico bisogna controllare che il testo
   non compaia anche altrove (la ricerca qui sopra costa pochi secondi).
2. Per questo gioco la via statica passa dai campi stringa degli oggetti di
   scena (`level0`, `level2`), come per Fran Bow: stringhe con lunghezza in
   testa, allineate a 4 byte, dentro oggetti senza albero dei tipi. In Rust
   quel motore non esiste ancora; oggi lo fa solo `tools/unity_inject.py`.
3. Lo scrittore di bundle e il backup per rinomina sono validati dal vero e
   restano utili per quel motore: cambia cosa si riscrive, non come.

**Trappole.**

1. **Consigliare «sovrascrivi una lingua» prima di aver cercato dove sta
   davvero il testo.** È stato l'errore di questa voce: la prova in gioco è
   costata un backup da 2,78 GB e un avvio, la ricerca sarebbe costata un
   minuto.
2. **Il filtro di `cargo test` prende per sottostringa.** `real_bundle_apply`
   è anche il nome del modulo che contiene `real_bundle_restore`: senza il
   nome completo e `--exact` partirebbero insieme, applicando e ripristinando.
3. **«Il gioco è partito» si legge nel registro**, non si deduce:
   `%USERPROFILE%/AppData/LocalLow/GestLT/LostHost/Player.log`.

**Nel codice.** `src-tauri/src/commands/unity_fs.rs` — `replace_node_in_place`,
`restore_original`, test `real_bundle_apply`, `real_bundle_restore`,
`real_bundle_grep` (tutti ignorati; i primi due SCRIVONO nella cartella del
gioco).

### Tradurre le stringhe dentro gli oggetti di scena (`unity_strings.rs`)

**Il fatto.** Dall'11/11/2026 c'è un motore in Rust che trova le stringhe nel
corpo di un oggetto Unity (lunghezza in 4 byte, UTF-8, riempimento a zero fino
al multiplo di 4, cercate solo a posizioni multiple di 4) e sostituisce quelle
**esattamente uguali** a un testo da tradurre, anche con lunghezza diversa.
Dentro un oggetto i campi sono in fila, senza puntatori interni, quindi basta
spostare ciò che segue; la dimensione nuova dell'oggetto la sistema
`unity_serialized::rewrite_objects`, che ora sostituisce il corpo di un oggetto
di qualunque tipo.

**Com'è fatta la tabella incorporata di Lost Host Demo.** In `level0` l'oggetto
`path_id 3540` (MonoBehaviour, 18.592 byte) contiene 577 stringhe a coppie
`chiave, testo lituano`: `Play`, `Žaisti`, `Settings`, `Nustatymai`… Altri 31
MonoBehaviour da ~528 byte hanno una sola stringa: il testo predefinito di
un'etichetta dell'interfaccia.

**Misura.** Tutta in memoria, non scrive nulla. Si traduce il lituano
incorporato usando come dizionario i due TextAsset del gioco (lituano e
italiano, appaiati per chiave):

```bash
cd src-tauri && GS_UNITY_BUNDLE="E:/SteamLibrary/steamapps/common/Lost Host Demo/LostHost_Data/data.unity3d" \
  GS_UNITY_NODE="level0" GS_UNITY_TABLES="sharedassets0.assets" \
  GS_UNITY_FROM="LOST_HOST - Lithuanian" GS_UNITY_TO="LOST_HOST - Italian" \
  cargo test --bin gamestringer -- commands::unity_strings::real_scene_translate::real_scene_translate --ignored --nocapture --exact
```

| Cosa | `level0` | `level2` |
|---|---|---|
| Oggetti | 3.820 | 15.595 |
| Voci nelle tabelle (lituano / italiano) | 295 / 291 | idem |
| Coppie traducibili dopo le regole di sicurezza | 279 | idem |
| Oggetti toccati | 32 (uno da 274 stringhe, 31 da una) | 5 |
| Stringhe sostituite | 305 | 5 |
| Stringhe lasciate identiche | 11.221 | 6.356 |
| Stringhe sbagliate (controllo posizione per posizione) | 0 | 0 |
| Oggetti non toccati identici byte per byte | tutti | tutti |
| Dimensione del file | 1.390.912 → 1.391.088 | invariata |

In `level1` e in `sharedassets0.assets` non cambia niente: lì il lituano è
dentro il CSV, che è un'unica stringa lunga e non è uguale a nessuna voce.

**Regole di sicurezza** (`translation_map`, con test):

1. **Un testo che è anche una chiave non si traduce mai.** La tabella tiene
   chiavi e testi come stringhe una accanto all'altra: se «OK» si dice «OK»,
   sostituire quel testo cambierebbe anche la chiave.
2. **Un testo con due traduzioni diverse si lascia stare.** Se «Atgal» vale
   sia `Back` sia `Return`, non si sa quale voce si sta guardando.
3. Si sostituisce solo per uguaglianza esatta: «Play now» non è «Play».

Per queste regole 16 voci su 295 restano in lituano: è il prezzo del non
rompere il gioco.

**Provato in gioco l'11/11/2026.** Scritto `level0` tradotto nel bundle
installato (305 stringhe, 13 s, 12 blocchi ricompressi su 43.702, originale
tenuto come backup): il gioco parte, e scegliendo il lituano **il menu è in
italiano**, visto dal proprietario del gioco. `Player.log`: caricamento di
`data.unity3d` e uscita con «Exit button pressed», nessun errore. Poi
l'originale è stato ripristinato.

```bash
cd src-tauri && GS_UNITY_BUNDLE="E:/SteamLibrary/steamapps/common/Lost Host Demo/LostHost_Data/data.unity3d" \
  GS_UNITY_NODE="level0" GS_UNITY_TABLES="sharedassets0.assets" \
  GS_UNITY_FROM="LOST_HOST - Lithuanian" GS_UNITY_TO="LOST_HOST - Italian" \
  cargo test --bin gamestringer -- commands::unity_strings::real_scene_apply::real_scene_apply --ignored --nocapture --exact
```

È la prima traduzione statica di un gioco Unity fatta solo con i motori Rust
(lettore e scrittore di bundle, riscrittura di oggetti, sostituzione di
stringhe) e vista funzionare in gioco, su Unity 6000.3.

**Cosa NON è provato.**

- Un dizionario fatto da una traduzione AI: qui i testi nuovi erano
  l'italiano ufficiale del gioco. La catena tecnica è la stessa, cambia solo
  da dove arrivano i testi.
- `level2` (il gioco vero dopo «Nuova partita»): misurato in memoria, non
  scritto.
- Più file interni nella stessa passata: `replace_node_in_place` ne sostituisce
  uno e riparte sempre dall'originale, quindi una seconda chiamata su un altro
  file annullerebbe la prima. Serve una versione che ne prenda più d'uno.
- Giochi con i file `.assets` sciolti, e versioni di Unity diverse da 6000.3.
- Il motore non è collegato a nessun comando né a String it.

**Trappole.**

1. **Contare «quante stringhe sono uguali a una chiave» prima e dopo non
   verifica niente.** Dopo la traduzione ce n'erano 6 in più (4.472 → 4.478):
   non chiavi rovinate, ma parole italiane come «Audio» e «Video» che
   coincidono con chiavi inglesi. Il controllo giusto è posizione per
   posizione: stesso numero di stringhe, e la i-esima è il testo nuovo se era
   in mappa, identica altrimenti.
2. **`| head` in fondo alla misura ha tagliato di nuovo l'uscita** (la riga di
   riepilogo di `level0` non c'era). Seconda volta in un giorno: l'uscita di
   una misura si salva su file e ci si cerca dentro.
3. **Trovare stringhe è un'euristica, e non importa.** Su `level0` i candidati
   sono 11.526; fra loro ci saranno byte che per caso sembrano testo. Non si
   toccano perché non sono uguali a nessuna voce del dizionario.

**Nel codice.** `src-tauri/src/commands/unity_strings.rs` — `find_strings`,
`replace_strings`, `translation_map`, test `real_scene_strings` e
`real_scene_translate` (ignorati, sola lettura); `unity_serialized.rs` —
`list_objects`, `rewrite_objects`.

### Il metodo statico dentro String it (`unity_static.rs`, `unity-loc-tables`)

**Il fatto.** Dall'11/11/2026 String it, su un gioco Unity con tabelle di
localizzazione, prova **prima** a scrivere i testi nei file del gioco e solo
dopo XUnity. Il metodo:

1. trova la famiglia di file lingua (`chiave,testo`, uno per lingua);
2. conta, per ogni lingua, quanti suoi testi stanno negli script delle scene
   (solo MonoBehaviour, solo testi che non sono anche chiavi);
3. sceglie quale lingua **sostituire**: stesso alfabeto di quella voluta, mai
   l'inglese, la meno diffusa per prima (l'utente può imporne un'altra);
4. traduce i testi inglesi con la catena AI dell'app;
5. li scrive nelle scene al posto di quelli della lingua scelta, in tutti i
   file interni in una passata, con backup e ripristino.

Se il gioco non è fatto così il metodo lo dice (`not-applicable`) e String it
scende a XUnity. Non iniettando nulla, vale anche con un anti-cheat.

**Misura.** Lost Host Demo, sola lettura, 11/11/2026:

```bash
cd src-tauri && GS_UNITY_TARGET="nl" GS_UNITY_GAME_DIRS="E:/SteamLibrary/steamapps/common/Lost Host Demo" \
  cargo test --bin gamestringer -- commands::unity_static::real_static_probe::real_static_probe --ignored --nocapture --exact
```

| Lingua | Voci | Testi non-chiave | Ritrovati nelle scene |
|---|---|---|---|
| Coreano | 288 | 285 | 285 |
| Turco | 292 | 289 | 278 |
| Giapponese, francese, polacco | 289-292 | 284-288 | 277 |
| Portoghese, spagnolo | 289-290 | 285-286 | 276 |
| Russo | 293 | 288 | 275 |
| Lituano, tedesco | 292-295 | 285-289 | 274 |
| Arabo, italiano, cinese | 288-291 | 282-283 | 271 |
| Inglese | 292 | 268 | 252 |

Negli script delle scene ci sono 6.270 stringhe distinte.

| Lingua voluta | Risposta della sonda |
|---|---|
| Olandese (`nl`) | sostituisce il lituano (274 testi), sorgente inglese, 292 voci |
| Ucraino (`uk`) | sostituisce il russo (275 testi) |
| Italiano (`it`) | rifiuta: il gioco ha già quella lingua |
| Greco (`el`) | rifiuta: nessuna lingua del gioco ha quell'alfabeto |

Tempo della sonda in build di debug: 6 s (legge e scandisce ~340 MB di file
serializzati). In build di rilascio non è misurato.

**Il percorso intero dal pulsante (12/11/2026).** Build di sviluppo
(`npm run tauri:dev`), scheda di Lost Host Demo, lingua `NL`, profilo AI
«Gratis», pulsante String it. Sotto il pulsante il piano mostrava «Tabelle di
localizzazione (14)» al primo posto. Esito, in circa due minuti:

- tradotti 291 testi dall'inglese (TM `en → nl` vuota, quindi tutti dall'AI);
- messaggio dell'app: «In gioco scegli la lingua Lithuanian», 319 stringhe in
  2 file, 27 voci lasciate com'erano;
- `data.unity3d` riscritto (+354 KB), originale in `data.unity3d.gs_backup`;
- `real_bundle_grep`: «Instellingen» 3 volte in `level0` nel file scritto e
  zero nel backup; «Nustatymai» sparito da `level0` (resta solo nel TextAsset);
- il gioco ha caricato il bundle riscritto fino al menu, `Player.log` senza
  errori. **Il menu in olandese non è stato guardato da noi**: la finestra del
  gioco non era visibile alla prova.

Originale rimesso con `real_bundle_restore`.

Tre difetti visti durante la prova e corretti lo stesso giorno:

- la riga sotto il pulsante diceva «si traducono mentre giochi, con BepInEx +
  XUnity» anche col piano che mette prima le tabelle: ora, se il piano ha
  `unity-loc-tables`, dice che i testi si scrivono nei file del gioco;
- la scheda diceva «Italiano: assente — traducibile» benché il gioco abbia
  l'italiano fra i suoi file lingua, e con `IT` String it scendeva a XUnity.
  Il piano ora porta le lingue delle tabelle (`unity_loc_languages`): la
  scheda dice «già presente» e il pulsante si ferma con «il gioco ha già
  Italiano», senza installare nulla. Visto nell'app su Lost Host Demo;
- premuto prima che il piano fosse arrivato, il ramo Unity avrebbe saltato il
  metodo statico: ora `startAutoTranslate` aspetta il piano. Non provato a
  schermo: su Lost Host Demo la scansione dura 77 ms e la finestra non si
  riesce ad aprire a mano.

Resta da guardare: la scheda «Da tradurre» nella barra laterale prende le
lingue da un'altra fonte e per Lost Host Demo diceva «Manca italiano».

**Cosa NON è provato.**

- Che il gioco mostri bene una lingua nuova col font della lingua sostituita:
  la regola dell'alfabeto è un'ipotesi ragionevole, non una misura.
- Giochi con i file `.assets` sciolti: il metodo li rifiuta dicendolo.

**Trappole.**

1. **«Una lingua incorporata» era un'idea sbagliata, e il codice l'aveva già
   presa per vera.** La prima versione cercava LA lingua incorporata e
   pretendeva il doppio dei testi della seconda classificata: sul gioco vero
   rispondeva «nessuna», perché le lingue sono tutte lì con numeri quasi
   uguali. I test con dati finti passavano tutti. L'ha trovata solo la sonda
   sul gioco reale, prima di collegare l'interfaccia.
2. **L'inglese coincide con le chiavi.** Per questo si contano solo i testi
   che non sono chiavi: altrimenti l'inglese risulterebbe sempre incorporato
   al 100% solo perché le chiavi stanno nelle scene.
3. **`replace_node_in_place` riparte dall'originale.** Per scrivere più file
   interni serve `replace_nodes_in_place`: due chiamate separate si
   annullerebbero.

**Nel codice.** `src-tauri/src/commands/unity_static.rs` — `probe`, `apply`,
`restore`, comandi `unity_static_probe/apply/restore`; `unity_fs.rs` —
`rewrite_nodes`, `replace_nodes_in_place`; `lib/string-it/unity-static.ts` —
`runUnityStaticTranslation`; ramo Unity di `startAutoTranslate` in
`components/game-detail-client.tsx`; `translation_plan.rs` mette
`unity-loc-tables` prima di `unity-xunity`.

### XUnity con la catena AI dell'app: String it in due passi (25/11/2026)

**Il fatto.** Sui giochi Unity senza tabelle di localizzazione String it
installa BepInEx + XUnity, e XUnity traduce con **Google**, non con la catena
AI dell'app (niente memoria, glossario, profilo). Ora il pulsante lavora in due
passi:

1. **Primo clic**: installa XUnity come prima. Si gioca un po': XUnity cattura
   i testi che il gioco mostra e li traduce con Google in
   `BepInEx/Translation/{lang}/Text/_AutoGeneratedTranslations.txt`.
2. **Secondo clic** sullo stesso gioco e lingua: XUnity c'è già, quindi non si
   reinstalla nulla. Si leggono **tutti** i testi catturati, si ritraducono a
   blocchi con la catena AI e si scrivono in `{lang}/Text/{Gioco}.txt`. XUnity
   lo preferisce al suo file: dal README, l'OutputFile «will always have the
   lowest priority when reading translations». Un testo che l'AI non traduce
   resta con la traduzione di Google.

Al secondo clic senza testi catturati il pulsante dice di giocare prima. Una
lingua diversa da quella installata (cartella `{lang}` assente) reinstalla,
come prima.

**Perché non il ponte dal vivo.** `xunity_bridge.rs` fa rispondere l'app a
XUnity mentre si gioca (`Endpoint=CustomTranslate`), ma oggi solo con Ollama.
Collegarlo alla catena AI avrebbe un difetto di fondo. XUnity manda **una
richiesta alla volta, un testo per richiesta** (README: «never send out more
than 1 request at a time»; `CustomTranslateEndpoint.cs` non ha batching), quindi
una schermata con 20 scritte aspetta 20 risposte AI in fila. Inoltre XUnity si
spegne dopo cinque risposte vuote di fila, e un fornitore gratuito che limita le
richieste ci arriva presto. In due passi l'AI lavora a blocchi da 20 e l'app non
deve restare aperta mentre si gioca.

**Perché non leggere i testi dai file prima di giocare.** Mouthwashing tiene i
dialoghi in `Mouthwashing_Data/Languages/*.dat`, caricati dal gioco mentre
gira: nelle scene non ci sono. I testi veri li vede solo XUnity.

**Il formato dei file XUnity, che prima leggevamo male.** Dal sorgente
(`TextHelper.Encode`, `TextTranslationCache.ReadTranslationLineAndDecode`): `\`
→ `\\`, `=` → `\=`, a capo → `\n` / `\r`, `//` → `\/\/`. La riga si divide al
primo `=` non preceduto da `\`, un secondo `=` libero la scarta, un `//` libero
apre un commento. Un escape sconosciuto resta com'è (`\/` resta `\/`).
`read_captured_translations` tagliava al primo `=` qualunque e passava all'AI il
testo ancora codificato (`Line one\nLine two` con il backslash vero), e
`write_translation_file` scriveva senza codificare: un a capo nella traduzione
spezzava la riga. Ora entrambi usano `xunity_decode_line` / `xunity_encode`.

**Misura.** Sola lettura, su tutti i file di cattura XUnity rimasti sul disco
(11/2026):

```bash
cd src-tauri && GS_XUNITY_FILES="<file1>;<file2>;…" \
  cargo test --bin gamestringer real_xunity_files -- --ignored --nocapture
```

| File | Righe | Con escape | Chiavi su più righe | Lette | Riscritte identiche |
|---|---|---|---|---|---|
| Fran Bow (`it`) | 11.599 | 561 | 4 | 11.599 | 11.599 |
| The Seance of Blake Manor | 179 | 23 | 8 | 179 | 179 |
| Blue Prince (`it`) | 142 | 29 | 24 | 142 | 142 |
| Mouthwashing (`it`) | 223 | 8 | 7 | 223 | 223 |
| Restory (`it`) | 135 | 16 | 1 | 135 | 135 |
| Uncanny Tales The Watcher (DEMO) | 31 | 6 | 1 | 31 | 31 |
| 9 Childs St | 21 | 3 | 1 | 21 | 21 |

12.330 righe in tutto, nessuna scartata, tutte riscritte byte per byte. 46
testi stanno su più righe: con la lettura vecchia arrivavano all'AI con `\n`
letterali.

**Cosa NON è provato.**

- ~~Il percorso intero dal pulsante e la priorità in gioco~~: provati il
  27/11/2026 su Blake Manor, vedi sotto.
- Giochi IL2CPP (BepInEx 6): stessa cartella `Translation`, non provato.

**Trappole.**

1. **«Migliora con AI» non sostituiva Google.** Ritraduceva solo i testi
   rimasti uguali all'originale, quindi quelli già tradotti da Google
   restavano di Google. Il secondo passo di String it ritraduce tutto. Il
   pulsante «Migliora con AI» fa ancora come prima.
2. **Un file di cattura può avere valori vuoti.** In quello di Fran Bow ci
   sono righe `testo=` senza traduzione (XUnity senza endpoint cattura e
   basta). Si leggono solo le chiavi, quindi vanno bene lo stesso.

**Nel codice.** `src-tauri/src/commands/unity_patcher.rs` — `xunity_encode`,
`xunity_decode_line`, `read_captured_translations`, `write_translation_file`,
test `real_xunity_files_round_trip`; `lib/string-it/xunity-ai.ts` —
`runXUnityAiTranslation`; ramo Unity di `startAutoTranslate` in
`components/game-detail-client.tsx`.

#### Prova in gioco: The Séance of Blake Manor (27/11/2026)

Unity **Mono a 32 bit** (`UnityCrashHandler32.exe`, PE `0x14c`), niente
`data.unity3d`: il metodo statico non scatta, String it va su XUnity. Solo
inglese su Steam, nessuna patch italiana trovata.

| Passo | Cosa è successo |
|---|---|
| 1° clic | BepInEx 5 **x86** + XUnity, `Language=it`, Google. In gioco italiano subito |
| Gioco 5 min | 147 righe in `_AutoGeneratedTranslations.txt` |
| 2° clic | `The_Séance_of_Blake_Manor.txt`, 136 righe (13 tag + 123 AI) in ~2 min |
| In gioco | Il testo del nostro file **sostituisce** quello di Google: provato a schermo |

**Trappola: Google traduce i tag.** Righe fatte solo di un tag TextMeshPro
(`<sprite index=69 tint=1>`, l'icona del tasto accanto a «Continua») o di un
segnaposto (`{Submit}`, `{InteractionX}`): Google le rende
`<indice sprite=69 tinta=1>` / `{Invia}` e il gioco stampa il tag come testo.
13 righe su 147. Rimedio nel secondo passo: le righe senza parole fuori dai tag
non vanno all'AI e si riscrivono **uguali all'originale**; XUnity carica una
riga `x=x` come le altre (nessun controllo di identità in
`TextTranslationCache.LoadTranslationsInStream`) e vince il primo file caricato,
quindi copre quella di Google. In gioco le icone (mouse, ESC, TAB) sono tornate.

**Dal 24/12/2026 si ferma prima.** Quella copertura arrivava solo al clic dopo
aver giocato: alla prima partita il tasto «Continue» mostrava ancora
`<indice sprite=69 tinta=1>`. Ora l'installazione scrive
`{lang}/Text/gamestringer_tags.txt`, con una regola XUnity (`r:"…"=$0`) che
lascia uguali i testi senza lettere fuori da tag e segnaposto. Letto nel
sorgente di XUnity: le regole valgono solo nei file che non cominciano con `_`.
Provata col motore .NET sulle 21.103 righe di Blake Manor: ne prende 7, tutte di
soli comandi. **Trappola:** la regola da sola non bastava, visto in gioco. Le
righe già rovinate sono esatte e vincono sulla regola, e XUnity non le pulisce
all'avvio (`PruneMainTranslationFile` esiste, ma non parte da sola). Ora le
ripara `write_tag_guard`, rimettendo l'originale. ✅ Visto in gioco il 24/12/2026: «Continua» con la sua icona.
Un testo misto come `Press {Submit}` resta affidato al
secondo clic: Google può ancora tradurre il segnaposto.

**Trappola: `write_translation_file` scartava le righe uguali all'originale.**
Annullava proprio il rimedio sopra (primo giro: 121 righe scritte, i 13 tag
persi). Ora Rust scrive tutto ciò che riceve; «Migliora con AI», che contava
su quel filtro per non scrivere l'inglese sopra Google, non passa più le righe
non tradotte.

**Trappola: stessi tag non basta.** L'AI ha reso
`Actions in the <color=#b17e0f>Mindmap</color>.` con «mappa mentale» fuori e
`<color=#b17e0f></color>` vuoto. Una traduzione che perde, cambia o svuota un
tag si scarta (resta Google).

**Qualità della catena «free»: HY-MT → qwen.** Primo giro: «On → Avanti»,
«Off → Spegnuto», «Screenshake → Screenshot», «Vignette → Didascalia», «Run
Mode → Modalità di Esecuzione», «è un film horror». Le dà **HY-MT 1.5 7B**,
primo della catena: chiamato come lo chiama l'app (una stringa alla volta,
senza contesto) restituisce proprio queste, e il secondo giro le ripete perché
il modello è deterministico, non per la memoria di traduzione (le sue 119 voci
en→it sono tutte di Greed Stays Home, file fermo ad agosto). Stesse 11 voci,
stesse condizioni: HY-MT 8 sbagliate, gemma4:e4b ~4, **qwen3.5:35b-a3b 0**.
La catena «free» ora mette `ollama` prima di `hymt`.

**Trappola: qwen3.5 ragiona e risponde vuoto.** Spostato Ollama in testa, il
secondo clic ha riscritto le stesse frasi di HY-MT. `translateWithOllamaGeneric`
non passava `think`: qwen3.5 spende tutti i `num_predict` (256 per una voce
corta) nel ragionamento, `content` arriva vuoto (`done_reason: length`, 4–24 s),
la stringa torna invariata, >70% invariate → la catena scivola su HY-MT senza
dirlo. Con `think: false`: «Attivo», «Vignetta», «Scuotimento schermo» in
~0,2 s. gemma4, HY-MT e llava accettano `think: false` senza errori. Terzo
clic: 134 testi in pochi secondi, in gioco «Attivo/Disattivato», «Nuova
Partita», «Sincronizzazione verticale», «Nascondi mirino».

**Trappola: «Inv» e «Fre» sono già italiano.** Nelle Opzioni › Controlli e nei
pulsanti, `<b>Inv</b>` e `<b>Fre</b> / <sprite…>` sono i nomi dei tasti che
Windows dà nella lingua della tastiera (*Invio*, *Freccia*), troncati dal
gioco. Tradurli è sempre sbagliato: «Gioca Sì», «Librofre», «Francesi».
Lo stesso percorso dell'app rifatto in test (catena free, gruppi da 20,
riflessione accesa e spenta, Ollama vero) li lascia intatti e dà «No → No»: le
varianti a schermo vengono dal preset Ollama «bilanciato» del profilo
(temperatura 0,3), che su voci di tre lettere senza contesto non è stabile.

**Lunghezza: le schede delle Opzioni si accavallavano.**
«AUDIOMODALITÀ DI GIOCOINTERFACCIA…»: le schede hanno larghezza fissa, e
XUnity non le allarga. I file `*resizer.txt` di XUnity (letti nel sorgente,
5.6.3) non bastano a un clic generico: il percorso a sinistra si confronta
segmento per segmento dalla radice della scena (niente jolly, niente
percorsi parziali), si scopre solo con `EnableTextPathLogging`, e
`AutoResize` su TextMeshPro imposta `fontSizeMax` (spesso 72) e può
*ingrandire* il testo. Il default `EnableUIResizing` su TMP cambia solo
Masking → Truncate.

Rimedio in `xunity-ai.ts`: un'etichetta (≤30 caratteri visibili, senza
punteggiatura da frase) tradotta oltre ~+60% dell'originale si fa accorciare
dal modello **togliendo parole alla sua prima traduzione**, con un tetto di
~+30%. La versione corta vince solo se è più corta, entra nella soglia, tiene
i tag e **non usa parole che la prima non aveva**. Senza quest'ultimo vincolo
qwen, libero di abbreviare, in gioco ha scritto «Agg» (Crouch), «Moto sfu»,
«Size Cursore», «Cornice», «Sx Spostamento». Con il vincolo, su 11 voci
misurate passano solo Gioco, In pausa, Informativa Privacy, Corsa; le altre
restano intere (giuste, al più vanno a capo). In gioco: «AUDIO · GIOCO ·
INTERFACCIA · GRAFICA · COMANDI», separate.

**Trappola: Google lascia uguale ciò che non va tradotto.** Delle 157 righe di
Google, 9 sono identiche all'originale e tutte giuste così: `v1.1.209.610r`,
Audio, VSync, Sprint, `<b>Inv</b>`, quattro `<b>Fre</b> / <sprite…>`. Ora
restano uguali anche nel nostro file e non vanno all'AI.

**Trappola: gli a capo tra paragrafi.** L'avviso iniziale ha `\n\n`. Quando la
catena appiattisce gli a capo, `autoFixLineBreaks` (placeholder-guard) li
rimette in proporzione alle righe del sorgente, e alla riga vuota toccava una
parola: «storia.\nÈ\nstato fatto…», «.\nSi\nconsiglia». Ora una riga vuota
nel sorgente resta vuota (vale per tutte le traduzioni dell'app).

**Contesto: i testi vicini.** Da sola, una voce di tre lettere non ha senso:
«Draw → Pareggio» (è il modo di tracciare i sigilli), «No → Niente» o vuoto,
«Hold → Mantieni». Un contesto generico («interfaccia di un videogioco»)
provato su 22 voci ne corregge alcune e ne rompe altre («Draw → Pezza»,
«Gameplay → Giocabilità»). Funziona invece mandare i testi **a gruppi di 20
nell'ordine di cattura di XUnity**, che segue lo schermo, con i 20 testi del
gruppo come contesto («testi delle stesse schermate, solo come riferimento;
traduci solo il testo dato con i termini standard dei videogiochi»). Misurato
su qwen a temperatura 0,3, due giri per voce: No, Disegna, Tieni premuto,
Interlocutore, In pausa, Qualità, sempre uguali tra i giri; «Place» restava
«Posizione», nel clic vero è uscito «Posiziona». Una
prima formulazione («altri testi mostrati sulle stesse schermate», senza «solo
come riferimento») dava «Menu Recordi», «Aggirati». Nel clic vero «Quality» è
uscito «Grafica» una volta su due giri: la temperatura del profilo resta.

**Trappola: la guardia dei segnaposto e le parentesi quadre.** La guardia
condivisa (`placeholder-guard.ts`) conta come tag BBCode ogni `[Parola …]`
fino a 40 caratteri. Una scelta di dialogo `2. [ASK ABOUT MISSUS MANTOVANI'S
INVITATION]` tradotta con una parentesi più lunga di 40 risulta «senza il
tag», e la guardia lo riattacca in inglese in coda. Nei tutorial
`[[T1]]{InteractionA}` (i tag protetti da `translateWithOllamaGeneric`) qwen
lo riscrive come `[[InteractionA]]` due volte su quattro, e dopo le
riparazioni resta una `[` orfana: «Premi [{InteractionA}». La guardia è di
tutta l'app e il BBCode vero non si distingue da queste parentesi, quindi
resta com'è. In `xunity-ai.ts` una traduzione che aggiunge o perde `[`/`]`
fuori dai tag si chiede una seconda volta, con lo stesso contesto; se è
ancora rotta, resta quella di Google.

**Trappola: anche la riflessione ragionava.** Il log di Ollama
(`%LOCALAPPDATA%\Ollama\server.log`) mostrava, dopo ogni gruppo di 20, una
richiesta singola chiusa a `1m0s`: era il critico di `reflection-translator.ts`,
chiamato senza `think: false`. qwen ragionava fino allo scadere, e il critico
veniva saltato. Il costo era un minuto a gruppo, dieci minuti a clic. Ora ha
`think: false` come la traduzione.

**Non è un errore: le righe catturate dopo il clic.** XUnity riscrive
`_AutoGeneratedTranslations.txt`, e i testi nuovi possono finire *in mezzo* al
file, non in coda. «Run Mode», «Credits», «Sigil Drawing Speed» erano a metà
file ma assenti dal nostro: confrontando gli orari (il nostro file è delle
23:44, quello di Google delle 00:45), erano visti giocando dopo il clic. In
gioco li mostra Google («Modalità Esegui», «Velocità di disegno del sigillo»,
che esce dalla riga) finché non si ripreme String it. Rifatti a mano col
gruppo giusto: «Modalità Corsa», «Velocità disegno sigillo».

**Accorciare: il limite che resta.** «Quick Save → Salvataggio rapido» è stato
accorciato in «Salvataggio»: si perde il senso, in una riga dove c'era spazio.
Aggiungere al prompt «se ogni parola serve, restituiscila uguale» lo salva, ma
dà «Gameplay → Modalità gioco» (14 caratteri, oltre la soglia di 13), e le
schede tornerebbero ad accavallarsi. Una soglia a rapporto non conosce lo
spazio vero: «Velocità di disegno del sigillo» (1,6×) esce dalla riga, mentre
nei Controlli c'è posto per testi più lunghi. Per ora resta così.

**Dal 24/12/2026: rimpicciolire invece di accorciare. ✅ Visto in gioco.** TextMeshPro
accetta `<size=76%>…</size>` anche in una traduzione XUnity il cui originale non ha
tag. Su Blake Manor «Velocità scorrimento testo» (76%), «Campo visivo della
telecamera» (68%), «Sensibilità della telecamera» (71%) e «Dimensione testo
dialoghi» (80%) andavano a capo e ora stanno su una riga, con tutte le parole. Il
nome del tasto Invio, che Unity taglia a «Inv», si spezzava in «In / v»: al 60%
entra. `fitLabel` lo fa per le righe d'impostazione (riconosciute da parole come
speed, size, sensitivity) oltre 22 caratteri e cresciute di almeno il 30%. Non
basta guardare i testi catturati: XUnity non ricattura ciò che è già nel nostro
file, e il primo giro aveva perso proprio quelle quattro righe. **Solo se il gioco usa `<sprite>`**, cioè TextMeshPro: il testo UI
vecchio di Unity mostrerebbe il tag. Le etichette che si vedono in una fessura più
stretta («GIORNO») non hanno ancora una regola.

**Il crash alla chiusura di Blake Manor non viene dalle traduzioni.** `mono_domain_free`
in `mono-2.0-bdwgc.dll`, dopo lo spegnimento degli input: succede uscendo, almeno
dal 27/11/2026. Se sia del gioco o di BepInEx non è stato verificato.

**Ancora aperto, visto a schermo.**

- Alcune righe delle impostazioni vanno ancora a capo («Sensibilità della
  telecamera», «Dimensione testo dialoghi», «Tieni premuto» nel valore),
  leggibili.
- «Quit» nel menu principale resta inglese: XUnity non l'ha mai catturato.
- Testi nuovi visti dopo il secondo clic (es. «Adjusts the game's vignette.»)
  restano a Google finché non si ripreme String it.

**Il video iniziale non si traduce da qui (29/11/2026).** È
`sharedassets63.resource`: un unico WebM VP8 2560×1440 di 106 s (l'oggetto
`IntroVideo` in `sharedassets63.assets`, voce inglese su una traccia FMOD a
parte). Le scritte, ~15 didascalie da fumetto e una riga in basso, sono
disegnate nei fotogrammi: XUnity non le vede. Si potrebbero coprire con
riquadri italiani e ricodificare il video, aggiornando la dimensione nel file
`.assets`. Non è fatto.

**Google smette di tradurre.** Il 29/11 il tutorial dei Record restava in
inglese: `BepInEx/LogOutput.log` mostra decine di `Failed:` e «A batch
operation failed», e XUnity scarta un testo dopo tre errori («Dequeued:
'Quit'»). È anche il motivo per cui «Quit» non è mai arrivato nel file. Con
Google così, ciò che non è nel nostro file resta inglese.

**Dal 24/12/2026: i testi falliti si leggono dal registro.** Dopo cinque errori di
fila XUnity spegne Google fino al riavvio («5 or more consecutive errors
occurred. Shutting down translator endpoint»), e da lì tutto ciò che non è nel
nostro file resta inglese. Bastavano «Quit», «Close» e «Mantovani». Ora
`read_captured_translations` prende anche i `Failed: '…'` di `LogOutput.log`:
una volta nel nostro file, Google non li riceve più.

**Meglio in italiano senza un colore che in inglese.** «You have unlocked a
<color>Mystery</color>…» sta in `resources.assets`, ma restava in inglese perché
il modello perdeva i colori interni (156 testi scartati così nella corsa del
24/12). Se anche la seconda risposta rompe i tag, si traduce il testo senza i tag
di stile interni; quelli che avvolgono tutta la frase si rimettono da soli.
Segnaposto e `<sprite>` restano obbligatori. **Da rivedere in gioco.**

**La causa vera di «You have unlocked a Mystery…» era il lettore.** I tag persi
erano un'ipotesi sbagliata per questa frase: `find_strings` non la trovava. In un
elenco con un solo testo Unity scrive `1`, poi la lunghezza, poi il testo; se la
lunghezza sta fra 32 e 126, letta dal numero prima sembra la stringa di un
carattere (124 = `|`) e il testo vero veniva saltato. Ora una stringa di 1-3 byte
cede il posto se subito dopo ne comincia una valida. Su Blake Manor: 1.084 testi in
più (obiettivi, indizi, pensieri), nessuno perso. Vale per ogni gioco Unity.
**Lezione:** prima di spiegare perché un testo è stato scartato, controllare con
`real_game_script_strings` che sia stato letto.

#### Pre-traduzione dai file del gioco (29/11/2026)

**Dove stanno i testi.** In chiaro negli script delle scene: il tutorial dei
Record è in `resources.assets` (`<color=#CFCFCF>The <color=#D3991E>Records
</color> contains a catalogue…`), i dialoghi nei 27 bundle Addressables
`StreamingAssets/aa/StandaloneWindows/*_assets_all_*.bundle`, uno per
personaggio. Il sistema di dialogo è il Dialogue System
(`EH.DialogueSystem.dll`, `com.spookydoorway.dialogue-system.dll`): ogni
battuta è una stringa di un MonoBehaviour, come su Lost Host Demo.

**Il metodo.** `unity_texts.rs` legge tutti i SerializedFile sciolti di
`*_Data` e tutti i bundle UnityFS (anche in `StreamingAssets`), prende le
stringhe dei MonoBehaviour con `find_strings` e tiene quelle che
`looks_like_text` riconosce come testo. Il passo XUnity di String it
(`runXUnityAiTranslation`) le traduce dopo le catture, con lo stesso contesto
dei vicini, e le scrive nel nostro `{Gioco}.txt`. XUnity usa una riga solo se
a schermo compare esattamente quel testo, quindi una stringa interna tradotta
per sbaglio costa tempo ma non rompe niente.

**Misura su Blake Manor** (`GS_UNITY_TEXTS_GAME=<cartella> cargo test --bin
gamestringer real_game_script_strings -- --ignored --nocapture`): 121.629
stringhe uniche in ~2 s; `looks_like_text` ne tiene 21.534. Scartate:

| Tipo | Quante | Esempio |
|---|---|---|
| Una parola sola | 77.509 | `Records`, `InteractionA`, `VOICE` |
| Titoli dell'editor dei dialoghi | 14.563 | `Ward: "It's firmly locked."` (troncati a 35 caratteri) |
| Percorsi | 5.123 | `Cast/Ivy Darroch/Character Presents - Ivy/…` |
| Lua del Dialogue System | 2.396 | `Variable["hasMet.Caitlin"] = true;` |
| Altro (`|`, `_`, camelCase) | ~400 | `Jónas Antonsson|Body` |

Le parole singole restano fuori di proposito: sono quasi tutte
identificatori, e le etichette vere («Records», «Quit») XUnity le cattura dai
menu.

**Quanto ci vuole.** qwen3.5:35b-a3b locale, chiamate come
`translateWithOllamaGeneric` (una stringa per chiamata, tre alla volta, contesto
dei vicini): 60 testi in 80 s, cioè 1,34 s a testo. Per 21.534 testi sono
**~8 ore** senza il critico della riflessione. Per questo il file si salva
ogni 10 gruppi (200 testi). A ogni clic i testi già nel nostro file non si
ritraducono, quindi chiudere l'app non butta il lavoro e il clic dopo
riprende. Le catture invece si ritraducono sempre.

**Trappola: il critico costava quasi tutto il tempo.** Nel clic vero il
ritmo era di ~17 testi al minuto, quindi ~20 ore. Nel `server.log` di Ollama,
in 10 minuti, 14 chiamate su 113 duravano più di 10 s e facevano il 73% del
tempo: il critico della riflessione, più una risposta scappata a 3.119 token.
qwen3.5 da 23 GB sta per il 41% sulla CPU di una RTX 4080 da 16 GB. Ora i
gruppi dei file vanno al traduttore con `bulk` e la pagina passa
`reflection: 'off'`. Le catture tengono il critico, e un gruppo non mescola
le due cose. Misurato dopo, sui soli testi dei file: 200 testi in 2 min 42 s
(~74 al minuto), nessuna chiamata sopra i 10 s. Su Blake Manor sono ~4,5 ore.
Qualità sul campione:
«[ DON'T GET INVOLVED. ] → [ NON INTERVENIRE. ]», «(Perhaps now isn't the
time...) → (Forse non è il momento giusto...)».

**Trappola: «Migliora con AI» cancellava il file.** Riscriveva
`{Gioco}.txt` con le sole catture, e una pre-traduzione di ore sarebbe
sparita. Ora unisce: le sue righe nuove vincono, quelle già nel file vincono
su Google.

**Trappola: con i traduttori in pausa il passo brucia i gruppi.** Prima corsa
completa (29/11/2026, 16:12–17:49): 9.520 testi su 21.640 nel file. Fino al
~9.600° mancano poche decine di testi ogni mille, da lì in poi quasi tutti.
Nel `server.log` l'ultima `/api/chat` di qwen è delle 17:38:18. Alle 17:38
la pagina dell'app si è ricaricata e Ollama ha caricato un gemma3 da 13 GB
(la catena era passata a TranslateGemma/HY-MT, sulla stessa GPU), togliendo
qwen dalla memoria. Ogni provider gratuito che fallisce va in pausa per
5 min, poi 15, poi 1 h (`provider-blocking.ts`), e il conteggio non si azzera
quando le traduzioni riescono. Con tutto in pausa, ogni gruppo torna vuoto in
un attimo: i ~600 gruppi rimasti sono passati in 11 minuti. Il lavoro non si
perde, perché il clic dopo traduce solo i mancanti. Correzione: dopo 3 gruppi
vuoti di fila il passo salva e aspetta un minuto, fino a 6 volte (la prima
pausa dura 5 minuti). Se i traduttori non tornano si ferma, e la pagina dice
di premere di nuovo String it. Inoltre una traduzione riuscita ora azzera la
scala delle pause (`clearProviderFailures`).

Seconda corsa con la correzione (29/11/2026, ~18:20–23:07): 20.917 testi su
21.640 nel file (96,7%), arrivata fino all'ultimo indice. Ollama ha dato 110
errori 500 in quelle ore (69 tra le 20 e le 21), senza fermare il passo. Dei
723 mancanti, 417 hanno tag: 173 sono righe col tag spezzato a ogni pezzo
(`<color=#929292><i>a </i></color><color=#929292><i>means…`), dove il modello
non rimette i tag uguali e il controllo scarta la risposta. Molti dei 277
senza tag sono nomi propri e nomi di tipo .NET (`UnityEngine.CanvasGroup,
UnityEngine`) che tornano uguali e vanno bene così.

Correzione per i tag spezzati (`mergeSplitTags` in `xunity-ai.ts`): prima di
mandare il testo al modello, i tag chiusi e riaperti identici subito dopo si
riuniscono (`…Ju</i></color><color=#929292><i>ne` → `…June`). A schermo il
testo è lo stesso. La riga del file resta sotto la chiave originale, perché
XUnity la cerca così com'è, e il controllo dei tag confronta la traduzione col
testo riunito. Se i tag non si chiudono in ordine, o c'è un tag senza
chiusura come `<sprite>`, il testo resta com'è. Dei 723 mancanti, 162 cambiano.
Rilanciato sul gioco (29/11/2026, ~23:18–23:35): 21.168 testi su 21.640
(97,8%). Dei 162, 144 sono entrati; gli altri ~107 recuperati erano testi
riusciti al secondo tentativo. Restano 472 mancanti: 190 con tag, 282 senza
(nomi propri e nomi di tipo). Difetto rimasto, anche nei testi non riuniti:
a volte il modello chiude i tag troppo presto e il resto della frase esce dal
grigio corsivo («…Henry Blake</i></color>, erede spodestato…»). Il controllo
guarda solo che i tag siano gli stessi, non dove stanno.

Correzione: per ogni tag si misura quanta parte delle lettere del testo copre,
in proporzione. Se tra originale (riunito) e traduzione la differenza supera
0,4, la traduzione è scartata (`spanShift` in `xunity-ai.ts`). Sulle 3.777
righe con tag del file la soglia ne prende 10, tutte rotte («È lei <i>, non è
vero? …</i>»). Già a 0,3 prende traduzioni giuste: «<color><i>resurrectix</i></color>»
diventa «<color><i>simboli di resurrezione druidica</i></color>» e il tag si
allarga. La stima di ~260 righe fatta prima era sbagliata per eccesso. Le
righe già nel nostro file che il controllo di oggi scarta si rifanno al clic
dopo; se la nuova traduzione fallisce resta quella vecchia.

Rilanciato (30/11/2026, ~00:08–00:14): 21.225 su 21.640 (98,1%). Le 10 righe
rotte sono rimaste uguali: sono tornate al modello, che le ha sbagliate di
nuovo due volte, e la vecchia è rimasta. **Trappola:** il controllo delle righe
già nostre confrontava la traduzione col testo riunito, e così 417 traduzioni
giuste, fatte coi tag spezzati come l'originale, sembravano da rifare e
tornavano al modello a ogni clic. Ora una riga nostra va bene se passa il
controllo contro l'originale o contro il testo riunito: sui dati veri tornano
al modello solo le 10 rotte.

Qualità sul campione: buona sui dialoghi. Il registro però cambia da una
riga all'altra, «Sei molto occupato, signore?» accanto a «Che ne pensa?»: in
un gioco del 1897 ci vorrebbe il Lei.

**Cosa non copre.** I testi che il gioco compone mentre gira: un `{Submit}`
sostituito da `<sprite index=9 tint=1>` prima di arrivare a schermo
(`_AutoGeneratedTranslations.txt` riga 232) non corrisponde alla stringa del
file. Quei testi restano alla cattura e al clic successivo. Non ancora
provato in gioco.

## GameMaker

### Un `%` a metà frase è un codice anche se il controllo non lo conta

**Il fatto.** Nei giochi tipo Deltarune `%` chiude il messaggio ovunque si
trovi, non solo in coda. Per questo il gioco scrive «percent» per esteso. Il
modello lo «corregge» in `%`, e il messaggio verrebbe troncato in quel punto.
Una traduzione con più `%` dell'originale viene ora rifiutata e la riga resta
com'era.

**Come è stato misurato.** Confronto chiave per chiave tra
`lang/lang_en_ch1.json` (sorgente) e `lang/lang_ja_ch1.json` (dove String it
scrive l'italiano) dopo il giro del 16/11/2026: su 6.242 chiavi, 2 hanno un
numero di `%` diverso, e in tutte e due la traduzione ne ha uno in più.

| chiave | inglese | italiano scritto |
|---|---|---|
| `obj_checkers_enemy_slash_Step_0_gml_82_0` | `\cY~1-percent\cW loose!` | `\cY~1%\cW!` |
| `obj_npc_room_slash_Other_10_gml_871_0` | `a 400-percent increase […]/%` | `del 400% […]/%` |

Nel sorgente inglese solo 3 righe hanno un `%` non finale («% TP» due volte,
«found by 5%.»): lì il `%` l'ha messo il gioco, e resta ammesso.

**Quando.** 16/11/2026, DELTARUNE demo (Steam), Ollama locale.

**Dove vive nel codice.** `src-tauri/src/commands/gm_placeholder.rs`,
`codes_preserved`; chiamata dal percorso GameMaker in
`src-tauri/src/commands/prediction_tool.rs`. Test:
`rifiuta_il_percento_che_l_originale_non_aveva`, con le due righe vere.

**La trappola.** `extract_gm_codes` conta `%` e `/` come codici solo in coda,
per non toccare «100%» e «and/or». La scelta è giusta per il mascheramento, ma
il confronto finale ereditava lo stesso punto cieco: un `%` nuovo a metà frase
non risultava un codice e la riga usciva pulita. Mascherare e verificare hanno
bisogno di regole diverse: chi verifica deve contare anche ciò che chi maschera
lascia stare.

**Cosa NON è provato.** Non è stato visto in gioco che cosa fa davvero un `%`
a metà riga: che tronchi è dedotto dal fatto che il gioco evita di scriverlo.
Lo stesso punto cieco vale per una `/` nuova a metà frase, che non viene
rifiutata. Le due righe già scritte nella copia installata non sono state
toccate: si correggono rifacendo il giro o ripristinando il `.bak`.

---

## Traduzione in tempo reale (IPC)

### Stato della catena — aggiornato al 21/08/2026

Questa sezione raccoglie otto voci scritte in un giorno solo, e lette in fila
raccontano anche i vicoli ciechi. Qui c'è la mappa di **dov'è arrivata la
catena**, per non doverla ricostruire leggendo tutto.

```text
tasto  →  strada statica
           ├─ incide?  → fatto
           └─ non incide (o motore non supportato)
                  ↓
              gs-hook iniettato nel processo
                  ├─ dizionario già caricato dal file convenuto
                  ├─ hook su FText::ToString (2 firme provate in ordine)
                  ├─ testo riscritto dentro la FString di UE
                  │     buffer che cresce via FMemory::Realloc se serve
                  └─ miss → pipe → coda → AI → dizionario
                              └→ hit alla sessione successiva
```

**Cosa è verificato, e su cosa.** La distinzione conta: «compila» e «gira sulla
testapp» non sono «funziona su un gioco».

| anello | dove vive | verificato su |
|---|---|---|
| iniezione DLL | `commands/gs_hook_injector.rs` + `gs-injector.exe` | Father's Day, AILA — **giochi veri** |
| dizionario pre-caricato | `preload_dictionary()` + `gs-hook/src/dllmain.cpp` | Father's Day |
| hook `FText::ToString` | `sources/source_unreal_ftext.cpp` | Father's Day (firma primaria), AILA (variante) |
| sostituzione + crescita buffer | idem | Father's Day, soak 90 s |
| pipe richiesta/risposta | `translator_pipe.rs` + `hook-dll/src/ipc.cpp` | Father's Day + testapp |
| cattura GDI | `sources/source_gdi.cpp` | **solo** `gs-hook/testapp` |
| drain loop (impara dai miss) | `lib/translation-bridge-drain.ts` | **solo** testapp |
| decisione statica→runtime | `lib/translation/runtime-fallback.ts` | **mai scattata end-to-end** |
| overlay unidirezionale | `overlay_ipc.rs` | non riverificato in questa tornata |

**Copertura delle firme UE.** Due firme, complementari: 14 giochi su 15 la
principale, ProjectAIDA la variante con `Rebuild` inlinata. **15 su 15** dei
binari Shipping installati su questa macchina — che non è l'universo UE. Quando
una build nuova non aggancia, il log dice **con quale firma** ci ha provato, e
il metodo per ricavarne una sta nelle voci qui sotto.

**Cosa NON è ancora vero**, per non lasciarlo dedurre a chi legge:

- Il percorso completo **dal bottone** non è mai stato visto scattare: serve un
  gioco installato che fallisca la strada statica, e in questa libreria non ce
  n'è (nessun RPG Maker classico; 15 UE su 16 hanno i `.locres`).
- Il file di dizionario è **uno solo per coppia di lingue**: due giochi diversi
  si sovrascrivono a vicenda all'uscita. Innocuo finché le traduzioni sono
  testo→testo.
- La cattura GDI **si attiva ma non cattura nulla** su RPG_RT: il gioco è stato
  portato fino a un testo a schermo e il log è rimasto vuoto. Il motivo è
  misurato — il hook aggancia le funzioni Unicode e RPG_RT importa solo le ANSI
  — e vale per tutto RPG Maker 2000/2003. I giochi UE non la esercitano affatto,
  perché disegnano via Slate/Direct3D. Vedi le voci dedicate.


### La Named Pipe costa ~19us a stringa, e non è sul percorso caldo

Il round trip su Named Pipe è ~20x più lento della shared memory, e non
importa: la DLL chiama l'IPC solo quando **non** ha già la stringa in cache,
cioè la prima volta che la vede. In regime la traduzione in-game non fa IPC.

**Come è stato misurato.** Stesso carico sui due trasporti — lookup in
dizionario di 16 stringhe di gioco realistiche (da `New Game` a una riga di
dialogo da 120 caratteri), una richiesta alla volta, 3000 iterazioni dopo 300 di
warmup, latenza end-to-end lato chiamante:

```text
cargo test --release --lib ipc_bench -- --nocapture --test-threads=1
```

| trasporto | p50 | p95 | p99 | max |
|---|---|---|---|---|
| Named Pipe | 9.2us | 18.9us | 30.4us | 68.2us |
| shared memory | 0.4us | 0.5us | 0.8us | 22.2us |

Due esecuzioni indipendenti sono rientrate entro il 5% su ogni percentile.

Spendendo il 10% di un frame a 60fps (1667us): ~88 stringhe/frame sulla pipe,
~3333 sulla shared memory. In debug il divario è ancora più netto (37us contro
1.0us di p50) perché la shmem beneficia dell'ottimizzazione, la pipe è
dominata dalle syscall.

**Perché non conta.** `GSTranslator::Translate()` in
`unreal-translator/hook-dll/src/translator.cpp:46` cerca prima nella cache locale
del processo, e solo su miss chiama `IPC::SendTranslateRequest`. La cache è
persistita su disco tra le sessioni (`LoadCache`/`SaveCache`), e `source_gdi.cpp`
fa dedup per riga. Quindi 88 stringhe/frame non è il budget di rendering: è il
budget di stringhe **mai viste prima**, che dopo i primi secondi di gioco tende a
zero.

**La trappola.** Sembra una scelta di architettura da fare col cronometro — pipe
o shared memory. Non lo è: con una cache davanti, il trasporto è irrilevante
per la frequenza di frame, e vince quello che è finito, non quello che è
veloce. Vedi lo stato dei due sotto.

**Stato reale dei trasporti** (misurato il 21 agosto 2026):

| pipe / regione | lato Rust | lato client |
|---|---|---|
| pipe `GameStringerOverlay` | reale, `src-tauri/src/overlay_ipc.rs` | reale, `gs-hook/src/gs_overlay_ipc.cpp` — **sola scrittura**, fire-and-forget |
| pipe `GameStringerTranslator` | reale, `src-tauri/src/translator_pipe.rs` | compilato in gs-hook (`hook-dll/src/ipc.cpp`) ma **mai acceso**: solo il dllmain di unreal-translator chiama `IPC::Initialize()`, quello di gs-hook no |
| pipe `GameStringerUETranslator` | **stub**: `start_windows_pipe_server` dorme in un loop (`ue_translator/ipc_bridge.rs:130`) | reale, `unity-translator-dll/src/ipc_client.h` |
| shmem `GameStringer_TranslationBridge_v1` | reale, `translation_bridge/shared_memory_ipc.rs` | **TODO**: `QueryBackend` ritorna `null` (`plugins/GameStringer.Satellite/Plugin.cs`) |

Nessun percorso richiesta/risposta è completo su entrambi i lati. L'unica cosa
che funziona end-to-end è l'overlay, che è unidirezionale e non ha bisogno di
round trip.

**I due nomi di pipe non sono un disallineamento**, per quanto si somiglino: sono
due canali distinti, ciascuno col suo client. Verificato leggendo le stringhe
UTF-16 dentro le DLL precompilate che il repo spedisce:

| DLL | nome incorporato | iniettata da |
|---|---|---|
| `resources/gs-hook/{x64,x86}/gs-hook.dll` | `GameStringerOverlay` + `GameStringerTranslator` | `gs_hook_injector.rs` |
| `resources/unity-translator/unity_auto_translator.dll` | `GameStringerUETranslator` | `unity_injector.rs` |

```bash
python -c "import io;b=io.open('src-tauri/resources/gs-hook/x64/gs-hook.dll','rb').read();print([n for n in ['GameStringerTranslator','GameStringerUETranslator'] if n.encode('utf-16-le') in b])"
```

Quindi `unity_injector.rs` e la DLL Unity si accordano correttamente su
`GameStringerUETranslator`. **Rinominare l'una nell'altra scollegherebbe la DLL
Unity**, che è un binario precompilato nel repo: il nome va cambiato nell'header
C++ e la DLL ricompilata, non solo in Rust.

Il server Rust per `GameStringerTranslator` esiste da agosto 2026
(`src-tauri/src/translator_pipe.rs`): message mode, header di 12 byte
`{type, requestId, dataLength}` + payload UTF-16LE, hit → risposta immediata dal
dizionario del Translation Bridge, miss → nessuna risposta (la DLL ha il suo
timeout) e il testo entra nella coda drenata da `translation_bridge_drain_misses`.
Un solo dizionario per shared memory e pipe. Il wire format è dettato dal
binario C++ già spedito e verificato con un finto client nei test
(`cargo test --lib translator_pipe`). Il lato C++ è stato acceso lo stesso
giorno: `gs-hook/src/dllmain.cpp` ora chiama `IPC::Initialize()` +
`StartReceiveThread()`, e il percorso di miss in `Translate()` è
fire-and-forget (la risposta rientra in cache dal receive thread via
`SetTranslationArrivedCallback`), perché prima bloccava fino a 2s sul thread
che disegna.

### Una pipe letta e scritta insieme richiede `FILE_FLAG_OVERLAPPED`

Accendere l'IPC in gs-hook freezava il gioco al primo miss. Non era il
timeout di 2s: era che `ipc.cpp` apriva la pipe **senza**
`FILE_FLAG_OVERLAPPED`. Su un handle sincrono il kernel serializza le
operazioni sullo stesso file object, quindi col receive thread fermo dentro
`ReadFile` la `WriteFile` del render thread si accodava dietro la lettura —
e quella lettura poteva completarsi solo quando fosse arrivata la richiesta
che stava bloccando. Attesa circolare.

**Come è stato misurato.** Iniezione reale nella testapp GDI
(`gs-hook/testapp`), sonda `SendMessageTimeout(WM_NULL, 2000ms)` sulla
finestra per distinguere "lento" da "bloccato", e log su entrambi i lati:

| | UI responsiva | log DLL | lato server |
|---|---|---|---|
| handle sincrono | **False** | 3 righe (solo attivazione) | connessione, **0 richieste** |
| handle overlapped | True | cattura intatta | 3 hit tradotti + 2 miss in coda |

La cura: handle overlapped e un **thread di invio dedicato** con coda: il
thread di rendering tocca solo un mutex e una condvar, mai l'I/O. Lo
spegnimento va in ordine `StopReceiveThread()` (cancella le overlapped in
corso e fa join) **poi** `Shutdown()` (chiude l'handle): chiudere l'handle
mentre un thread attende su un `OVERLAPPED` è use-after-free.

**La trappola.** Il freeze sembrava ovviamente colpa del timeout di 2s nel
percorso di miss, ed era la pista sbagliata: quel timeout non scattava
nemmeno, perché la richiesta non partiva. Il metodo che ha risolto è stato
bisecare per esperimento invece che per lettura — DLL di giugno (cattura
OK), HEAD ricompilato (cattura OK), mie modifiche con server **spento**
(cattura OK), mie modifiche con server **acceso** (freeze). L'ultimo passo
isola il colpevole al ramo "IPC connessa" in tre minuti.

**La trappola.** Due nomi che differiscono di due lettere sembrano un refuso da
sistemare. Prima di allinearli, leggi cosa c'è dentro i binari: qui erano due
canali sani, e l'unico difetto vero era il server che manca a entrambi.

### Un dedup senza scadenza impedisce alla catena di accorgersi di aver imparato

Il drain loop imparava le stringhe e il gioco continuava a mostrarle in inglese.
Non era il loop: era il **dedup lato DLL**. `Translate()` tiene un insieme di
richieste in volo per non rispedire la stessa stringa a ogni draw call, e quel
set veniva svuotato solo dal callback di risposta. Ma sul miss il server tace di
proposito — la traduzione ancora non esiste — quindi la voce non usciva mai:
la stringa restava "in attesa" per sempre e la DLL non la richiedeva **mai più**,
nemmeno dopo che il drain loop l'aveva imparata.

La cura è un TTL (`kPendingTtlMs`, 10s in
`unreal-translator/hook-dll/src/translator.cpp`): sopra il giro del drain loop
lato app (~3s), sotto la pazienza umana. Scaduto, la stringa si può richiedere.

**Come è stato misurato.** Server di prova con un "provider" che prefissa `[IT]`
(`cargo run --example translator_pipe_server`), iniezione reale nella testapp
GDI, e si guarda la stessa stringa attraversare i tre stati:

```text
[DEBUG] translator IPC miss: "The dragon roars from the mountain."
IMPARATA → "The dragon roars from the mountain." = "[IT] The dragon roars..."
[DEBUG] translator IPC hit:  "The dragon roars from the mountain." -> "[IT] The dragon roars..."
```

Senza TTL la terza riga non compare mai, ed è l'unica che dimostra qualcosa.

**La trappola.** Un dedup e una cache si somigliano, ma la cache ha una chiave
che prima o poi viene riempita, il dedup no: se la condizione che lo svuota può
non verificarsi mai, serve una scadenza. Qui la condizione era "il server
risponde", e sul miss il server tace per progetto.

### ~~Su Unreal la catena runtime si ferma al pattern di `FText::ToString`~~ (SUPERATA)

> **Superata il 21/08/2026, stesso giorno.** Il pattern non era solo ambiguo:
> era **sbagliato** (vedi «unicità non è correttezza»), ed è stato sostituito da
> due firme ricavate da binari con i simboli. Su Unreal la catena oggi aggancia.
> La voce resta perché il *metodo* con cui il blocco è stato diagnosticato vale
> ancora, e perché la trappola in fondo — «connesso via IPC» sembra successo ed
> è metà catena — non è invecchiata di un giorno.

**Il fatto (allora).** Il trasporto funziona su un gioco vero — la DLL si connette al
server Rust e il gioco non ne risente — ma **non arriva testo**, perché la
sorgente L1 per Unreal si rifiuta di agganciare `FText::ToString` quando il
pattern di byte è ambiguo. Le sorgenti L2 (GDI) restano attive ma non vedono
nulla: UE disegna il testo via Slate/Direct3D, non con `ExtTextOutW`. L'anello
mancante non è l'IPC, è la risoluzione del simbolo.

**Misura.** Father's Day (UE, Steam), 21 agosto 2026, iniezione reale nel
processo `Fathers_Day-Win64-Shipping.exe` con il server di prova in ascolto:

```text
cargo run --example translator_pipe_server
gs-hook\build-x64\bin\Release\gs-injector.exe <pid> <path a gs-hook.dll>
```

Lato DLL (`%TEMP%\gs-hook.log`), quattro righe in tutto:

```text
[gs-hook] connesso a GameStringer via IPC
[gs-hook/UE] pattern FText::ToString ambiguo: 4 match, hook RIFIUTATO
             (aggancerebbe la funzione sbagliata)
[gs-hook] sorgente attiva: GDI (ExtTextOutW/DrawTextW) (livello 2)
[gs-hook] sorgente attiva: GDI/GetGlyphOutline (estrazione) (livello 2)
```

Lato server: `DLL connessa`, e **zero richieste**. Il gioco resta sano —
`SendMessageTimeout(WM_NULL, 3000ms)` risponde, 103 s di CPU, 608 MB — il che
conferma su un titolo vero la correzione dell'I/O overlapped (vedi la voce
sopra): quel bug congelava il processo all'istante.

**Nel codice.** `gs-hook/src/sources/source_unreal_ftext.cpp` (livello Engine,
il rifiuto è deliberato), `gs-hook/src/sources/source_gdi.cpp` (livello
Rasterization, il ripiego universale).

**La trappola.** «connesso a GameStringer via IPC» nel log sembra il segnale
che tutto funziona, ed è solo metà della catena: dice che il *trasporto* è
vivo, non che qualcuno gli stia parlando. Il numero che conta è quante
richieste arrivano al server — se è zero, il problema sta a monte dell'IPC, e
guardare la pipe non lo troverà mai.

**La risoluzione per simbolo non salva i build monolitici (21/08/2026).**
Un simbolo esportato sarebbe deterministico — o c'è ed è quello giusto, o non
c'è — ma richiede l'engine in DLL. Father's Day è un Shipping monolitico:

| | |
|---|---|
| export nell'exe | 312, **tutti** hint per driver (`NvOptimusEnablement`, `ags*`) |
| simboli UE | nessuno |
| PDB | dichiarato nell'header (`Fathers_Day-Win64-Shipping.pdb`), non spedito |
| DLL accanto all'exe | solo `turbojpeg.dll` |
| moduli interrogati a runtime | **142**, zero hit |

`ResolveFTextToStringBySymbol()` in `source_unreal_ftext.cpp` prova comunque
per primo (`?ToString@FText@@QEBAAEBVFString@@XZ`, cercato in tutti i moduli via
Toolhelp) e cade sul pattern quando non trova. Serve ai build non monolitici e
all'editor; sui giochi commerciali no. Il numero di moduli finisce nel log
apposta: senza, uno zero non distingue «guardato ovunque, non c'è» da «lo
snapshot è fallito e non ho guardato niente». Il controllo che lo conferma è
confrontarlo con `(Get-Process ...).Modules.Count` — qui 142 contro 142.

**I quattro candidati, misurati.** Non sono un pattern che sfarfalla: sono
quattro funzioni diverse con lo stesso prologo, che divergono al **byte 13**,
cioè dentro i 17 che la firma copre.

| # | RVA | dopo il prologo |
|---|---|---|
| 1 | `0x1CADD20` | `call [rax+0x28]`, ritorna `rax+0x68` |
| 2 | `0x1D04720` | `call [rax+0x48]`, ritorna `[rbx+0x60]` (int32) |
| 3 | `0x1D047B0` | identica a #2 ma `[rbx+0x64]` — accessori gemelli |
| 4 | `0x3074940` | `mov rcx,[rax+0x90]`, chiama via `r8` |

Allungare la firma per isolarne una significa ritararla sui quattro giochi dove
oggi è già unica, senza avere una verità di riferimento con cui dire *quale*
sia quella giusta: qui non ci sono simboli da confrontare. La strada promettente
non è una firma più lunga, è un **ancoraggio a un riferimento di stringa**
(trovare un dato noto in `.rdata` e risalire al codice che lo usa), che non
dipende da come il compilatore ha disposto i byte del prologo.

**Corollario sul fallback a runtime.** Agganciare il fallback al vicolo cieco
«Unreal senza `.locres`» (PR #87) è giusto in linea di principio, ma finché
il pattern di `FText::ToString` resta ambiguo **su UE il runtime non ha testo
da tradurre**: proporrebbe una strada che non porta ancora da nessuna parte.
Per RPG_RT e i giochi GDI la sorgente funziona ed è stata vista funzionare;
per UE no. Prima di considerare chiusa quella strada, va reso non ambiguo il
pattern (o sostituito con una risoluzione per simbolo).

### Il pattern UE5 di `FText::ToString` era sbagliato: unicità non è correttezza

**Il fatto.** La firma usata per agganciare `FText::ToString` sui giochi Unreal
non descriveva quella funzione. Dove faceva «1 match unico» — e quindi dove il
codice si fidava e installava l'hook — avrebbe agganciato **una funzione
qualsiasi**. Il caso «ambiguo» di Father's Day, che veniva rifiutato, era il
meno pericoloso dei due.

**Come è stato smascherato.** Serviva una verità di riferimento, e c'era senza
saperlo: un'installazione **UE 5.8** in `C:\Program Files\Epic Games`, con 566
DLL dell'engine. Lì i simboli esistono, quindi si può chiedere *quale* funzione
sia quella giusta invece di indovinarlo:

```bash
# in UnrealEditor-Core.dll: 7632 export, fra cui
#   ?ToString@FText@@QEBAAEBVFString@@XZ  →  RVA 0x3EFA60
```

I byte a quell'indirizzo:

```text
40 53              push rbx
48 83 EC 30        sub  rsp, 0x30
48 8B D9           mov  rbx, rcx
E8 F2 EE FE FF     call <rebuild>        ← una CALL
48 8B 0B           mov  rcx, [rbx]       ← carica TextData
48 85 C9           test rcx, rcx
```

Il pattern in uso era
`40 53 48 83 EC ?? 48 8B D9 48 85 C9 74 ?? 48 8B 01`, cioè si aspettava
`test rcx,rcx` **subito** dopo `mov rbx,rcx`, poi `mov rax,[rcx]` seguito da una
chiamata attraverso `rax`: una **dispatch virtuale su `this`**. `FText` non è
polimorfico — non ha vtable — quindi quella forma non può essere il suo
`ToString` in nessuna versione UE5. La conferma numerica chiude il discorso:
il pattern compare **0 volte** in tutta `UnrealEditor-Core.dll`, che quella
funzione la contiene di sicuro.

**Numeri sui 18 Shipping installati.** Il vecchio pattern fa 1-4 match ovunque
(1 su The Skin Stapler, Greed Stays Home, Beyond Hanwell, Cooking Simulator VR,
Oneirophobia; 4 su Father's Day, Maestro, Subside). Una firma ricavata *dal
simbolo* di UE 5.8 fa 6 match sulla DLL stessa e **0** su tutti i 18 giochi:
il prologo cambia fra versioni UE, quindi una firma va ricavata **e** validata
sulla versione di quel gioco, non trasportata.

**Nel codice.** La costante è ora
`UE::Patterns::FText_ToString_UE5_CONFUTATO` (rinominata apposta: chi prova a
usarla non compila e legge il perché), e `source_unreal_ftext.cpp` non fa più
pattern-scan — resta la sola risoluzione per simbolo, che serve ai build non
monolitici. Sui giochi commerciali la sorgente ora fallisce con un messaggio
esplicito e si scende a GDI.

**La trappola.** «Un solo match» sembra la prova che il pattern è quello giusto,
e non lo è: misura l'**ambiguità**, non la **correttezza**. Le due cose si
separano solo con una verità di riferimento, e una verità di riferimento serve
averla — un binario con i simboli della stessa famiglia. Senza, si può
verificare che una firma non peschi troppo, mai che peschi la cosa giusta.
Questo pattern era nel repo dal commit iniziale con la nota «(esempio)», ed è
sopravvissuto a una revisione che ne misurò l'unicità sui giochi reali senza
poterne misurare la correttezza.

**Il metodo, per la prossima volta.** Installare l'engine UE della versione del
gioco, risolvere il simbolo nella sua `UnrealEditor-Core.dll`, leggere i byte
lì, ricavare la firma da quelli, e solo allora contarla sul gioco. Lo strumento
per contare esiste già: `scripts/ue-validate-ftext-pattern.js --exe <path> --dump`.

### La firma giusta di `FText::ToString` si ricava da un binario Shipping col PDB

**Il fatto.** UE spedisce, dentro l'installazione dell'engine,
`Engine/Binaries/Win64/UnrealGame-Win64-Shipping.exe` **con il suo PDB**
(150 MB). È Shipping e monolitico come i giochi commerciali, quindi il codice
generato è della stessa famiglia — a differenza di `UnrealEditor-Core.dll`, che
è Development. È lì che si va a leggere com'è fatta davvero la funzione.

**Come.** DbgHelp (`SymLoadModuleEx` + `SymEnumSymbols` con maschera
`FText::ToString`) la risolve a **RVA 0x1302480** su UE 5.8. I byte:

```text
40 53              push rbx
48 83 EC 20        sub  rsp, 0x20
48 8B D9           mov  rbx, rcx
E8 A2 D0 00 00     call <rebuild>            ← rel32, wildcard
48 8B 0B           mov  rcx, [rbx]           ← TextData
48 8B 01           mov  rax, [rcx]           ← vtable
48 83 C4 20        add  rsp, 0x20
5B                 pop  rbx
48 FF 60 28        jmp  [rax+0x28]           ← tail-call GetDisplayString
```

Ventinove byte, e la **tail-call finale** è ciò che li rende specifici. Firma:

```text
40 53 48 83 EC ?? 48 8B D9 E8 ?? ?? ?? ?? 48 8B 0B 48 8B 01 48 83 C4 ?? 5B 48 FF 60 ??
```

Wildcard sull'immediato di `sub`/`add`, sul `rel32` della `call` e sullo slot
della vtable — che cambia per gioco: 0x28 sul riferimento, 0x10 su Father's Day,
0x20 su The Skin Stapler.

**Misura.** 1 match esatto su **14 giochi su 15** (UE 5.5, 5.6, 5.8), unica e
all'indirizzo giusto anche sul riferimento. Verificata all'inizio di funzione
(preceduta da padding `CC`) su The Skin Stapler (UE 5.6, RVA 0x1269100) e
Father's Day (RVA 0xDD3FC0). Il conteggio che convince più di tutti lo dà
`scripts/ue-validate-ftext-pattern.js`: **397 chiamanti** su The Skin Stapler,
contro gli 1-4 dei candidati della vecchia firma, che lo script stesso bollava
«pochi per FText::ToString».

**Prova sul campo (Father's Day, 21/08/2026).** Iniezione reale con il server di
prova in ascolto:

```text
[gs-hook/UE] hook FText::ToString installato (pattern)
[gs-hook] sorgente attiva: Unreal/FText (livello 1)
```

e lato server il testo vero del menu del gioco:
`LANGUAGE SELECTION`, `English`, `Russian`, `Exit game`, `Yes`, `True`, `False`.
Gioco responsivo, 119 s di CPU, nessun crash.

**La trappola.** Non era la versione UE la variabile che contava, era la
**configurazione di build**. Una firma ricavata dalla `UnrealEditor-Core.dll`
(Development) fa 0 match su tutti i 18 Shipping installati; quella ricavata dal
binario Shipping ne fa 1 quasi ovunque, attraversando tre versioni UE. Cercare
«la stessa versione dell'engine» era la pista sbagliata: serviva la stessa
*configurazione*.

**Un controllo che ha smascherato un errore mio.** Due script indipendenti
davano risultati opposti sullo stesso file — 1 match contro 0. Avevo scompattato
l'header di sezione PE nell'ordine sbagliato (`SizeOfRawData` e
`PointerToRawData` sono in quell'ordine, non l'inverso) e leggevo dall'offset
sbagliato: sembrava «la firma non c'è», era lo script rotto. Quando due misure
della stessa cosa non concordano, prima di scegliere quale credere si cerca il
bug in entrambe.

**Un altro controllo, sul gioco.** The Skin Stapler moriva all'iniezione e stavo
per attribuirlo all'hook. Avviato **senza** iniettare, esce da solo lo stesso:
vuole Steam. Prima di dare la colpa al proprio codice, si prova il caso base.

### La traduzione rientra nel gioco: sostituzione in-place e crescita del buffer

**Il fatto.** `FText::ToString` restituisce un riferimento alla `FString` interna
di UE: sovrascriverla traduce il testo davvero, a schermo. Se la traduzione non
entra in `ArrayMax` si fa crescere il buffer con **`FMemory::Realloc`** — non con
`malloc` o `new`, perché a liberare quel puntatore sarà UE col proprio
allocatore, e un allocatore diverso corrompe l'heap alla prima free.

**Il margine di UE non è affidabile.** Misurato su Father's Day:

| stringa | ArrayNum | ArrayMax | margine |
|---|---|---|---|
| `English` | 8 | 8 | **nessuno** |
| `Russian` | 8 | 8 | **nessuno** |
| `Exit game` | 10 | 16 | 6 slot |

Due casi su tre hanno `ArrayMax == ArrayNum`. Contare sullo slack di UE non
funziona: l'italiano è mediamente più lungo dell'inglese, e senza `Realloc` una
buona parte delle traduzioni verrebbe scartata in silenzio.

**La firma di `FMemory::Realloc`.** Ricavata col metodo della voce precedente —
`UnrealGame-Win64-Shipping.exe` di UE 5.8, simbolo a RVA 0x12D29F0:

```text
48 89 5C 24 08 48 89 74 24 10 57 48 83 EC 20 48 8B F1 41 8B D8 48 8B 0D ?? ?? ?? ?? 48 8B FA 48 85 C9 75 ??
```

Il prologo iniziale da solo sarebbe generico — è quello che rese inutilizzabile
la firma UE4.27 — ma `mov rsi,rcx / mov ebx,r8d / mov rcx,[rip+GMalloc]`
discrimina. **1 match esatto su tutti e 15** gli Shipping installati, unica e
all'indirizzo giusto sul riferimento, verificata a inizio funzione su The Skin
Stapler (0x123A3A0) e Father's Day (0xD94DD0).

**Prova sul campo.** Cache pre-seedata con traduzioni deliberatamente più lunghe
del buffer, iniezione reale in Father's Day:

```text
SUBST(grow): English   -> Inglese (lingua lunga)             [len=22 ArrayNum=8  ArrayMax=8]
SUBST:       Russian   -> Russo                              [len=5  ArrayNum=8  ArrayMax=8]
SUBST(grow): Exit game -> Esci dal gioco e torna al desktop   [len=33 ArrayNum=10 ArrayMax=16]
```

22 caratteri in un buffer da 8 e 33 in uno da 16: entrambi cresciuti. Soak di
90 s campionato ogni 15: UI sempre responsiva, RAM stabile a ~350 MB, handle
fermi a ~1535. Nessun segno di heap corrotto.

**La trappola, e perché il primo tentativo sembrava un crash.** Con la cache
pre-seedata il gioco moriva e non compariva nessuna riga `SUBST`: sembrava che
la sostituzione lo uccidesse. Erano due cose diverse, entrambe da verificare
prima di concludere. (1) Il gioco esce da solo anche **senza** iniezione, a
volte: il caso base va sempre provato. (2) La cache non veniva letta affatto —
il messaggio «cache pre-seedata» lo stampa il dllmain perché la env var è
impostata, **non** perché il caricamento sia riuscito. Il magic del formato GSTC
va scritto come u32 little-endian `0x47535443`, che su disco dà i byte `CTSG`;
scrivendo `GSTC` il file viene rifiutato in silenzio. L'indizio era nel dump di
`gs-hook/testapp/test-cache.gstc`, che comincia proprio con `CTSG`.

**Il vero limite rimasto è un altro.** Su UE la stessa stringa raramente passa
due volte da `ToString`: la display string resta in cache dentro l'`FTextData`.
Il percorso fire-and-forget — che chiede la traduzione al primo avvistamento e
la usa dal secondo — quindi **non scatta**. Perché la traduzione compaia serve
che sia già nella cache locale della DLL quando il testo viene convertito: cioè
il dizionario va pre-caricato (`GS_HOOK_CACHE`, o la cache persistita da una
sessione precedente). È il motivo per cui in queste prove è stata usata una
cache seminata, e va risolto prima di poter promettere traduzione "al primo
avvio".

### Su Unreal il dizionario va consegnato PRIMA dell'iniezione, non durante

**Il fatto.** Su UE la stessa stringa passa da `FText::ToString` **una volta
sola**: la display string resta in cache dentro l'`FTextData`. Il percorso
fire-and-forget della DLL — chiedi la traduzione al primo avvistamento, usala
dal secondo — quindi non scatta mai, e il testo resta in lingua originale per
quanto bene funzionino pipe, dizionario e sostituzione. La traduzione deve
essere già nella cache locale **quando il testo viene convertito**.

**La cura.** GameStringer scrive la coppia di lingue attiva in
`%APPDATA%\GameStringer\gs-hook-cache.gstc` prima di lanciare l'injector
(`preload_dictionary()` in `commands/gs_hook_injector.rs`), e la DLL cerca quel
percorso all'avvio quando `GS_HOOK_CACHE` non è impostata
(`gs-hook/src/dllmain.cpp`).

**Perché un percorso convenuto e non una env var.** Una variabile d'ambiente
non si può impostare in un processo **già avviato**, e l'iniezione avviene per
definizione su un gioco in esecuzione. `GS_HOOK_CACHE` resta come override
esplicito per i test senza backend.

**Prova sul campo (Father's Day, 21/08/2026).** Senza `GS_HOOK_CACHE`, con il
solo file nel percorso convenuto:

```text
[gs-hook] dizionario pre-caricato: 7 voci da …\GameStringer\gs-hook-cache.gstc
[gs-hook/UE] hook FText::ToString installato (pattern)
[gs-hook/UE] SUBST:       LANGUAGE SELECTION -> SELEZIONE LINGUA  [len=16 ArrayNum=19 ArrayMax=24]
[gs-hook/UE] SUBST:       English            -> Inglese
[gs-hook/UE] SUBST:       Russian            -> Russo
[gs-hook/UE] SUBST(grow): Exit game          -> Esci dal gioco e torna al desktop
```

Quattro sostituzioni al **primo** avvistamento, una delle quali ha fatto
crescere il buffer. È la catena completa: dizionario → file → DLL → schermo.

**Il formato ha una trappola già costata tempo.** Il magic GSTC va scritto come
u32 little-endian `0x47535443`, che sul disco dà i byte **`CTSG`**. Scriverlo
come `GSTC` fa rifiutare il file **in silenzio** da `cache.cpp`: nessun errore,
cache vuota, gioco in inglese e niente che lo segnali. `export_gstc()` ha un
test che asserisce proprio i byte `CTSG` sul disco. E `len` conta **unità
UTF-16**, non caratteri Unicode: il C++ legge `len * sizeof(wchar_t)` byte.

**Il log ora dice il numero, non solo il percorso.** Prima stampava «cache
pre-seedata» per il solo fatto che un percorso fosse impostato — anche con file
assente o malformato. Diceva che era andata bene mentre la cache era vuota, ed è
esattamente come quella trappola è riuscita a nascondersi. Ora stampa quante
voci ha davvero caricato.

**Da sapere.** All'uscita del gioco `ShutdownTranslator()` **riscrive** quel
file con la cache locale (pre-caricato + imparato durante la partita). È
persistenza gratuita fra sessioni, ma il file è uno solo per coppia di lingue:
due giochi diversi si sovrascrivono a vicenda. Innocuo finché le traduzioni sono
testo→testo, da rivedere se serviranno dizionari per-gioco.

### Quando manca la verità di riferimento, il conteggio dei chiamanti la sostituisce

**Il fatto.** `FText::ToString` esiste anche nei build dove la firma validata fa
0 match: cambia il **codegen**, non la funzione. Su ProjectAIDA (il gioco AILA)
il compilatore ha **inlinato `Rebuild`** come chiamata virtuale invece di
emettere un `call rel32`, e il prologo non combacia più.

**Il problema del metodo.** Qui non c'è un binario con simboli da cui leggere i
byte: ProjectAIDA si dichiara `UE5-CL-0`, build custom, e nessuna installazione
UE corrisponde. Ricavare una firma «perché la forma sembra giusta» è esattamente
l'errore che ha prodotto la firma confutata.

**Cosa la sostituisce: i chiamanti.** Il nucleo semantico non cambia mai —
carica TextData da `[this]`, carica la vtable, **tail-call** a
`GetDisplayString`. Cercando quel nucleo (`48 8B 0B 48 8B 01`) seguito
dall'epilogo con tail-jmp (`48 83 C4 ?? 5B 48 FF 60 ??`) restano quattro
candidati; a separarli è quanto vengono chiamati:

| RVA | lunghezza | chiamanti diretti |
|---|---|---|
| **0x12847F0** | 41 byte | **429** |
| 0x12848F0 | 65 byte | 1 |
| 0x1284A80 | 65 byte | 1 |
| 0x36095A0 | 73 byte | 1 |

429 contro 1. E il numero è coerente con i ~397 della `ToString` **validata sui
simboli** su The Skin Stapler: una funzione chiamata centinaia di volte che
carica TextData e fa tail-call a uno slot di vtable non può essere altro.
Il solo nucleo, senza la coda, compare **602 volte**: non discrimina niente.

**La firma.** Identica alla principale salvo il prologo:

```text
40 53 48 83 EC ?? 48 8B D9 48 8B 09 48 8B 01 FF 50 ?? 48 8B C8 E8 ?? ?? ?? ?? 48 8B 0B 48 8B 01 48 83 C4 ?? 5B 48 FF 60 ??
```

`mov rcx,[rcx]` invece di `call <rebuild>`, poi la chiamata virtuale che è la
`Rebuild` espansa. **1 match su ProjectAIDA e 0 sugli altri 14**: è
complementare alla firma principale, che fa 0 proprio lì. Insieme coprono
**15 giochi su 15**.

**Nel codice.** `source_unreal_ftext.cpp` ora prova le firme **in ordine** e si
ferma alla prima univoca; un'ambiguità su una non ferma la ricerca, perché
sull'altra quel binario può essere univoco. Il log dice **con quale firma** ha
agganciato — serve a sapere, quando un gioco nuovo non funziona, se il problema
è una firma da estendere o una da aggiungere.

**Prova sul campo (AILA, 21/08/2026).** Iniezione reale:

```text
[gs-hook/UE] FText::ToString trovato con la firma "UE5 rebuild inline"
[gs-hook/UE] hook FText::ToString installato
[gs-hook/UE] FMemory::Realloc risolto
[gs-hook] sorgente attiva: Unreal/FText (livello 1)
```

Gioco vivo, nessuna regressione su The Skin Stapler e Father's Day, che
continuano ad agganciare con la firma principale.

**Una correzione allo strumento.** `ue-validate-ftext-pattern.js` giudicava
l'effetto a runtime guardando **una sola** firma, e su ProjectAIDA stampava
«fallback GDI» mentre la DLL aggancia. Affermava un esito che non aveva
misurato — lo stesso difetto che quello script esiste per smascherare. Ora
considera tutte le firme provate, nell'ordine in cui la DLL le prova, e dice
quale ha agganciato.

### Windows Defender mette in quarantena l'injector a 32 bit

**Il fatto.** `gs-injector.exe` **x86** viene rilevato da Microsoft Defender come
`Program:Win32/Contebrew.A!ml` e messo in quarantena. La versione **x64 non è mai
stata segnalata**. L'injector a 32 bit serve solo a iniettare in giochi a 32 bit,
cioè RPG Maker classico, RPG_RT e le vecchie VN: esattamente il caso di punta
della traduzione a runtime.

**Misura (21/08/2026, macchina con Defender di serie, protezione realtime
attiva).** Tre rilevamenti, tutti x86, nessuno x64:

```text
20:50:38  x86  Program:Win32/Contebrew.A!ml  …\GameStringer\resources\gs-hook\x86\gs-injector.exe
21:29:34  x86  Program:Win32/Contebrew.A!ml  …\gs-hook\build-x86\bin\Release\gs-injector.exe
21:31:57  x86  Program:Win32/Contebrew.A!ml  (copia in %TEMP%)
```

Rilevabile con `Get-MpThreatDetection`. Al terzo tentativo il blocco è esplicito:
«Impossibile eseguire il programma: il file contiene un virus o software
potenzialmente indesiderato».

**Il modo in cui fallisce è la parte peggiore.** La **prima** iniezione riesce —
alle 20:50:38 il test end-to-end su Yume Nikki ha funzionato davvero: log
scritto, sorgenti GDI attive, overlay aperto — e Defender rimuove il file
**subito dopo**. La seconda volta l'utente trova il componente sparito, senza
niente che colleghi le due cose. Nel mezzo, `Test-Path` sull'injector risponde
`True` e un istante dopo l'esecuzione dice «non riconosciuto come programma
eseguibile»: due misure contraddittorie sullo stesso file a secondi di distanza,
ed è la quarantena che agisce fra l'una e l'altra.

**Perché succede.** L'injector fa `OpenProcess` + `VirtualAllocEx` +
`WriteProcessMemory` + `CreateRemoteThread`: è la firma comportamentale del
malware da manuale, in un eseguibile non firmato di 11 KB. `!ml` indica
un'euristica di machine learning, e la categoria `Program:` significa
«indesiderato», non malware conclamato — ma l'effetto pratico è identico.

**Nel codice.** `gs-hook/injector/` (sorgente), `src-tauri/resources/gs-hook/x86/`
(spedito), usato da `commands/gs_hook_injector.rs`. L'helper esterno esiste
perché il backend Tauri è x64 e non può iniettare in un processo a 32 bit da
solo (vedi l'intestazione di quel file).

**Le strade, in ordine di quanto risolvono.**

1. **Firmare `gs-injector.exe`** con un certificato di code signing: risolve per
   tutti gli utenti, non solo per chi sa aggiungere un'esclusione.
2. **Ridurre la firma comportamentale**: meno API di injection in sequenza
   ravvicinata, nessuna stringa sospetta, metadati di versione presenti. Abbassa
   il punteggio euristico senza cambiare cosa fa il programma.
3. **Esclusione in Defender**: sblocca subito, ma è una scelta di sicurezza che
   deve fare l'utente consapevolmente — non un ripiego da suggerire in un
   messaggio d'errore.

**Cosa è stato fatto, e cosa ha risolto davvero (21/08/2026).**

La strada 2 — la meno promettente sulla carta — **è bastata**. Aggiungendo
`gs-hook/injector/injector.rc` (CompanyName, FileDescription, ProductName,
OriginalFilename, versione, e un Comments che dice a cosa serve il programma) e
ricompilando, la stessa macchina con lo stesso Defender **non mette più in
quarantena l'injector x86**:

```text
Start-MpScan -ScanType CustomScan -ScanPath ...\x86\gs-injector.exe
  file ancora presente: True
  esecuzione: «uso: gs-injector.exe <pid> <percorso-dll>»   -> parte
  Get-MpThreatDetection negli ultimi 10 minuti: nessuno
```

Prima erano tre rilevamenti su tre tentativi. **Non una riga di comportamento è
cambiata**: stesse API, stessa sequenza, stessa dimensione. È cambiato solo il
fatto che il binario dichiara chi è. Questo dice quanto peso ha, nel punteggio
euristico, l'anonimato di un eseguibile.

La strada 1 resta la cura definitiva ed è **pronta ma non applicata**:
`build-all.ps1` accetta `-SignThumbprint` (o `$env:GS_SIGN_THUMBPRINT`), firma con
`signtool` marca temporale inclusa, e **riverifica la firma dopo averla apposta**
— perché `signtool sign` può uscire 0 e lasciare una firma che non convalida.
Senza thumbprint la firma viene saltata con un avviso e il build prosegue.

**Un certificato auto-generato qui non serve a niente.** Non porta attendibilità
né reputazione: si otterrebbe un binario firmato messo in quarantena esattamente
come prima. Serve un certificato vero — EV se si vuole reputazione immediata, OV
se si accetta di costruirsela nel tempo. Su questa macchina non ce n'è nessuno
(`Get-ChildItem Cert:\CurrentUser\My, Cert:\LocalMachine\My -CodeSigningCert`
non restituisce nulla), quindi il percorso di firma è scritto e non è provato:
va esercitato la prima volta che un certificato esiste davvero.

**La trappola.** «L'iniezione ha funzionato» non vuol dire «l'iniezione
funzionerà». Qui ha funzionato **una volta sola**, e il fallimento successivo non
somiglia a un problema di antivirus: somiglia a un file mancante. Chiunque
diagnostichi un'iniezione che smette di funzionare dovrebbe guardare
`Get-MpThreatDetection` prima del proprio codice.

### La cattura GDI si attiva su Yume Nikki (ma non ha ancora catturato niente)

**Il fatto (21/08/2026, sera).** Con l'injector che Defender non tocca più, il
hook entra in **Yume Nikki** (RPG_RT, RPG Maker 2003, 32 bit) e **le sorgenti GDI
si attivano davvero** — è la prima volta su un gioco commerciale, dopo che su
Unreal non erano mai state esercitate perché UE disegna via Slate/Direct3D:

```text
[gs-hook] sorgente attiva: GDI (ExtTextOutW/DrawTextW) (livello 2)
[gs-hook] sorgente attiva: GDI/GetGlyphOutline (estrazione) (livello 2)
```

**Quello che ancora manca: nessuna riga catturata.** Zero `OVERLAY:`, zero
`SUBST:`. Il hook si installa ~3 s dopo l'iniezione, quando la schermata del
titolo è **già disegnata**, e RPG_RT ridisegna solo quando qualcosa cambia:
finché non succede niente a schermo, non c'è nessuna `ExtTextOutW` da
intercettare. Serve far avanzare il gioco fino a un dialogo. Il tentativo di
farlo alla cieca ha chiuso il gioco: nel menu del titolo giapponese la sequenza
di tasti è finita su «しゅうりょう» (Esci).

**Perché alla cieca.** Due ostacoli sommati, entrambi da mettere in conto domani:

- RPG_RT **parte minimizzato e fuori schermo** (rect a Y=1290 su un monitor alto
  960). Va ripristinato a mano: `ShowWindow(SW_RESTORE)` + `MoveWindow` +
  `SetForegroundWindow`.
- Gli screenshot di computer-use **escludono la finestra del gioco**: il permesso
  concesso è la voce Steam `steam://rungameid/650700`, ma il processo che gira è
  `RPG_RT.exe` e non combacia. Il desktop si vede attraverso la finestra come se
  non ci fosse. I tasti vanno mandati con `keybd_event` (livello input, lo vede
  anche DirectInput), ma senza vedere lo schermo si naviga a memoria.

**Quattro strumenti che hanno mentito, in una sera sola.** Vale più questo
elenco della scoperta:

1. **«Nessun log» letto troppo presto.** `MainThread` fa `Sleep(3000)` e poi
   tenta la pipe, che scade con calma: le prime righe compaiono ~8 s dopo
   l'iniezione. Guardare a 3 s dice «la DLL non è partita» ed è falso. Due volte.
2. **Due log, due destinazioni.** Il core scrive `gs_translator.log` accanto alla
   DLL; `gs-hook` scrive in **`%TEMP%\gs-hook.log`** (`gs_log.h`, override con
   `GS_HOOK_LOG`). Il primo conteneva solo un `[WARN]` della pipe, e sembrava che
   il hook fosse morto lì: tutto il resto era nell'altro file.
3. **Rinominare la DLL non prova che non sia caricata.** Su Windows una DLL in
   uso **si rinomina benissimo** — è *cancellarla* che fallisce. Il mio «test
   decisivo» ha concluso l'esatto contrario del vero.
4. **I moduli di un processo a 32 bit non si enumerano da 64 bit.**
   `Process.Modules`, `tasklist /m`, e perfino `SysWOW64\tasklist.exe` mostrano
   solo lo strato `wow64*.dll`: 7 moduli per un'app GUI viva. Non è una prova di
   assenza, è uno strumento che non guarda lì.

**Da fare, in ordine.** (a) Ripristinare la finestra e **vederla** — o dando il
permesso al processo giusto, o leggendo lo schermo altrimenti. (b) Arrivare a un
dialogo (nuova partita → la stanza iniziale → interagire). (c) Verificare che
compaiano righe `OVERLAY:` con testo giapponese coalescito. (d) Solo dopo, il
dizionario: la cache è a **0 voci**, quindi anche catturando, `translated`
sarebbe uguale all'originale.

**Un buco latente nell'injector, trovato guardando altro.** Il successo si
deduce da `WaitForSingleObject(thread, 15000)` + `GetExitCodeThread`: se il
thread remoto non finisse entro 15 s, l'exit code sarebbe `STILL_ACTIVE` (259) —
non zero, quindi **scambiato per un HMODULE valido** e riportato come «DLL
caricata». Non è successo (l'iniezione è istantanea), ma il caso c'è: `259` va
trattato come fallimento. **Fatto** (PR #99): ora si controlla l'esito di
`WaitForSingleObject` e un thread non terminato ritorna il codice 8, senza
liberare la memoria remota — che il `LoadLibraryW` appeso sta ancora leggendo.
### La cattura schermo non usa xcap, e prende le coordinate invece della finestra

**Come e' nata la domanda (22/08/2026).** Serviva una schermata vera di Yume
Nikki per misurare i backend VLM. Ne ho catturate diverse e sembravano nere, da
cui la conclusione: «la superficie DirectDraw di RPG_RT non si cattura coi
metodi GDI». **Era sbagliata due volte**, e il modo in cui lo era vale piu'
della domanda di partenza. La risposta vera e' in fondo, sotto «Come e' finita»:
`PrintWindow` cattura RPG_RT benissimo.

**Primo fatto: xcap non esiste in questo progetto.**
`docs/piano-vlm-contesto-visivo.md` dice che «il comando Rust screen_capture.rs
(xcap) copre gia' Windows/Linux/macOS». Falso: `xcap` compare **zero volte** sia
in `src-tauri/Cargo.toml` sia in `Cargo.lock`.

**Secondo fatto: ci sono due moduli con lo stesso nome, e quello collegato al
frontend e' uno stub.**

| Modulo | Stato |
|---|---|
| `src-tauri/src/commands/screen_capture.rs` | **stub integrale**: `capture_screen` → `Err`, `capture_window` → `Err`, `get_windows` → `[]`, `get_monitors` → un 1920×1080 inventato, `check_screen_capture_available` → `false` |
| `src-tauri/src/ocr_translator/screen_capture.rs` | reale: `BitBlt` + `SRCCOPY` dal DC **dello schermo**, alle coordinate della finestra |

`lib/ocr/screen-capture.ts:87` invoca `capture_screen`, cioe' **lo stub**: quel
percorso fallisce sempre e ripiega su `getDisplayMedia` del browser. Il percorso
Rust vivo e' l'altro, usato da `capture_screen_region`.

**Terzo fatto, quello che conta: la cattura e' delle COORDINATE, non della
finestra.** `BitBlt` dal DC dello schermo copia quello che e' composito in quel
rettangolo — compreso qualunque finestra ci stia sopra. Misurato: mentre cercavo
di catturare Yume Nikki ho catturato **un video di YouTube dentro Brave**. La
prova non e' l'immagine, e' `WindowFromPoint`:

```text
il pixel (630,460) appartiene a PID 13760 (brave)   — gioco: PID 15224
finestra del gioco secondo GetWindowRect: (300,200)-(960,720)
```

Il gioco *diceva* di essere li'. I pixel erano di un altro processo.

**E la finestra non si porta sopra a comando.** `SetForegroundWindow` fallisce
(Windows non lascia rubare il primo piano), e `SetWindowPos(HWND_TOPMOST)` non
basta contro un browser a schermo intero. Il primitivo giusto sarebbe
`capture_window`, che mira alla finestra invece che all'area — ed e' quello che
ritorna `Err("Window capture not available")`.

**Perche' e' grave per il prodotto.** Una cattura dipendente dall'occlusione fa
tradurre il testo dell'applicazione sbagliata **senza nessun segnale**: una
notifica, un overlay, un browser davanti, e l'OCR legge quelli. Non c'e' errore,
non c'e' log: ci sono pixel plausibili e una traduzione di qualcos'altro. Prima
di investire sul contesto visivo (VLM) conviene sistemare questo, che sta a
monte: un VLM alimentato dai pixel sbagliati risponde benissimo alla domanda
sbagliata.

**La trappola, a due strati.** Una cattura che restituisce pixel non e' una
cattura di cio' che hai chiesto. Ho concluso dai contenuti dell'immagine («e'
nera, quindi DirectDraw non si cattura») quando la domanda vera era *di chi sono
questi pixel*. Il controllo che chiude la questione costa una riga —
`WindowFromPoint` sul punto che stai per copiare — e va fatto **prima** di
interpretare l'immagine.

Ma il secondo strato e' peggiore: anche dopo aver scoperto che i pixel erano di
Brave, ho continuato a credere alla spiegazione DirectDraw, e l'ho **scritta nel
codice** come commento. Una spiegazione sbagliata committata e' peggio di
nessuna spiegazione: sembra conoscenza acquisita e qualcuno ci costruisce sopra.
A smontarla e' bastato enumerare l'albero delle finestre del processo — una cosa
che avrei potuto fare all'inizio, e che nessuna delle immagini catturate avrebbe
mai potuto dirmi.

**Come e' finita (stessa sera, PR #102).** Enumerando le finestre del processo
con titoli e classi corretti, RPG_RT ne espone **due di primo livello con lo
STESSO titolo**:

```text
TApplication      client 0x0     <- fantasma di Delphi/VCL
TFormLcfGameMain  client 644x484 <- il gioco
```

`list_windows` le restituiva entrambe, e la ricerca per titolo poteva risolvere
sul fantasma. Quella cattura non fallisce: restituisce un riquadro vuoto — il
«nero» da cui era partita tutta la storia.

Puntando alla finestra vera, **`PrintWindow` con `PW_RENDERFULLCONTENT` rende la
schermata del titolo per intero**: logo, `ver. 0.10a`, il menu New Game / Dream
Diary / Quit, la firma di KIKIYAMA. Leggibile, pronta per l'OCR. In numeri:
12,1% di pixel accesi sulla finestra vera contro 6,6% sul fantasma, e quel 6,6%
era **tutta barra del titolo**, cioe' la cornice che `PrintWindow` disegna
sempre anche quando il contenuto manca.

Quindi **DirectDraw non c'entrava niente**, e le superfici accelerate non erano
il problema. La cura e' in due punti: `list_windows` scarta le finestre senza
area client (ogni app Delphi ne ha una, non e' una stranezza di un gioco), e
`capture_window` chiede alla finestra di disegnarsi invece di copiare
dallo schermo.


### Il hook GDI aggancia le funzioni Unicode, e RPG_RT chiama solo quelle ANSI

**Il fatto (22/08/2026).** Con il gioco portato fino a un testo vero — Yume
Nikki, stanza di Madotsuki, «Adjusting Sound Levels / Please Wait...» a schermo —
il hook GDI ha catturato **zero righe**. Non un problema di tempi, di cache o di
schermata sbagliata: le due sorgenti risultano attive nel log e non vengono
chiamate mai.

**Perche', misurato sulla tabella degli import di `RPG_RT.exe`:**

```text
ExtTextOutA          PRESENTE      ExtTextOutW          assente
TextOutA             PRESENTE      TextOutW             assente
DrawTextA            PRESENTE      DrawTextW            assente
CreateFontIndirectA  PRESENTE      CreateFontIndirectW  assente
GetGlyphOutlineA/W   assenti entrambe
```

`gs-hook/src/sources/source_gdi.cpp` aggancia **`ExtTextOutW`** e **`DrawTextW`**;
`source_gdi_glyph.cpp` aggancia `GetGlyphOutline`. Il gioco non chiama nessuna
delle tre. Il hook e' installato su funzioni che questo processo non usa.

**E le A non passano dalle W.** E' l'assunzione che rende l'errore invisibile:
in `gdi32.dll` `ExtTextOutA` e `ExtTextOutW` sono implementazioni **separate**,
che scendono entrambe al kernel senza passare l'una per l'altra. Agganciare solo
la W non intercetta un'applicazione ANSI, mai, in nessun caso.

**Non e' un caso particolare di un gioco.** RPG_RT e' un binario Delphi
pre-Unicode: vale per **tutta** la famiglia RPG Maker 2000/2003 — cioe'
esattamente i giochi per cui la sorgente GDI di livello 2 esiste, visto che i
titoli Unreal e Unity non passano da GDI.

**Un dubbio sul commento nel codice.** `source_gdi.cpp` dice: «Scoperta sul
campo (Ib, RPG Maker 2000): RPG_RT disegna i dialoghi via ExtTextOutW in modo
INCREMENTALE». Ma **Ib gira sullo stesso RPG_RT**, quindi anche li' dovrebbero
essere chiamate ANSI. O la misura su Ib riguardava un motore diverso, o la W
c'e' finita per analogia invece che per misura. Prima di costruirci sopra, va
riverificata con la tabella degli import di quel gioco.

**La cura.** Agganciare anche `ExtTextOutA` / `TextOutA` / `DrawTextA` e
convertire la stringa in ingresso con la codepage giusta — che per i giochi
giapponesi non e' quella di sistema ma quella implicata dal charset del font nel
DC (Shift-JIS). La conversione e' la parte delicata: interpretare byte Shift-JIS
come ANSI occidentale produce testo plausibile e sbagliato, cioe' il tipo di
errore che questo documento esiste per evitare.

**La trappola.** «La sorgente e' attiva» non vuol dire «la sorgente vede
qualcosa». Il log stampa `sorgente attiva: GDI (ExtTextOutW/DrawTextW)` perche'
`MH_CreateHook` e' riuscito — cioe' perche' le funzioni **esistono in gdi32**,
non perche' il gioco le chiami. Un hook installato su una funzione mai invocata
e' indistinguibile, nel log, da un hook che funziona e non ha ancora visto
testo. La domanda che scioglie il dubbio non si fa a runtime: si fa sul file,
guardando cosa il binario importa davvero.
### Il testo di RPG Maker 2000/2003 non passa da GDI — dimostrato, non dedotto

**Cosa e' stato aggiunto.** Il hook GDI ora aggancia anche le varianti **ANSI**
(`ExtTextOutA`, `TextOutA`, `DrawTextA`), convertendo i byte con la codepage
implicata dal **charset del font nel DC** e non con quella di sistema: un gioco
giapponese disegna Shift-JIS, e leggerlo come CP1252 darebbe testo plausibile e
sbagliato. E' stata aggiunta anche una **diagnostica di esercizio**: le prime 24
chiamate viste, con porta d'ingresso e testo grezzo, **prima di ogni filtro**.

**Cosa dice la misura.** Yume Nikki portato in partita (menu del titolo, New
Game, stanza di Madotsuki, interazioni): **zero chiamate**, né W né A, né
ExtTextOut né TextOut né DrawText.

**Il controllo positivo, che e' la parte che rende quello zero una prova.** La
stessa DLL iniettata in `charmap.exe`:

```text
[gs-hook/GDI] #0 DrawTextW "Carattere selezionato:"
[gs-hook/GDI] OVERLAY: Carattere selezionato:
[gs-hook/GDI] #1 DrawTextW "U+0021: Exclamation Mark"
[gs-hook/GDI] OVERLAY: U+0021: Exclamation Mark
```

Hook, diagnostica, coalescer e inoltro all'overlay **funzionano tutti**. E' la
prima volta che la catena GDI si dimostra completa da capo a fondo. Quindi il
silenzio su RPG_RT non e' uno strumento rotto: e' il gioco che non chiama.

**Conseguenza pratica.** Per RPG Maker 2000/2003 la traduzione a runtime via GDI
e' una **strada chiusa**. La strada giusta per quei giochi e' quella sui file —
`.ldb`/`.lmu`, gia' supportata (il rilevamento e' arrivato con la PR #95). Le
varianti ANSI restano comunque utili: valgono per qualunque altro binario
pre-Unicode che il testo lo disegni davvero con GDI.

**Cosa NON e' stato misurato.** *Come* RPG_RT disegni il testo. Gli import
mostrano `BitBlt` e `StretchBlt`, il che e' compatibile con un font bitmap
blittato dalla grafica System — ma e' un'inferenza, non una misura, e va
verificata prima di costruirci sopra.

**La trappola.** Il silenzio non e' una prova finche' non hai un controllo
positivo. Un log vuoto vuol dire «il gioco non chiama» oppure «il mio strumento
non funziona», e le due cose sono indistinguibili dall'interno. Costa poco
separarle — un'applicazione di cui conosci gia' la risposta — e senza quel passo
avrei scritto «RPG Maker non usa GDI» avendo in mano soltanto un hook rotto.

### RPG Maker compone il fotogramma in memoria e lo presenta con una sola StretchBlt

**La domanda.** Appurato che RPG Maker 2000/2003 non chiama nessuna funzione di
testo GDI, restava da capire **come** disegni. L'ipotesi era un font bitmap
blittato glifo per glifo: in quel caso il rettangolo sorgente identificherebbe
il carattere, e da li' si risalirebbe al testo.

**La misura (22/08/2026, Yume Nikki in partita, `GS_HOOK_DIAG_BLIT=1`).**
Quattrocento blit registrati. **Tutti uguali:**

```text
[gs-hook/BLIT] #0 StretchBlt src=E3011337 (0,0) 320x240 -> (0,0)
[gs-hook/BLIT] #1 StretchBlt src=BB0113C8 (0,0) 320x240 -> (0,0)
[gs-hook/BLIT] #2 StretchBlt src=ED011337 (0,0) 320x240 -> (0,0)
...
[gs-hook/BLIT] ... 1000 blit finora
```

Distribuzione: **400 su 400 sono `StretchBlt` di 320x240 dall'origine
all'origine**. Zero `BitBlt`. Zero blit piccoli. Le DC sorgente si alternano fra
due famiglie (`…1337` e `…13C8`): doppio buffer.

**Cosa vuol dire.** Il motore disegna **tutto** — tile, sprite, finestre di
dialogo, testo — dentro una propria bitmap in memoria, scrivendo i pixel
direttamente, **senza una sola chiamata di disegno GDI**. Poi presenta il
fotogramma finito con una StretchBlt per frame.

**Prima conseguenza: l'intercettazione del testo a runtime e' impossibile per
questa famiglia di motori.** Non «difficile»: impossibile per questa via. Il
testo non esiste mai come testo in nessuna chiamata di sistema — ne' come
stringa, ne' come glifo. Per RPG Maker 2000/2003 la traduzione va fatta **sui
file** (`.ldb`/`.lmu`), ed e' la strada che il progetto ha gia'.

**Seconda conseguenza, e qui c'e' un guadagno.** Quella StretchBlt e' un punto
di aggancio **ideale per la cattura**: una volta per fotogramma passa il
fotogramma COMPLETO, gia' composto, 320x240, dentro il processo. Confrontata con
la cattura dallo schermo:

| | dallo schermo | alla StretchBlt |
|---|---|---|
| finestra coperta | prende i pixel di chi copre | indifferente |
| overlay/notifiche | finiscono nel fotogramma | non esistono |
| ridimensionamento | scala della finestra | risoluzione nativa 320x240 |
| sincronia | asincrona, prende quel che c'e' | esattamente un fotogramma |

Per i giochi che presentano cosi', questo aggira **tutto** il problema della
cattura per coordinate — non lo mitiga, lo elimina. Vale la pena tenerlo a mente
per il percorso OCR/VLM.

**La trappola.** Il primo filtro guardava solo i blit con sorgente piccola
(<= 32 px), perche' «i glifi sono piccoli». Ha prodotto **zero righe**, e zero
righe li' non distingue «nessun glifo» da «nessuna chiamata»: sono due risposte
opposte e il filtro le rendeva identiche. Tolto il filtro, lo stesso identico
esperimento ha prodotto 400 dati. **Un filtro che non produce risultati risponde
a una domanda diversa da quella che hai fatto** — prima si guarda se la funzione
viene chiamata, solo dopo si sceglie cosa tenere.

### La cattura al present: il fotogramma preso dove il gioco lo consegna

**Cos'e'.** `GS_HOOK_FRAME_DUMP=<prefisso>` fa salvare al hook i primi
fotogrammi come `.bmp`, presi **dentro l'hook sul blit di present** — quello con
cui il gioco consegna il frame finito alla finestra. Si riconosce da
`WindowFromDC(destinazione)`, non dalle dimensioni: 320x240 e' di questo gioco,
mentre «la destinazione e' una finestra» vale per qualunque motore che presenti
con un blit.

**La prova che i pixel non vengono dallo schermo.** Non basta catturare e vedere
il gioco: se la finestra e' in primo piano, anche la cattura dallo schermo
darebbe la stessa immagine, e le due ipotesi restano indistinguibili. Serve una
condizione in cui lo schermo NON puo' avere quei pixel.

Primo tentativo: coprire la finestra con un'altra. Fallito due volte — il gioco
si riprende il primo piano, e lo script l'ha detto («il gioco NON e coperto, il
test non prova niente») invece di spacciare per riuscito un test che non lo era.

Secondo tentativo, decisivo: **spostare la finestra fuori dallo schermo**.

```text
schermo virtuale: 2293x960 da (0,0)
finestra a (2343,100)-(3003,620)  interseca lo schermo: False
[gs-hook/FRAME] #0 320x240 -> ...fuori-0.bmp (ok)
[gs-hook/FRAME] #1 320x240 -> ...fuori-1.bmp (ok)
[gs-hook/FRAME] #2 320x240 -> ...fuori-2.bmp (ok)
```

I tre BMP contengono la schermata del titolo **completa e corretta**, mentre di
quella finestra non c'era **un solo pixel** sul monitor. Nessuna cattura dallo
schermo puo' produrre quel risultato.

**Cosa vale.** Confrontata con la cattura dallo schermo, su cui questo progetto
ha perso una serata:

| | dallo schermo | al present |
|---|---|---|
| finestra coperta | prende i pixel di chi copre | indifferente |
| finestra fuori schermo | impossibile | **misurato: funziona** |
| overlay, notifiche, cursore | finiscono nel fotogramma | non esistono ancora |
| risoluzione | quella della finestra, scalata | nativa, 320x240 |
| sincronia | «quello che c'era» | esattamente un fotogramma |

**Cosa NON fa, di proposito.** Non consegna i fotogrammi all'applicazione: salva
un numero limitato di file e si ferma. Quel ponte va costruito con **entrambi i
lati insieme** — questo progetto ha gia' collezionato IPC a meta', ed e' il
motivo per cui la catena in-game e' rimasta ferma tanto tempo. Qui si dimostra
il punto d'aggancio; il trasporto e' un passo successivo e deliberato.

**La trappola.** Un test che non riproduce la condizione da provare non prova
niente, per quanto il risultato sembri buono. Catturare un gioco in primo piano
e vedere il gioco e' compatibile con entrambe le spiegazioni. Il test vale solo
quando la spiegazione sbagliata e' **impossibile**: fuori dallo schermo, i pixel
dello schermo non ci sono, e resta una sola lettura.

### Il trasporto dei fotogrammi, con i due lati costruiti insieme

**Cos'e'.** `GS_HOOK_FRAME_SHARE=1` fa pubblicare a gs-hook l'ultimo fotogramma
in memoria condivisa (`Local\gs-hook-frame-<pid>`); il backend lo legge col
comando Tauri `read_game_frame(pid)`. Il contratto sta in
`gs-hook/include/gs_frame_share.h`, il lettore in
`src-tauri/src/commands/game_frame.rs`.

**Perche' memoria condivisa e non una pipe.** Un fotogramma va sempre
SOSTITUITO, mai accodato: al consumatore interessa l'ultimo, non la storia. Una
pipe accumulerebbe fotogrammi che nessuno vuole, e un lettore lento
riempirebbe il buffer bloccando il gioco. Un buffer che si sovrascrive non puo'
ingolfarsi: se il lettore e' lento salta dei fotogrammi, che e' il
comportamento giusto. Per lo stesso motivo **non c'e' un canale di richiesta**:
il thread di rendering del gioco non deve mai aspettare nessuno.

**Il ritmo.** Copiare 300 KB a 60 fotogrammi al secondo sono 18 MB/s di memcpy
dentro il rendering, per un OCR che ne usera' dieci. Si pubblica al massimo ogni
100 ms (`GS_HOOK_FRAME_MS`). Misurato: il contatore avanza di 8 in 400 ms, e
avanza di **2 per fotogramma** (vedi sotto), quindi 4 fotogrammi in 400 ms —
esattamente il ritmo dichiarato.

**Il contatore in stile seqlock.** Il produttore lo porta a dispari prima di
scrivere e a pari dopo; il lettore accetta la copia solo se il valore era pari
ed e' rimasto identico. Senza, si prende meta' fotogramma vecchio e meta' nuovo:
il risultato **sembra un'immagine**, quindi non si nota. Nessun lock, cosi' un
consumatore che muore non puo' bloccare il gioco — cosa che un mutex condiviso
farebbe.

**I due lati nascono insieme, ed e' il punto.** Questo repository ha gia'
collezionato IPC monchi — memoria condivisa senza lettore, pipe di richiesta
senza risposta — ed e' il motivo per cui la catena in-game e' rimasta ferma a
lungo. Qui il produttore C++, il lettore Rust, nove test e una prova a due
processi arrivano nello stesso cambiamento.

**Due difetti trovati SOLO dalla prova a due processi**, entrambi della stessa
famiglia: risultato plausibile, contenuto sbagliato. I nove test unitari
passavano in entrambi i casi.

1. **Il quarto byte non e' alpha.** Le DIB a 32 bit di GDI sono BGR**X**: quel
   byte resta a zero. Copiarlo come alpha dava un PNG **interamente
   trasparente**. La misura che l'ha inchiodato: `5180 pixel con RGB non nero,
   0 pixel con alpha non zero` — l'immagine era corretta e invisibile. E il
   test che avrebbe dovuto vederlo passava un alpha di 255 in ingresso, quindi
   **concordava col codice invece di verificarlo**. Ora passa zero, come fa GDI.
   Lo stesso difetto era in `capture_window` (PR #102), scritto poche ore prima:
   corretto anche li'.
2. **Le righe erano capovolte.** `GetDIBits` con altezza positiva le
   restituisce dal basso — il verso del BMP, sbagliato per tutto il resto. Il
   fotogramma arrivava specchiato in verticale. Ora il contratto dichiara
   **top-down**, il produttore chiede altezza negativa, e il BMP di diagnostica
   si adegua (il formato ammette altezze negative).

**La trappola.** «Il trasporto funziona» sembrava provato da tre segnali
concordi: sequenza che avanza, uscita 0, PNG di 16 KB. Erano tutti veri, e
l'immagine consegnata era un rettangolo vuoto. Un canale si verifica guardando
**cosa e' arrivato**, non se e' arrivato qualcosa — e conviene guardarlo con
occhi, non con un conteggio di byte.

### Il percorso OCR prende i fotogrammi dal gioco, e una env var che non poteva funzionare

**Cosa e' collegato.** `captureScreen` accetta ora `gameProcess`: se valorizzato,
il fotogramma arriva da dentro il gioco (`read_game_frame`) invece che dallo
schermo, e si ripiega sullo schermo — dicendolo — quando il gioco non pubblica.
Il motore live risolve il gioco da solo all'avvio con `list_publishing_games`,
che prova ad aprire `Local\gs-hook-frame-<pid>` per ogni processo vivo.

**Con due giochi non si sceglie.** `detectGameProcess` ritorna `null` sia con
zero candidati sia con due o piu': prendere il primo tradurrebbe in silenzio il
gioco sbagliato, che e' il difetto da cui e' nata tutta questa parte del codice.
Stessa regola gia' applicata ai titoli ambigui in `capture_window`.

**Il difetto trovato dopo aver scritto la funzione: una variabile d'ambiente
che l'applicazione non puo' impostare.** La pubblicazione era accesa da
`GS_HOOK_FRAME_SHARE=1`, letta dentro il processo del gioco. Ma l'iniezione
avviene in un processo **gia' avviato**, e in un processo avviato una variabile
d'ambiente non si puo' piu' impostare. Funzionava solo nelle prove da riga di
comando, dove il gioco lo lanciavo io con la variabile gia' pronta: la
funzione era irraggiungibile dal flusso vero, e ogni prova fatta fin li' lo
confermava senza mostrarlo.

Il progetto **aveva gia' incontrato e risolto lo stesso problema**: il
dizionario usa un percorso convenuto proprio per questo, e il commento che lo
spiega e' in `gs_hook_injector.rs` da settimane. Non l'ho letto prima di
ripetere l'errore. La cura e' la stessa: una sentinella,
`%APPDATA%\GameStringer\gs-hook-frame-share`, che il backend crea PRIMA di
iniettare (`inject_gs_hook(share_frames)`). La env var resta, ma solo per le
prove.

**Verificato senza env var**, che e' l'unico modo che conta:

```text
sentinella creata: ...\GameStringer\gs-hook-frame-share
[gs-hook/FRAME] pubblicazione attiva: Local\gs-hook-frame-18368 (320x240, 307264 byte)
letto 320x240 seq=148 -> sentinella.png (16162 byte PNG)
seq avanzata 148 -> 156: il gioco sta pubblicando
```

E il PNG e' la schermata del titolo, guardata — non dedotta dai contatori.

**Il percorso caldo, gia' che c'era.** Gli hook sui blit passano a ogni tile di
ogni fotogramma. Due sprechi tolti: il contatore della diagnostica non si
incrementa piu' quando la diagnostica e' spenta, e il freno temporale viene
PRIMA di `WindowFromDC` — nella stragrande maggioranza dei blit la risposta e'
«non ora», e va data con un confronto fra interi invece che con una chiamata di
sistema.

**La trappola.** Una funzione puo' essere corretta, compilata, provata e
irraggiungibile. Tutte le mie prove passavano perche' riproducevano una
condizione che l'applicazione non puo' creare — il gioco lanciato da me con la
variabile impostata. Provare una funzione nel modo in cui NON verra' usata non
la prova: prima di dire «funziona» conviene chiedersi chi, nel flusso vero,
mette quell'interruttore su acceso.

### A risoluzione nativa l'OCR non legge niente, e il preprocessore retro e' codice morto

**La domanda.** La catena consegna il fotogramma giusto. Ma consegnare
un'immagine non e' tradurre: l'OCR riesce a leggere il font bitmap di RPG Maker?

**Prima misura, sbagliata di percorso.** Ho scritto una sonda in Rust e ho
ottenuto una risposta incoraggiante — l'OCR di Windows legge 3-4 righe dal
fotogramma nativo, con errori sistematici (`NUME` per YUME, `PROOUCEO` per
PRODUCED). Poi mi sono accorto che **il loop live non usa quel motore**:
`lib/ocr/ocr-service.ts` chiama **Tesseract.js**. Avevo misurato una strada che
non e' quella percorsa.

**Seconda misura, con controllo positivo.** La prima versione della sonda
Tesseract dava zero righe sul fotogramma di gioco. Prima di concludere, l'ho
puntata su uno screenshot dell'applicazione, pieno di testo: **zero righe anche
li'**. Era la sonda a essere rotta — `tesseract.js` non popola righe e parole
senza `{ blocks: true }`. Corretta: 26 righe sullo screenshot. Solo allora la
misura sul gioco vale qualcosa.

**Il risultato, su Tesseract.js, cioe' sul motore vero:**

| ingrandimento | righe lette | testo |
|---|---|---|
| nessuno (320x240) | **0** | niente |
| x3 (960x720) | 8 | `Mew Game 3` (79), `PRODUCED EY KIKIMAMA` (49) |
| x6 (1920x1440) | 8 | **`New Game 3`** (65), `VUME ~~ MIKKI` (55) |

**A risoluzione nativa Tesseract non aggancia il font: zero righe.** Non e' una
questione di qualita', e' la differenza fra nessun testo e del testo. Il loop
live non ingrandiva: `captureAndTranslate` passava la cattura direttamente
all'OCR. Ora ingrandisce con un fattore INTERO e nearest-neighbour —
sull'interpolazione un font bitmap peggiora, non migliora — e **riporta in scala
i riquadri**, che tornano nello spazio ingrandito e altrimenti posizionerebbero
l'overlay a distanza multipla dal testo.

**E c'era gia' in casa la cura migliore, mai collegata.**
`src-tauri/src/ocr_translator/retro_preprocessor.rs` e' un preprocessore
completo per font pixelati — preset 8-bit/16-bit/DOS/PC-98, upscale, contrasto,
soglia, sharpen, rimozione del dithering, rilevamento automatico del tipo di
gioco. Ha `#![allow(dead_code)]` in cima e **zero chiamanti in tutto il
progetto**: un `grep` su Rust, TS e TSX trova solo la riga che lo dichiara
modulo. Sul fotogramma di Yume Nikki, con l'OCR di Windows, trova **4 righe
contro 3** e recupera `New Game` che le altre strade perdevano del tutto.

Stesso schema gia' visto stasera: `commands/screen_capture.rs` era uno stub, gli
IPC erano a meta', e qui un preprocessore finito aspetta un chiamante. Il
progetto ha piu' pezzi giusti scollegati che pezzi mancanti.

**La trappola, due volte nella stessa indagine.** La prima: misurare il motore
sbagliato e concludere sul percorso vero. La seconda: leggere «zero righe» come
un risultato invece che come un possibile difetto della sonda. Sono la stessa
trappola con due facce, e la separa una cosa sola — un controllo di cui conosci
gia' la risposta, fatto PRIMA di interpretare il numero.

### Il preprocessore retro NON va collegato: misurato sul motore giusto, peggiora

**La proposta sembrava ovvia.** `retro_preprocessor.rs` e' un preprocessore
completo per font pixelati, senza un solo chiamante. Sul fotogramma di Yume
Nikki, con l'OCR di Windows, trovava **4 righe contro 3** e recuperava
`New Game`: collegarlo pareva il passo successivo naturale.

**Sul motore vero l'esito si rovescia.** Il loop live usa Tesseract.js e scarta
le righe sotto confidenza **40** (`LiveTranslationConfig.minConfidence`).
Contando cio' che passa quel filtro, non le righe grezze:

| variante | righe totali | **passano il filtro** |
|---|---|---|
| grezzo 320x240 | 1 | **0** |
| x6 nearest | 8 | **6** |
| preprocessore retro (preset 8-bit) | 9 | **2** |

Il preprocessore ne trova **di piu'** e ne fa passare **un terzo**: le sue righe
escono con confidenze 19-34, sotto la soglia. Contare le righe grezze diceva
«meglio»; contare quelle utilizzabili dice «tre volte peggio».

**Non e' colpa del preset.** Provate otto preparazioni sullo stesso fotogramma,
misurando sempre le righe sopra soglia:

```text
 6 passano /  8 tot  x6 nearest
 6 passano /  8 tot  x6 + negato
 4 passano /  6 tot  x6 + grigi
 4 passano /  6 tot  x6 + grigi + normalizza
 4 passano /  6 tot  x6 + grigi + negato
 4 passano /  9 tot  x6 + grigi + soglia 64
 4 passano /  9 tot  x6 + grigi + soglia 64 + neg
 1 passano /  5 tot  x6 + grigi + soglia 128
```

**Il semplice ingrandimento vince su tutto.** Grigi, normalizzazione,
negazione e soglia sono tutte pari o peggio, e la soglia a 128 — quella che il
preset 8-bit sceglie, dopo aver correttamente rilevato `Bit8` — e' la peggiore
in assoluto. Su un font gia' ad alto contrasto, binarizzare toglie informazione
invece di pulirla.

**Decisione: non si collega.** Il modulo resta dov'e', con questa misura scritta
in testa cosi' che nessuno debba rifarla per scoprire la stessa cosa. Non e'
codice sbagliato — e' codice pensato per DOS/PC-98 a bassissima palette, dato a
un motore diverso su un gioco diverso.

**Limite dichiarato.** La misura e' su UNA schermata (il titolo di Yume Nikki:
fondo nero, testo chiaro) e UN motore. Una finestra di dialogo, o un gioco con
testo scuro su fondo chiaro, potrebbe rovesciare di nuovo l'esito. Quello che
NON cambia e' il metodo: contare le righe che superano il filtro vero, non
quelle che l'OCR emette.

**La trappola.** Un preprocessore che «trova piu' testo» puo' peggiorare il
risultato, se il testo in piu' arriva sotto la soglia che qualcun altro
applica a valle. La metrica giusta non e' quella della funzione che stai
guardando: e' quella dell'ultimo anello che decide. E l'avevo gia' quasi
sbagliata una volta, misurando il motore OCR che il loop non usa.

### La prova dentro l'app: dove arriva, e dove si ferma

**Cosa e' stato verificato sul sistema vero**, con l'applicazione in esecuzione
(dev build) e Yume Nikki agganciato:

- il gioco pubblica: `[gs-hook/BLIT] hook blit installati (diag=0 dump=0
  condivisione=1)` e `pubblicazione attiva: Local\gs-hook-frame-26552`;
- il backend lo trova da solo: `list_publishing_games` restituisce **un solo**
  candidato, `RPG_RT.exe`, che e' esattamente cio' che `detectGameProcess`
  userebbe;
- l'applicazione si avvia, serve le sue pagine e apre la finestra.

**Dove si e' fermata: il profilo chiede una password.** Per arrivare alla pagina
di traduzione live bisogna autenticarsi su un profilo, e una password non si
inserisce per conto dell'utente. Il giro completo — avvia traduzione →
fotogramma dal gioco → OCR → traduzione → overlay — resta **non percorso**, e va
detto invece di darlo per riuscito perche' tutti i pezzi funzionano
singolarmente.

Chiunque provi ad automatizzare un test end-to-end dell'app trovera' lo stesso
cancello: e' la prima cosa da risolvere (un profilo di prova senza password, o
un percorso di avvio che lo salti in modalita' test).

**Una tecnica che e' servita e conviene ricordare.** Gli screenshot di
computer-use **escludono le finestre non concesse**, e il permesso si aggancia
al percorso dell'eseguibile: la build di sviluppo (`target/debug`) non combacia
con quella installata, quindi l'app risultava invisibile — desktop attraverso la
finestra, esattamente come era successo col gioco.

La soluzione e' arrivata dal lavoro di oggi: `capture-window-probe`, che usa il
nostro `capture_window`, **non passa dallo schermo** e quindi non e' soggetto a
quel filtro. Ha catturato l'applicazione senza problemi. Uno strumento nato per
i giochi si e' rivelato il modo per vedere la nostra stessa applicazione quando
il livello screenshot la nasconde.

**La trappola.** «Tutti i pezzi funzionano» non e' «la catena funziona». Qui
ogni anello e' verificato singolarmente e il giro completo non l'ha ancora fatto
nessuno: l'unico modo di sapere se regge e' percorrerlo, e finche' non e' stato
percorso va scritto cosi'.

### Windows OCR: la lingua sorgente, il ripiego per scrittura e il panic di `block_on`

**Il fatto.** Fino alla Fase 0 l'OCR Rust di Windows ignorava la lingua sorgente:
il motore nasceva sempre da `OcrEngine::TryCreateFromUserProfileLanguages()`, il
parametro di `recognize_text_async` si chiamava `_language` e nessuno lo leggeva
(`recognize_text` lo scriveva nel `log::debug!` e lo passava avanti), quindi si
otteneva il riconoscitore del profilo Windows qualunque lingua si scegliesse. E
ogni riga usciva con `confidence: 0.9` scritto a mano, perché Windows OCR una
confidenza per riga non la fornisce: il cursore «confidenza minima» di
`/ocr-translator` (30–90%, default 50%) non scartava mai niente, e il badge di
`/live-ocr` avrebbe mostrato 90% su qualunque testo, se quella pagina avesse mai
ricevuto una risposta (vedi il panic più sotto). Ora:

- il motore si crea per la lingua chiesta: `Language::CreateLanguage` →
  `OcrEngine::IsLanguageSupported` → `OcrEngine::TryCreateFromLanguage`.
  `"auto"` (o vuoto) resta sulle lingue del profilo, che è l'unico automatico
  che Windows OCR offre;
- se il riconoscitore esatto manca, si ripiega sul primo riconoscitore
  installato con la **stessa scrittura** (`Language.Script`, quattro lettere).
  Le scritture indeterminate (`Z…`: `Zyyy`, `Zzzz`, `Zxxx`) non combaciano con
  niente;
- se manca anche quello, l'errore è onesto: comincia col marcatore
  `OCR_LANGUAGE_NOT_INSTALLED` e dice di installare il language pack con il
  riconoscimento ottico dei caratteri. `start_ocr_translator` lo verifica
  **prima** di accendere il loop, perché dentro `run_ocr_loop` un errore
  finisce solo in `log::warn!` e la pagina resterebbe «avviata» e muta;
- `confidence` è sparito da `DetectedText` e `OcrTextResult`, e
  `min_confidence` da `OcrConfig`.

**Misura (01/10/2026, questa macchina: Windows 11, unico riconoscitore OCR
installato `it-IT`).** Le lingue si interrogano da Windows PowerShell 5.1
(`powershell.exe`), che sa caricare i tipi WinRT:

```powershell
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime]
[Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | % { "$($_.LanguageTag) $($_.Script)" }
foreach ($t in 'en','en-US','it','ja','zh','zh-Hans','ko','ru') {
  $l = [Windows.Globalization.Language]::new($t)
  "$t supportata=$([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($l)) scrittura=$($l.Script)"
}
```

`AvailableRecognizerLanguages` restituisce solo `it-IT Latn`. Il resto, con
accanto cosa ne fa `create_engine` (letto dal codice, non eseguito in Rust):

| richiesta | `IsLanguageSupported` | scrittura | `create_engine` |
|---|---|---|---|
| `it` | True | `Latn` | motore `it-IT` |
| `en`, `en-US` | **False** | `Latn` | ripiego su `it-IT` |
| `ru` | False | `Cyrl` | errore language pack |
| `ja` | False | `Jpan` | errore language pack |
| `ko` | False | `Kore` | errore language pack |
| `zh-Hans` | False | `Hans` | errore language pack |
| `zh` | False | **`Zyyy`** | errore, senza nemmeno tentare il ripiego |

Che il riconoscitore italiano legga l'inglese è stato provato, non dedotto: un
PNG sintetico (Segoe UI 28, nero su bianco, 900x160) con due righe inglesi, dato
a `RecognizeAsync` del motore `it-IT` dalla stessa PowerShell (sonda non
committata: `System.Drawing` per il disegno, `BitmapDecoder` per la
`SoftwareBitmap`):

```text
richiesta: en  IsLanguageSupported=False  script=Latn
riconoscitore usato: it-IT
  riga: The quick brown foxjumps over the lazy dog
  riga: New Game Load Game Options Quit
```

Due righe su due, un solo difetto (`foxjumps`, uno spazio perso). È testo di
sistema pulito, non un fotogramma di gioco: dice che il ripiego ha senso, non
quanto legga un font bitmap.

**Il panic di `block_on`.** Prima `recognize_text` costruiva un runtime Tokio
(`new_current_thread()`) e ci faceva `block_on` sull'`.await` di
`RecognizeAsync`. Dal loop di `/ocr-translator` funzionava, perché
`run_ocr_loop` gira in un `std::thread::spawn`, fuori da ogni runtime. Ma
`ocr_recognize` è un comando Tauri `async` e chiamava `recognize_text`
direttamente, cioè da un thread del runtime di Tauri; e `ocr_recognize_png`,
quello che invoca `/live-ocr` (`components/tools/live-ocr-overlay.tsx`), passa da
`ocr_recognize`. Lì Tokio va in panic con «Cannot start a runtime from within a
runtime» (`tokio/src/runtime/context/runtime.rs`): la chiamata moriva invece di
restituire un risultato o un errore. Ora l'attesa è `IAsyncOperation::get()` di
`windows-future`, che blocca il thread su un evento Win32 senza nessun runtime
(`windows-future-0.2.1/src/get.rs` e `waiter.rs`: `CreateEventW`, poi
`WaitForSingleObject`), e `ocr_recognize` chiama `recognize_text`
dentro `tauri::async_runtime::spawn_blocking`, così ad aspettare non è un thread
del runtime async.

**Nel codice.**

- `src-tauri/src/ocr_translator/ocr_engine.rs` — `create_engine()`,
  `engine_with_same_script()`, `check_language()`, `recognize_text()`; costante
  `OCR_LANGUAGE_NOT_INSTALLED`.
- `src-tauri/src/ocr_translator/mod.rs` — `start_ocr_translator` chiama
  `ocr_engine::check_language` prima di partire; `ocr_recognize` usa
  `spawn_blocking`.
- `src-tauri/Cargo.toml` — feature `"Globalization"` del crate `windows` 0.61:
  senza, `windows::Globalization::Language` non esiste e `ocr_engine.rs` non
  compila.
- `lib/ocr-overlay-payload.ts` — lo stesso marcatore e `isOcrLanguageMissing()`,
  con cui `app/ocr-translator/page.tsx` e `components/tools/live-ocr-overlay.tsx`
  mostrano l'indicazione tradotta. `live-ocr-overlay.tsx` passa `zh-Hans` al
  posto di `zh`, proprio per la scrittura indeterminata.

**Le trappole.**

1. **Un parametro col trattino basso è il compilatore che te lo dice.**
   `_language` era una promessa della firma che il corpo non manteneva: la UI
   faceva scegliere la lingua, la funzione la buttava. Nessun errore, solo un
   riconoscitore diverso da quello chiesto.
2. **Una costante al posto di una misura fa sembrare vivo un filtro.** 0.9 è
   ≥ di ogni valore che il cursore permetteva: il cursore si muoveva, la soglia
   non scartava mai niente, e il 90% era un numero inventato. Se il motore non
   fornisce un dato, il dato non si mostra.
3. **`IsLanguageSupported("en") == False` non vuol dire «l'inglese non si
   legge».** Conta la scrittura, non il tag. Ma il ripiego vale solo per una
   scrittura vera: `zh` da solo è `Zyyy`, e farlo combaciare con qualcosa
   vorrebbe dire leggere il cinese con un riconoscitore a caso.
4. **La stessa funzione era giusta da un chiamante e rotta dall'altro.**
   `block_on` da un `std::thread` funziona, da un comando `async` va in panic.
   Provarla dal loop di `/ocr-translator` non avrebbe mai mostrato il difetto di
   `/live-ocr`: una funzione bloccante si prova da **ogni** contesto che la
   chiama.

---

## Scelta del metodo: il pianificatore di String it

**Stato all'11/11/2026: il piano ordina, blocca e guida la cascata
nativo → runtime → OCR. Non ancora provato su giochi veri.**

Prima la scelta era una catena di `if` sul nome del motore dentro
`startAutoTranslate` (`components/game-detail-client.tsx`), con il motore
ricalcolato 11 volte e l'anti-cheat mai controllato prima di installare
BepInEx.

Ora c'è un comando Rust, `plan_translation` (`src-tauri/src/commands/translation_plan.rs`),
che per un gioco installato restituisce:

- il motore e **da dove lo sappiamo**: `files` (marcatori nella cartella,
  fiducia 90), `hint` (nome/PCGamingWiki, 50), `none` (0);
- l'anti-cheat trovato nella cartella, se c'è;
- i metodi **in ordine**: quello nativo del motore, poi `runtime-hook`, per
  ultimo `ocr-overlay`, che c'è sempre.

Regole che il piano applica (coperte da test in fondo al file Rust):

- con un anti-cheat ogni metodo che inietta (`unity-xunity`, `runtime-hook`)
  ha `blocked_by` e non va eseguito; i metodi statici e l'OCR restano;
- RPG Maker dipende dalla variante letta dal disco: MV/MZ → `rpgmaker-json`,
  XP/VX/Ace → `generic-workflow`, 2000/2003 → nessun metodo statico;
- Godot, Wolf RPG, Bethesda, CRI e Telltale sono metodi `page`: rinviano allo
  strumento dedicato, non sono ancora automatici;
- Unity con tabelle di localizzazione: `unity-loc-tables` (statico, vedi la
  voce «Il metodo statico dentro String it») viene prima di `unity-xunity`.

Nel frontend (`lib/string-it/plan.ts`): `resolveEngine` è l'unico punto che
decide il motore per tutti i rami; il ramo Unity e `tryRuntimeFallback` si
fermano se il piano blocca l'iniezione; sotto il pulsante compare il piano.

**Cascata (11/11/2026).** Quando il metodo nativo non scrive nulla si chiama
`tryRuntimeFallback`, che ora segue il piano: prova `runtime-hook` (la regola
`planRuntimeFallback` riceve finalmente `antiCheatBlocked`) e, se il runtime
non va — bloccato, DLL assente, gioco chiuso, iniezione fallita — propone il
metodo che il piano mette dopo (`methodAfterRuntime`), oggi l'OCR con un
pulsante «Apri OCR». Anche i rami Unity e RPG Maker MV/MZ, che prima si
fermavano all'errore, ora entrano nella cascata. Verificato solo con test
della regola: **non provato su giochi veri**.

**Cosa manca.** L'OCR si propone, non parte da solo (serve il gioco a
schermo). Il piano non ha ancora un secondo metodo statico per nessun motore,
e non sonda quante stringhe troverebbe ogni metodo: su Unity non sa preferire
le tabelle di localizzazione a XUnity. I rami di `startAutoTranslate` restano
`if` in sequenza: portare un metodo nuovo nel piano richiede ancora un ramo
scritto a mano.

### «Apri OCR» partiva in giapponese (10/12/2026)

**Il fatto.** Su DREAD FLATS (Unreal, inglese) la cascata arrivava all'OCR, ma
la pagina non partiva. Il link di `offerMethodAfterRuntime` passava `game`,
`tgt` e `autostart`, non `src`, e `/ocr-translator` ripiega su `ja`. Su questa
macchina Windows ha un solo riconoscitore OCR, `it-IT`
(`AvailableRecognizerLanguages`, rimisurato oggi), quindi
`start_ocr_translator` si fermava su `OCR_LANGUAGE_NOT_INSTALLED`. Con `en`
invece ripiega su `it-IT`, che ha la stessa scrittura e legge l'inglese (vedi
la voce su Windows OCR). Il pulsante del ramo Unreal «nessun .locres» era peggio:
passava solo `gamePath`, un parametro che la pagina non legge.

**Nel codice.** `ocrSourceLang` e `ocrTranslatorHref` in `lib/string-it/plan.ts`:
la lingua viene dalle lingue del gioco (file + store). L'inglese vince, poi
giapponese, coreano e cinese; il ripiego è l'inglese, mai il giapponese. Lo
usano entrambi i pulsanti. Il ramo RPG Maker classico tiene `src=ja` apposta.

**Misurato (10/12/2026).** La pagina cerca la finestra del gioco per titolo
(`list_capture_windows`), ma DREAD FLATS aperto ha il titolo «凶寓» (processo
`project_A-Win64-Shipping`, classe `UnrealWindow`): nessun combaciamento, quindi
si vedeva «Avvia … poi premi Play» a gioco aperto. Ripiego in
`app/ocr-translator/page.tsx`: se il titolo non combacia e c'è una sola finestra
di classe `UnrealWindow`, è quella. Alla prova seguente la finestra è stata
agganciata (HWND 3083432), ma ogni cattura dava «Failed to get window rect»:
il gioco era ripartito con un'altra finestra (HWND 199852) e il ciclo OCR
restava sull'HWND morto. Ora `run_ocr_loop` ricorda la classe della finestra e,
se l'HWND sparisce, passa all'unica finestra visibile della stessa classe.
Non ancora provato con l'OCR vivo.

### gs-hook iniettato nel lanciatore Unreal, non nel gioco (11/12/2026)

String it su DREAD FLATS ha iniettato gs-hook in `DREAD FLATS.exe` (PID 764),
che è solo il lanciatore: il gioco vero è il figlio
`project_A-Win64-Shipping.exe` (PID 15760, padre 764). Il runtime-hook quindi
non poteva vedere nessun testo. `find_process_by_name` in `gs_hook_injector.rs`
ora, trovato il processo, preferisce un figlio `*-Shipping.exe` se c'è. Vale
anche per `gs_hook_status` e `game_frame`.

**Riprovato il 12/12/2026 (10:40, build dev).** Gioco avviato da Steam:
`DREAD FLATS.exe` PID 33452 → figlio `project_A-Win64-Shipping.exe` PID 34704.
String it → «Traduzione a runtime attiva». Moduli caricati: `gs-hook.dll` sta
nel 34704, non nel 33452. `%TEMP%\gs-hook.log` lo conferma: nel processo
Shipping l'hook trova `FText::ToString` con la firma «UE5 Shipping» (nessun
simbolo in 132 moduli: build monolitico), installa l'hook e risolve
`FMemory::Realloc` → sorgente attiva **Unreal/FText (livello 1)**. Nel
lanciatore, ieri, c'erano solo le sorgenti GDI. Ancora da vedere: il menu
principale resta in inglese (dizionario pre-caricato con 0 voci); serve
navigare nel gioco e misurare se le FText arrivano a GameStringer e tornano
tradotte.

**Traduzione a schermo, stessa sessione (10:50).** Il log del terminale dev
conferma «Trovato PID: 34704» e «Overlay gs-hook creato» (la pagina
`/gs-overlay` fa girare il drain). Aperto Options, atteso 25 s, uscito e
rientrato: **menu e opzioni restano in inglese**. In `%TEMP%\gs-hook.log` ci
sono 801 righe `SUBST`, e sono **tutte** il contatore FPS
(`134.3 fps -> 134,3 fotogrammi al secondo`), che a schermo non si vede
nemmeno. La catena hook → app → Ollama → sostituzione con `Realloc` quindi
funziona, ma:

1. Le etichette di menu/opzioni di questo gioco non passano da
   `FText::ToString` (UMG le disegna dal testo già in cache; alcune voci, es.
   le lingue, sembrano texture). L'hook FText da solo non le vede: per questo
   gioco serve un'altra sorgente (Slate draw / glyph) o l'OCR.
2. Ogni valore del contatore è una stringa nuova: **537 valori distinti
   tradotti uno per uno** in pochi minuti. Stringhe che cambiano solo nei
   numeri vanno tradotte come modello (numeri come segnaposto) o saltate,
   altrimenti un HUD con FPS/timer tiene il modello locale occupato a vuoto.

**Fatto il punto 2 (10:57).** Il drain (`lib/translation-bridge-drain.ts`) ora
riduce ogni testo a un modello (`134.3 fps` → `{0} fps`), manda al modello
solo il modello e riempie i numeri in locale; i valori composti non
consumano il tetto di sessione, e i testi senza lettere non si traducono.
Per misurarlo è servito svuotare il dizionario `en_it` (spostato in
`bridge-dictionaries\en_it.fps-junk-2026-12-12.bak`): il codice vecchio aveva
già imparato ~2000 valori FPS e si era fermato al tetto di 2000 alle 10:49.
Con dizionario vuoto, nei primi 34 s: **2 richieste a Ollama** (prima ~330 al
minuto), 515 sostituzioni su 97 valori distinti, tutti composti
(`119.8 fps -> 119.8 fotogrammi al secondo`, punto decimale originale
conservato). È comparsa anche una stringa nuova vera, `0 - Normal ->
0 – Modalità normale`. Il punto 1 (menu) resta aperto.

**Perché i menu restano in inglese: cosa si sa (11:05).** La prova delle 10:50
sul punto 1 non dimostra niente: Options è stato aperto dopo le 10:49:11,
quando il drain era già fermo al tetto. Con il tetto libero, in tutta la
sessione delle 10:57 al dizionario sono arrivati solo il contatore FPS e
`0 - Normal`: nessuna voce del menu principale (Play, Continue, Options,
Exit), già a schermo quando l'hook è stato installato. Il gioco non ha
`.locres` propri (voce del 10/12), quindi le etichette sono letterali UMG.
Due spiegazioni, non ancora separate:

1. Slate fa il layout di un testo una volta sola e poi lo tiene in cache:
   un widget costruito prima dell'iniezione non ripassa da
   `FText::ToString`. Si verifica iniettando all'avvio, prima del menu.
2. `FText::ToString` è piccolo e nel build Shipping monolitico è inline nei
   chiamanti di Slate: la firma aggancia solo la copia fuori linea, che usa
   chi formatta numeri (`FText::AsNumber`, il contatore). In quel caso
   l'hook FText non vedrà mai le etichette statiche.

**Separate (11:06): vale la 2.** Iniettato all'avvio con l'iniettore
dell'app, appena nasce il processo Shipping (`gs-injector.exe <pid>
<gs-hook.dll>`, 1,26 s dal lancio, prima di qualunque menu): hook FText
installato, poi il menu principale si costruisce in inglese e in 40 s
dall'hook passano di nuovo solo `0 - Normal` e il contatore FPS. Le etichette
del menu non passano da quella `FText::ToString` nemmeno quando vengono create
dopo l'hook: per questo gioco l'hook FText non basta, serve un'altra sorgente
(il disegno del testo in Slate, o i glifi) oppure l'OCR.

```powershell
# da C:\GIT\GameStringer: inietta gs-hook appena parte DREAD FLATS
$r='src-tauri\target\debug\resources\gs-hook\x64'
Start-Process 'steam://rungameid/3114900'
while (-not ($p = Get-Process project_A-Win64-Shipping -ErrorAction SilentlyContinue)) { Start-Sleep -Milliseconds 50 }
& "$r\gs-injector.exe" $p.Id "$r\gs-hook.dll"
```

Alle 11:03 il gioco non accettava più i clic simulati (prima sì), quindi
Options non è stato riaperto. Nello stesso log c'è un difetto a parte:
`ToString` restituisce un riferimento alla stringa dentro l'`FText`, quindi la
traduzione scritta lì rientra al giro dopo come testo nuovo. Ollama ha dato
due traduzioni diverse e il dizionario ora le alterna a ogni frame
(`Modalità normale` ↔ `Modo normale`).

**Corretto lato Rust.** Il drain non vede il dizionario, quindi la correzione
sta in `translation_bridge/dictionary_engine.rs`: ogni dizionario tiene gli
hash delle proprie traduzioni, e `get_translation` risponde a un testo che è
già una traduzione con il testo stesso. La DLL non sostituisce niente e il
server non lo accoda come miss. `save_to_dir` ed `export_gstc` scartano le
voci il cui originale è una traduzione, così la catena già salvata sparisce
dal disco e dalla cache precaricata della DLL al primo salvataggio. Il prezzo:
se un testo inglese coincide con la traduzione di un altro (raro: le voci
identiche sono già rifiutate), resta com'è invece di tradursi.

### OCR su DREAD FLATS: legge, traduce, ma non si vede sul gioco (13/12/2026)

Prova pilotata a mano dalla pagina `/ocr-translator` (inglese → italiano,
finestra «凶寓» scelta dall'elenco). Al menu principale: **9 testi letti, 6
tradotti** (es. «Play» → «Gioca», «Continue» → «Prosegui»). Il riconoscitore
it-IT legge bene l'inglese. Le altre righe si fermano su «Traduzione gratuita
non disponibile (MyMemory/Lingva irraggiungibili o quota esaurita)»: la pagina
non ripiega su Ollama, che pure è acceso con 5 modelli. A gioco in primo piano
**nessuna traduzione compare sopra il menu**: l'overlay non si vede sopra la
finestra del gioco (avvio manuale, non dal deep-link con `autostart=1`). Da
capire: se l'overlay si apre e resta sotto il gioco, o se non si apre affatto.

**Risolto lo stesso giorno, due cause.** (1) «Avvia Traduzione» non apriva
l'overlay: lo apriva solo il deep-link o il pulsante «Overlay». Ora lo apre
anche l'avvio a mano e lo chiude lo stop. (2) Le scritte comparivano a 2/3
della posizione giusta. Il gioco è DPI-unaware (`GetProcessDpiAwareness` = 0)
e lo schermo è al 150%: disegna il menu nei 2/3 in alto a sinistra della
finestra (3464×1499) e DWM lo stira a tutto schermo. `PrintWindow` lo mostra
chiaramente: contenuto 2309×999, il resto nero. La cattura vede il contenuto
non stirato, quindi le coordinate OCR vanno moltiplicate per
`GetDpiForSystem / GetDpiForWindow` (144/96 = 1,5) —
`screen_capture::window_content_scale`, applicato in `run_ocr_loop`. Dopo:
«Gioca» sta all'88% × 65% dello schermo, come «Play» nel gioco stirato.
Attenzione: uno screenshot GDI dello schermo intero vede il gioco nero (flip
model); per vedere il gioco si usa `PrintWindow(hwnd, …, 2)` sulla sua finestra.

**La «finestra nera» che restava sopra il gioco** era l'overlay stesso: la
finestra è `transparent`, ma `body` e `html` prendono `bg-background` da
globals.css. Ora le rotte senza chrome (overlay OCR, gs-overlay,
region-select) mettono lo sfondo trasparente. E siccome le hotkey di
`global_hotkeys.rs` sono solo un elenco (nessuna `RegisterHotKey`: Ctrl+Alt+O
non ha mai fatto nulla), c'è un tasto di emergenza vero, **Ctrl+Alt+Q**,
registrato in Rust all'avvio: ferma l'OCR e nasconde tutte le finestre sopra
il gioco, anche se la pagina che le ha aperte non c'è più.

**Tre difetti che facevano perdere righe (stesso giorno).** (1) La pagina
traduceva i primi 3 testi non tradotti *prima* di applicare la cache: erano
sempre gli stessi («2.10.1», «DREAD», «103») e «DREAD FLATS: Continued» non
veniva mai raggiunta. Ora cache prima, testi senza lettere saltati, uno per
volta e a caso. (2) Avviato col gioco ridotto a icona, l'overlay finiva a
(-48000,-48000): ora `run_ocr_loop` lo rimette sulla finestra del gioco quando
torna visibile o si sposta. (3) `list_windows` riempiva una lista `static`
condivisa: il deep-link e il caricamento della pagina la chiamano insieme e
una svuotava l'altra, quindi la finestra del gioco spariva a caso
dall'elenco (e l'autostart non la trovava). Ora ogni chiamata ha la sua lista.
Risultato: tutte le 5 voci del menu tradotte e allineate. Resta la qualità sulle
parole isolate del logo: «FLATS» → «Dorso dei bicipiti».
Risolto: il titolo del gioco non si traduce. Col deep-link la pagina conosce
il nome (`game=`) e salta i testi le cui lettere, spazi tolti, sono un pezzo
del nome (≥ 4 lettere) — `isGameTitleText`. Gli spazi contano: il logo ha le
lettere distanziate e l'OCR legge «F LATS», che parola per parola non combacia.

### Il banco di prova del piano sui giochi installati (12/11/2026)

**Il fatto.** Un test `#[ignore]` fa il piano per ogni gioco che Steam dà per
installato e lo confronta con `src-tauri/bench/string-it-plan.tsv`: motore,
da dove lo sappiamo, primo metodo automatico, anti-cheat, tabelle Unity. Se
una riga cambia il test fallisce; un gioco nuovo è segnato `+`, uno non più
installato si salta. È in sola lettura e misura la SCELTA del metodo, non se
poi il metodo riesce.

```bash
cd src-tauri && GS_BENCH_LIBRARIES="C:/Program Files (x86)/Steam/steamapps;E:/SteamLibrary/steamapps;F:/SteamLibrary/steamapps" \
  cargo test --bin gamestringer -- commands::translation_plan::real_bench::real_games_plan_bench --ignored --nocapture --exact
```

`GS_BENCH_WRITE=1` riscrive il file con quello che si vede ora: va usato dopo
aver installato un gioco o aver cambiato la regola di proposito.

**Misura.** 15 giochi installati al 13/11/2026 (erano 8 il giorno prima),
1,1 s in tutto, motore letto dai file in 13 su 15:

| Gioco | Motore | Fonte | Primo metodo automatico |
|---|---|---|---|
| AILA, DREAD FLATS, Fobia, Townfall | Unreal Engine | file | `unreal-locres` |
| Lost Host Demo | Unity | file | `unity-loc-tables` (14 tabelle) |
| art of rally, Mouthwashing | Unity | file | `unity-xunity` |
| Danganronpa Trigger Happy Havoc | Spike Chunsoft | file | `danganronpa-wad` |
| Foolish Mortals | Visionaire Studio | file | `visionaire-vis` |
| Look Outside | Hendrix Localization | file | `hendrix-csv` |
| Scarlet Hollow | Ren'Py | file | `renpy-tl` |
| The Incident at Galley House | Godot | file | `runtime-hook` |
| Resident Evil Requiem | RE Engine | file | `generic-workflow` |
| Gabriel Knight 2, The Dig | Unknown | nessuna | `generic-workflow` |

Su Godot il primo metodo del piano è `godot-pck`, che è una pagina e non parte
da solo: per questo il primo AUTOMATICO risulta l'aggancio a runtime.

**Cosa NON è provato.** Che il metodo scelto riesca: il banco dice solo quale
è. In particolare `generic-workflow` su RE Engine, Gabriel Knight 2 e The Dig.
Senza un gioco installato restano RPG Maker MV/MZ puro, GameMaker, Tyrano e
Wolf RPG.

**Trappole.**

1. **Le cartelle in `steamapps/common` non sono i giochi installati.** La
   prima versione le contava tutte: 45 «giochi», 33 col motore sconosciuto.
   Erano resti di giochi disinstallati (salvataggi, backup `.gs_bak`,
   BepInEx). I giochi veri sono gli `appmanifest_*.acf` con `StateFlags` 4.
2. **`F:/SteamLibrary` non è in `libraryfolders.vdf`** e non ha manifest: solo
   resti. Non conta.

**Nel codice.** `src-tauri/src/commands/translation_plan.rs` — `plan_for`
(il piano per una cartella, usato anche dal comando) e il modulo `real_bench`.

### Il pulsante sui giochi del banco: tre provati, uno scriveva inglese (13/11/2026)

**Il fatto.** String it premuto nella build di sviluppo su tre giochi appena
installati, profilo AI «Gratis», backend cloud. Ogni cartella è stata
fotografata prima (percorso e dimensione di ogni file) e confrontata dopo.

| Gioco | Metodo | Esito |
|---|---|---|
| Foolish Mortals | `visionaire-vis` | interrotto a 2.000/33.221: 540 tradotte, **262 scritte** |
| Look Outside | `hendrix-csv` | «finito» in 10 min: **23.322 righe su 23.532 uguali all'inglese** |
| Mouthwashing (`nl`) | `unity-xunity` | installato; nel gioco 49 testi tradotti dopo 75 s |

**Foolish Mortals.** Scansione ed estrazione riuscite, ~660 stringhe/min
(un'ora per tutto). Backup `data.vis.gs_bak` e checkpoint
`gamestringer_ckpt_it.json` creati; l'annullamento funziona. Dal log di
`visionaire_patcher`: «Patch a parità di offset: 262 applicate, 278 NON entrano
nello spazio dell'originale (tenuto l'inglese)». **Metà delle traduzioni
italiane è più lunga dell'originale e viene scartata**: il gioco esce a
macchia di leopardo. Dopo l'annullamento i passi restano segnati con la spunta
verde, con scritto «interrotta dall'utente».

**Look Outside.** La barra è arrivata al 100% e non è comparso alcun
riepilogo. Nel CSV la colonna `it` conteneva l'inglese: le 142 righe
«diverse» differivano solo per gli spazi ai bordi. Causa: quando tutti i
provider falliscono `translateWithFallback` restituisce i testi sorgente con
`success: false`; `runHendrixTranslation` non guardava `success` e accettava
un testo uguale all'originale, quindi il freno dei tre batch a vuoto non
scattava mai. Danganronpa, RPG Maker e Ren'Py lo scartavano già; Hendrix no.
Corretto: uguale all'originale (a meno degli spazi ai bordi) non è una
traduzione, e senza nemmeno una traduzione il gioco non si tocca. Riprovato:
«Operazione fallita», cartella intatta.

**Mouthwashing.** BepInEx 5 + XUnity 5.6.3.1 installati, `Language=nl`,
`Endpoint=GoogleTranslateV2`. Avviato il gioco: `LogOutput.log` dice «Loaded
XUnity.AutoTranslator into Unity [2022.3.15f1]» e
`_AutoGeneratedTranslations.txt` aveva 49 righe («New Game=Nieuw spel»). Un
solo errore di batch su un testo lungo. La traduzione la fa Google dentro
XUnity, non la catena AI dell'app.

**Cosa NON è provato.** AILA, Danganronpa, Scarlet Hollow e The Incident at
Galley House: i provider gratuiti avevano smesso di rispondere e senza
traduzione la prova non dice nulla. Perché abbiano smesso non è accertato
(limite di richieste è l'ipotesi): gli errori stanno nella console della
webview, che il log di `tauri:dev` non raccoglie. Nessuno dei tre giochi è
stato guardato a schermo.

**Trappole.**

1. **Una barra al 100% non dice che è stato tradotto qualcosa.** L'unica
   prova è confrontare la colonna scritta con l'originale.
2. **«Italiano: già presente» su Look Outside è falso.** Il gioco ha solo le
   colonne `en, fr, sp, cn`. La scansione delle lingue conta i file
   `locales/it.pak` di Chromium che NW.js porta con sé (32 «lingue»).
   Corretto il 13/11: una cartella `locales` che contiene `en-US.pak` è
   l'interfaccia di Chromium (NW.js, Electron, CEF) e la scansione la salta
   (`game_lang_scan.rs`, due test). Non riguardato nell'app.
3. **Su Mouthwashing l'italiano c'è davvero e il pulsante procede lo stesso.**
   Il blocco «il gioco ha già la lingua» copriva solo le tabelle Unity; qui con
   `IT` avrebbe installato XUnity per niente. Corretto il 13/11 **solo nel
   ramo Unity**: ora si ferma anche quando la lingua è fra quelle dichiarate
   dallo store. La scansione dei file non conta, perché è un'euristica e un
   falso positivo fermerebbe il pulsante. Gli altri motori traducono ancora un
   gioco che la lingua ce l'ha. Non riprovato nell'app.
4. **HowLongToBeat dà gli stessi numeri a ogni gioco** (19h / 22h / 26h / 24h
   per Lost Host Demo, Foolish Mortals, Look Outside, Mouthwashing). Non
   corretto.
5. **Il traduttore Hendrix toglie gli spazi iniziali**, che in Look Outside
   servono a centrare i cartelli. Corretto il 13/11: `withOriginalEdges`
   rimette attorno alla traduzione gli spazi ai bordi dell'originale.
6. **Dopo la reinstallazione di un gioco Steam lascia i file che non
   conosce**: backup `.gs_bak`, checkpoint, BepInEx. Una prova pulita parte da
   una cartella senza resti.

**Il motivo del fallimento AI ora si vede (13/11/2026).** Quando nessun
provider traduce, `translateWithFallback` restituiva solo `success: false`: il
perché restava nella console della webview. Ora raccoglie un motivo per ogni
provider della catena (`senza chiave`, `in pausa dopo un errore`, `limite di
richieste`, `testo restituito invariato`, oppure il messaggio d'errore, con le
chiavi censurate) e lo mette in tre posti: nel campo `error` del risultato,
accanto all'errore sotto il pulsante String it, e nel log di Tauri con il
prefisso `[frontend] [AI]` (comando `log_frontend_warning`). Coperto da un
test; **non ancora visto nell'app con provider che falliscono davvero**, quindi
il perché del 13/11 resta da accertare alla prossima prova.

**Visto nell'app lo stesso giorno, su Scarlet Hollow (Ren'Py).** Estrazione
riuscita: 83.530 stringhe da `GameStringer/rpa_src` (199 file `.rpy`). La
traduzione si è fermata dopo tre blocchi a vuoto e il motivo è comparso sotto
il pulsante e nel log. **Con il profilo «Gratis» e backend cloud non c'era un
solo provider utilizzabile:**

| Provider | Motivo |
|---|---|
| groq-gptoss, groq, cerebras, openrouter | senza chiave |
| hymt, translategemma, ollama | cercato su `127.0.0.1:11500`, dove non risponde nessuno |
| lmstudio | non raggiungibile |
| nllb, mymemory | `Failed to fetch` |
| libretranslate | testo restituito invariato |

**Ollama era acceso.** Rispondeva su `127.0.0.1:11434` con cinque modelli
(fra cui `translategemma:12b`, `gemma4:e4b` e `hy-mt1.5`), ma l'app lo cercava
sulla porta 11500 e lo dava per «spento, 0 modelli». Nel codice 11500 non
compare: viene dall'indirizzo Ollama salvato nelle Impostazioni
(`translation.ollamaUrl`), non verificato a schermo. Con l'indirizzo giusto i
tre provider locali sarebbero partiti. Non corretto: è un'impostazione.

MyMemory e NLLB chiamano `fetch` dalla webview, che verso domini esterni
fallisce: nell'app Tauri **non possono funzionare mai**. La traduzione della
chat usa già il giro giusto (`fetch_url_content`, lato Rust); questi due no.
MyMemory corretto il 13/11 (`myMemoryGet`, due test); NLLB no. **Non
riprovato nell'app.** Come abbia fatto la corsa del 12/11 su Lost Host Demo a tradurre
291 testi con lo stesso profilo non è accertato.

Nella cartella del gioco restano `GameStringer/rpa_src/` e
`gs_renpy_progress_it.json` (24 MB, senza traduzioni); nessun file del gioco è
stato modificato e `game/tl/` non è stata creata. Danganronpa, AILA e The
Incident at Galley House non sono stati provati: senza un provider avrebbero
dato lo stesso esito.

Dopo la prova fallita la scheda diceva **«Italiano: già presente»**: la
scansione delle lingue leggeva `it` nel nome del nostro
`gs_renpy_progress_it.json`. Corretto il 13/11: la scansione salta i file e
le cartelle che scriviamo noi (`gs_*`, `gamestringer*`, `*.gsprogress_*`).

**Seconda corsa, con Ollama raggiungibile (13/11/2026).** Nella build di
sviluppo l'indirizzo salvato era ancora `:11500`; svuotato il campo, Ollama è
risultato attivo con 5 modelli. Lotto di prova da 200, backend cloud: la
catena è scesa sui modelli locali, ~1,2 stringhe/s, finita in 3 minuti.
L'app dichiara «136 stringhe scritte nei file del gioco (25% riuscito)» e
«150 errori»; sul disco ci sono `game/tl/it/screens_it.rpy` con **50** coppie
`old`/`new` e `game/gs_language.rpy` (`config.language = "it"`). Perché 136
contro 50 non è accertato. Il gioco non è stato avviato.

**Trappola: `byte as char` nell'estrazione Ren'Py.** `extract_first_quoted`
leggeva la riga byte per byte e spingeva ogni byte come carattere: il pallino
`•` (E2 80 A2) usciva come tre caratteri Latin-1 e nel file `tl` finiva
`C3 A2 C2 80 C2 A2`. Un `old` così non combacia col testo del gioco, quindi
**ogni riga con un carattere non ASCII restava in inglese**, e il modello
riceveva testo sporco (nelle traduzioni compaiono `Â¢` e `Â�•`). I sorgenti
`.rpy` erano UTF-8 validi (199 su 199): il danno nasceva solo lì. Corretto il
13/11 leggendo per caratteri, con un test. Il checkpoint e il file `tl` già
scritti in Scarlet Hollow contenevano gli originali sporchi. **Riprovato lo
stesso giorno a cartella pulita**: 65 coppie in due file (`screens_it.rpy`,
`01virtual_keyboard_it.rpy`), tutti gli `old` compaiono identici nel sorgente,
nessun carattere sporco né negli `old` né nei `new`, i pallini restano
pallini. Il lotto ha impiegato circa 2 minuti. Altri difetti di qualità visti
nel campione: «Duke» tradotto «Il Duca», la persona del verbo che cambia da
una riga all'altra,
vengono tradotti identificatori (`forced_short`, `default_choice`) e i nomi
dei tasti (`Enter` → «Inserisci»).

**Perché è lento: misurato (13/11/2026).** Nell'app ~1,2-1,7 stringhe/s: per
83.530 stringhe la stima era 19 ore. Misure fatte fuori dall'app, contro
Ollama, con 40 stringhe vere di `screens.rpy` (74 caratteri e ~30 token di
uscita in media), RTX 4080 con 8,3 GB di memoria video già occupati da altro:

| Modello | Slot Ollama | Concorrenza 1 | Concorrenza 4 | Concorrenza 8 |
|---|---|---|---|---|
| `hy-mt1.5` 7B | 1 (com'è oggi) | 1,22 str/s | 1,29 | 1,28 |
| `gemma4:e4b` | 1 (com'è oggi) | 1,57 | 1,61 | 1,60 |
| `hy-mt1.5` 7B | 4 | 1,18 | **3,24** | 3,36 |
| `gemma4:e4b` | 4 | 2,42 | **3,65** | 2,80 |

- Il tempo è quasi tutto generazione: ~0,55 s a stringa, più ~0,1 s di prompt.
  Il modo in cui l'app chiama il modello costa poco: Ollama da solo, in
  sequenza, fa 1,9 str/s con lo stesso prompt.
- **Mandare più stringhe in una richiesta non serve**: 30 righe numerate in una
  chiamata impiegano quanto 30 chiamate (i token da generare sono gli stessi).
- **Le richieste parallele non servono se Ollama ha uno slot solo**: si mettono
  in coda. Con `OLLAMA_NUM_PARALLEL=4` lo stesso modello rende 2,7 volte, al
  prezzo di memoria video (hy-mt: 5,3 → 7,0 GB).
- `translategemma:12b` qui fa 19 token/s: non entra nella memoria libera.

Corretto il 13/11: quando è GameStringer ad avviare Ollama lo avvia con 4 slot
(se l'utente non ha già scelto un valore), e `translateWithHYMT` manda 4
richieste alla volta invece di 3. **Riprovato nell'app** con Ollama riavviato
a 4 slot (variabile utente `OLLAMA_NUM_PARALLEL=4`): il lotto da 200 di
Scarlet Hollow è passato da ~120 s a **~87 s** (2,3 str/s). Ollama da solo ne
farebbe ~66: i ~20 s di differenza sono dell'app (pause fra i gruppi, ricerche
prima di ogni lotto), non ancora scomposti. L'avvio da GameStringer con 4 slot
non è stato provato: qui Ollama l'ha avviato la sua icona. Un Ollama già
avviato da altri (l'icona di Ollama all'accesso a Windows) resta a uno slot:
serve la variabile d'ambiente `OLLAMA_NUM_PARALLEL=4` e un riavvio di Ollama.
Anche a 3,2 str/s Scarlet Hollow chiede ~7 ore: per un gioco di quelle
dimensioni la via pratica resta un provider cloud.

**Trappola della misura.** Due istanze di Ollama insieme riempiono la memoria
video (15,2 GB su 16) e i numeri escono senza senso: la prova con più slot va
fatta su un'istanza sola, con i modelli dell'altra scaricati.

Altri due difetti visti: con «Lotto di prova (200)» spuntato il contatore
mostrava 0/83.530, e in alto compare «Errore sconosciuto» mentre il motivo
vero sta nel pannello. Non corretti.

**Nel codice.** `lib/hendrix-translate.ts` — il controllo nel ciclo dei batch
e il blocco prima di applicare. `lib/ai/ai-translate-direct.ts` —
`recordChainFailure` e `getChainFailureSince`.

### Il pulsante sugli altri tre giochi del banco (13/11/2026, pomeriggio)

**Il fatto.** String it premuto nella build di sviluppo, backend cloud senza
chiavi: la catena scende sul modello locale `hy-mt1.5` 7B, Ollama a 4 slot.
Cartelle fotografate prima e confrontate dopo.

| Gioco | Metodo | Esito |
|---|---|---|
| Danganronpa | `danganronpa-wad` | fermato a mano dopo ~1 min: **192 scritte**, WAD ricostruito |
| AILA | `unreal-locres` | finito in 19 min: **3.317 tradotte su 3.518** |
| The Incident at Galley House | `godot-pck` | **il pulsante si ferma subito**, cartella intatta |

**Danganronpa.** 47.999 stringhe da 1.509 file `.lin`, ~3 str/s, stima 4 h
48 min. Lo Stop salva il checkpoint e ricostruisce comunque il WAD con quanto
c'è: «192 scritte · 0 mismatch · 23 tag interni · 7 senza traduzione ·
verifica 4/4». `dr1_data_us.wad` passa da 1.306.210.055 a 1.306.212.357 byte;
restano i backup `dr1_data_us.wad.gsbackup` e
`dr1_data_keyboard_us.wad.gsbackup` e `GameStringer_Translation/`.

**AILA.** 3.518 stringhe da 8 `.locres` dentro il pak (v11, Oodle). Scritta la
tripletta `ProjectAIDA_GameStringer_it_P.pak` + `.utoc` + `.ucas` con
`Game/it/Game.locres` e la cultura `it` aggiunta al `locmeta`; i file del
gioco non sono toccati. 201 stringhe sono uguali all'originale, a campione
legittime (nomi, «No»). L'app dichiara «3321 scritte (94% riuscito)». Un
solo lotto è rimasto senza traduzione, col motivo nel log. Su Unreal il
pannello non mostra un contatore, solo una barra.

**The Incident at Galley House.** «Godot non ha una pipeline automatica in
String it!: usa il Godot Translator dedicato». Il piano elenca dopo
l'aggancio a runtime e l'OCR, ma il pulsante non ci scende: su Godot String it
oggi non fa nulla.

**Cosa NON è provato.** Nessuno dei giochi è stato avviato: che il WAD
ricostruito e la tripletta Unreal si carichino e mostrino l'italiano non è
verificato. La corsa completa di Danganronpa non è stata fatta.

**Trappole.**

1. **`translategemma` risponde 404**: è installato come `translategemma:12b`,
   ma la catena lo chiama con un nome che Ollama non trova. Ollama legge un
   nome senza tag come `:latest`. **Corretto il 24/11/2026:**
   `lib/ai/ollama-model-name.ts` prende il nome con tag da `/api/tags`, sia
   nella catena (`translateWithTranslateGemma`) sia nel menu dell'Assistente AI.
   Provato nell'app: l'Assistente traduce con `translategemma:12b` senza
   scegliere il modello a mano.
2. **La ricerca in Libreria con i punti non trova il gioco**: «A.I.L.A» dà 20
   risultati senza AILA in cima, «AILA» lo trova. Non corretto.
3. **MyMemory ora raggiunge il server dall'app** (risponde, anche se col testo
   invariato): la correzione del mattino è confermata.

### AILA avviato: la tripletta si carica, ma i `.locres` non sono tutto il testo (13/11/2026)

**Il fatto.** AILA avviato da Steam (`steam://rungameid/2695430`) con la
tripletta `ProjectAIDA_GameStringer_it_P.*` nella cartella `Paks`. È la prima
volta che una patch scritta dal pulsante viene guardata dentro il gioco.

**Cosa si vede.**

- Menu principale in italiano: «GIOCO NUOVO», «OPZIONI», «ESCI», «Regola le
  opzioni di gioco.», «Naviga», «Conferma». Sono le nostre stringhe: stanno
  identiche in `GameStringer/translation_session.json`.
- In Opzioni la voce TESTI è su **ENGLISH** e il gioco mostra l'italiano: la
  patch copre i testi inglesi, non aggiunge una decima lingua da scegliere.
- In partita l'intestazione «OBIETTIVI» è italiana, l'obiettivo sotto resta
  **«Go to the dinner»** (visto dal proprietario giocando).

**Perché l'obiettivo resta inglese.** La frase non è in nessuno degli 8
`.locres`: 0 occorrenze nella sessione delle 3.518 stringhe. Decomprimendo
tutti i 601.660 blocchi di `ProjectAIDA-Windows.ucas` (17,5 GB) compare **una
volta sola**, nell'asset `Content/Blueprints/AP/Trash/UI_PercentMission.uasset`
(chunk `823cb2deef3dcc1e00000001`). Lì è un `FText` **senza chiave**: flag `2`
(`CultureInvariant`), storia `-1`, poi la stringa. Un testo invariante non ha
namespace né chiave, quindi **nessuna voce di `.locres` può tradurlo**:
l'ipotesi «basta aggiungere la chiave» era sbagliata.

**Il metodo che funziona: sostituire l'asset.** Provato su questa sola frase.

```bash
# retoc vuole solo i contenitori del gioco: con la nostra tripletta nella
# stessa cartella rifiuta («different header versions»). Servono copie o
# collegamenti fisici di ProjectAIDA-Windows.utoc/.ucas e global.utoc/.ucas.
retoc to-legacy -f UI_PercentMission --no-shaders <cartella-collegamenti> legacy
# nel .uexp: «Go to the dinner» -> «Vai alla cena   » (stessa lunghezza)
retoc to-zen --version UE5_5 legacy ProjectAIDA_GameStringer_assets_P.utoc
```

La tripletta `ProjectAIDA_GameStringer_assets_P.pak/.utoc/.ucas` (347 + 483 +
31.599 byte) copiata in `Paks`: il gioco parte, carica il salvataggio e
l'inventario (TAB) mostra **«Vai alla cena»** sotto «OBIETTIVI».

**Cosa NON è provato.**

- Una traduzione di **lunghezza diversa**: qui la frase è stata riempita di
  spazi per non spostare nessun offset. Con lunghezze libere vanno riscritte le
  dimensioni dentro l'asset.
- Che il metodo regga su altri asset e altri giochi: un asset, un gioco.

**Quanti sono (misura sull'intero archivio).** Decompressi i 38.850 chunk
`ExportBundleData` e cercata la forma di «Go to the dinner» (flag u32, storia
`-1`, bool `1`, FString):

| | |
|---|---|
| occorrenze | 2.222 in 269 asset |
| testi distinti | 518 |
| distinti con almeno due lettere | 444 |
| distinti con uno spazio (frasi) | 234, per 806 occorrenze |
| di queste frasi, già presenti come testo nei `.locres` | 17 |

Contro le 3.518 stringhe dei `.locres` il tetto è quindi **234 frasi (6,7%)**,
444 contando le parole singole (12,6%). È un tetto, non il numero dei testi che
il giocatore vede: dentro ci sono etichette di lavoro degli sviluppatori
(«Lock» 332 volte, «Unlock» 286, «Disable Player Input» 237, soprattutto in
`Content/Map/Experiences`), appunti in portoghese, segnaposto dei widget
(«File name.txt») e testi veri («Kill 10 enemies silently», «Main Menu»,
«Initializing A.I.L.A. System...»). **La forma del dato non distingue un
testo a schermo da un'etichetta di lavoro.**

Limite della misura: conta una sola forma di serializzazione. Testi salvati
come stringhe semplici (`FString`) o in tabelle dati non sono contati.

**Trappole.**

1. **«Tradotto al 94%» è il 94% dei `.locres`, non del gioco.** Il riepilogo
   non sa dei testi rimasti negli asset.
2. **La nostra tripletta `_it_P` ha un'intestazione più nuova del gioco**
   (`SoftPackageReferencesOffset`, scritta come UE5_7; il gioco è
   `SoftPackageReferences`, cioè UE5_5). Il gioco la carica lo stesso perché è
   vuota, ma `retoc` si rifiuta di leggere le due insieme. Per un contenitore
   con asset veri la versione va presa dal gioco, non fissata.
3. **Errori del modello passati senza controllo**, visti a schermo:
   «LINGUAGUE» per Language, «MAUS/TASTIERA» per Mouse/Keyboard, «CAMMINA
   DRITTO» sul tasto D (era «muovi a destra»).

### Scarlet Hollow e Danganronpa avviati (13/11/2026)

**Il fatto.** I due giochi avviati da Steam con i file scritti dal pulsante al
mattino, guardati a schermo.

| Gioco | Si avvia? | Italiano a schermo? |
|---|---|---|
| Scarlet Hollow (Ren'Py) | sì, `log.txt` senza traceback | sì, dove il lotto di prova è arrivato |
| Danganronpa (WAD ricostruito) | sì | sì, con due difetti |

**Scarlet Hollow.** Le due schermate nere iniziali restano inglesi (non erano
nel lotto). Menu principale tutto italiano: «Prosegui», «Inizia», «Carica»,
«Preferenze», «Accessibilità», «Controlli», «Fine». Nelle Preferenze sono
italiane solo «Finestra» e «Modalità a schermo intero»; il resto è inglese,
coerente con le 128 coppie scritte. `config.language = "it"` di
`gs_language.rpy` basta: nessun menu lingua da toccare.

**Danganronpa.** Nuova partita, lingua English: dopo il filmato il prologo
(`e00_001_000.lin`) esce in italiano, sette righe guardate. Apostrofo tipografico
e puntini di sospensione si vedono corretti.

**Trappole.**

1. **Il font di Danganronpa ha solo «à» e «é» fra le accentate italiane**:
   «E lì,» esce come «E l≡,». Letto dal font stesso, non dedotto dallo schermo.
   Sta in `Dr1/data/us/font/font.pak` dentro `dr1_data_us.wad`: un PAK di 4
   voci, due immagini dei glifi e due tabelle `tFpS`. Nella tabella: `u32`
   numero glifi a +8, `u32` inizio dati a +12, `u32` codice massimo a +16, poi
   **da +32** un `u16` per ogni codice Unicode (`0xFFFF` = glifo assente).
   Leggere da +28 sposta tutto di due codici: è l'errore fatto al primo colpo.

   | Font | Glifi | Latin-1 | Punteggiatura tipografica |
   |---|---|---|---|
   | voce 1 (dialoghi) | 323 | × à é ó | — ― ’ “ ” • … ※ |
   | voce 3 | 179 | nessuna | — … ※ |

   Controprova: ogni carattere dei 47.999 testi inglesi originali risulta
   presente nella voce 1. Mancano invece **è (47 volte), ì (30), È (21),
   ò (18), ù (9)**: **96 righe tradotte su 215 (45%)** hanno almeno un
   carattere senza glifo. Il rebuild dichiara «0 mismatch · verifica 4/4» e
   non controlla i glifi. A schermo è stata vista rotta solo la «ì».

   **Corretto nel rebuild** (`gs_font_safe` in `danganronpa_patcher.rs`): prima
   dell'a-capo automatico il rebuild legge la tabella del font dal WAD stesso e
   sostituisce ogni carattere senza glifo con un ripiego che il font ha
   («è» → «e'», «È» → «E'», «…» → «...»). «à» ed «é» restano, perché ci sono.
   Se il WAD non ha il font, o il ripiego non è nel font, il testo resta
   com'è. Provato con i test su una tabella sintetica e **rivisto a schermo
   il 15/11**: WAD ricostruito dal backup (192 scritte, +234 byte rispetto al
   rebuild del 13/11), nuova partita, la riga che usciva «E l≡,» ora è
   «E li', in piedi all’ingresso…»; «già» nella riga prima tiene la «à».
   Guardate nove righe del prologo; le righe con «è», «È», «ò», «ù» non sono
   capitate a schermo.

   Per rifare il solo rebuild senza passare dal pulsante (che farebbe
   ripartire la traduzione): un esempio Cargo di poche righe che chiama
   `rebuild_danganronpa_wad(cartella)` dentro
   `tauri::async_runtime::block_on`. Riparte sempre dal `.gsbackup`.
2. **Le righe con parole colorate restavano inglesi.** La riga 6 del prologo
   aveva la traduzione nella sessione ma nel gioco era inglese: era una delle
   «tag interni» che il rebuild saltava. Non sono poche: contando le forme dei
   tag nei 1.871 `.lin` del gioco, 15.978 righe hanno un solo colore attorno
   a tutto il testo (`#T#`, già gestite) e **circa 3.200 hanno tag nel
   mezzo** (1.742 `T#T#T`, 948 `#T##T##T#`, più varianti). I tag sono sempre
   a coppie: `<CLT n>` apre, `<CLT>` chiude.

   **Corretto nel rebuild** (`gs_rewrite_inner_clt`): la riga si scrive
   sempre. La traduzione prende il colore di base; una parola evidenziata
   tiene il colore solo se compare identica nella traduzione, come parola
   intera (in pratica i nomi propri), altrimenti lo perde. Sul gioco: 215
   scritte invece di 192, **6 evidenziazioni tenute e 24 perse** nelle 23
   righe. Rivisto a schermo il 15/11: la riga 6 è italiana, il nome
   dell'accademia resta giallo, «speranza» è senza colore.

   Strada sbagliata da non rifare: scegliere il colore di base come «quello
   che copre più testo». Se la parola evidenziata è più lunga del resto della
   frase, tutta la riga prende il colore dell'evidenziazione. Il colore di
   base è quello con cui la riga comincia e finisce; il conteggio serve solo
   se i due non coincidono.

   Non provato: se nei dibattiti in classe un colore ha un ruolo nel gioco e
   non solo di enfasi. Le quattro file tradotte sono tutte di dialogo.
3. **In Scarlet Hollow una voce lunga esce dal riquadro**: «Informazioni
   generali sul gioco» (era «About») si sovrappone al pannello delle
   Preferenze.
4. **Nel lotto di Scarlet Hollow sono stati tradotti nomi interni** («who» →
   «chi», «default_choice» → «opzione_predefinita»). Il gioco parte lo stesso,
   ma sono identificatori, non testo.
5. **Per chi guida il gioco da fuori:** in Danganronpa il testo avanza col
   pulsante sinistro del mouse, e i clic sintetici non arrivano; Ctrl («salta
   testo») sì. Non scambiare un dialogo fermo per un blocco della patch. I
   tocchi brevi dei tasti spesso non vengono letti: servono pressioni tenute
   (0,2 s nei menu; 0,1 s di Ctrl avanza una riga, 0,2 s ne salta due).
6. **Le traduzioni lunghe escono dal riquadro.** Il riquadro del dialogo
   mostra tre righe da 40 caratteri; l'a-capo automatico ne produce una
   quarta quando l'italiano è più lungo, e quella si vede tagliata sul bordo
   (viste due righe così nel prologo). Non corretto.

**Cosa NON è provato.** Oltre il prologo di Danganronpa e oltre il menu di
Scarlet Hollow non è stato guardato niente; nessun dialogo di Scarlet Hollow è
tradotto, quindi lì i dialoghi a schermo non sono verificati.

## Eseguibili: patch delle stringhe sul posto (Binary Patcher)

### Si patchano solo le stringhe i cui byte tornano identici

**Il fatto.** Una sequenza trovata in un eseguibile è testo patchabile solo se,
decodificata e ricodificata in UTF-8, restituisce gli stessi byte. Le altre non
vanno estratte.

**Come è stato misurato.** Su `DELTARUNE.exe` (demo, 5.070.848 byte) con il
metodo «Basato su regole» EN→IT, che non traduce nulla, la revisione mostrava
3 stringhe «tradotte» su 2393 e Applica Patch le scriveva. Confronto byte per
byte con l'originale:

- `0x1f82f8`, sezione `.text`: `C0 89 44 24` (istruzioni) → `EF BF BD 20`;
- `0x49e8d2`, sezione `.data`: 8 byte di dati → due U+FFFD;
- `0x4d5b4c`, sezione `.rsrc`: il BOM del manifest sparisce, testo scalato di 3 byte.

Dopo la correzione: 2390 estratte, 0 marcate tradotte, patch rifiutata.

```bash
# da C:\GIT\GameStringer
npx vitest run __tests__/lib/binary-string-patcher.test.ts
```

**Quando.** 17/11/2026, copia di DELTARUNE.exe, a schermo in `tauri:dev`.

**Dove vive nel codice.** `lib/patchers/binary-string-patcher.ts`,
`extractStringsFromBuffer` (controllo `roundTrips`).

**La trappola.** Il lettore accetta come «UTF-8 a 2 byte» qualunque coppia
`C0-DF` + `80-BF`, comprese le forme non valide (`C0 89`), frequenti nel codice
macchina. `TextDecoder` le rende U+FFFD (3 byte) e toglie un BOM iniziale:
`fitToByteLength(original)` non è più l'originale, `translateStrings` la marca
`isTranslated` anche senza alcuna traduzione, `applyPatch` la scrive. Non
provato: se l'eseguibile così patchato parte.

### Una cartella residua omonima batteva l'installazione vera (18/11/2026)

**Il fatto.** Danganronpa aperto dalla scheda gioco dava «1 file, 52 stringhe»
(`prova-wad\Dr1\data\us\flash\system_dialogue.pak`) e poi «Nessuna stringa
tradotta». Il gioco è installato in `E:\SteamLibrary` (c'è
`appmanifest_413410.acf`), ma in `C:\Program Files (x86)\Steam\steamapps\common`
era rimasta una cartella con lo stesso nome: niente exe, niente WAD, solo due
`.gsbackup`, `GameStringer_Translation/`, `GameStringer_FontBackup/` e
`prova-wad/` (3.075 file). Steam, disinstallando, lascia i file che non sono
suoi.

**Dove vive nel codice.** `find_game_install_path` in
`src-tauri/src/commands/steam_enhanced.rs` restituiva la prima cartella
esistente, partendo dalla libreria principale. Ora viene prima
`manifest_backed_install_path`: la libreria che ha l'appmanifest con quel
`installdir`. Test: `appmanifest_batte_la_cartella_residua`.

**Cosa NON è provato.** Il giro a schermo dopo la correzione: l'app era aperta e
teneva bloccato `gamestringer.exe`, quindi è girato solo il test. Non è
accertato nemmeno perché quelle 52 stringhe del `.pak` non si traducano: sulla
cartella sbagliata la domanda non aveva senso.

### Visionaire: il checkpoint resta nella cartella vecchia quando il gioco cambia libreria (19/11/2026)

**Il fatto.** Aprendo «Progetti» la console dava in rosso «Nessun file .vis
trovato» da `scan_vis_strings`. Foolish Mortals era stato tradotto in agosto in
`C:\Program Files (x86)\Steam\steamapps\common\foolishmortals` e reinstallato il
13/11 in `E:\SteamLibrary`. Nella cartella su C: Steam ha lasciato solo i file
di GameStringer: `data.vis.gs_bak` (867.752.026 byte) e
`gamestringer_ckpt_it.json` (5.771 traduzioni, indici 0–5.770). Il checkpoint in
IndexedDB ha per chiave il percorso, quindi il backfill dei progetti continua a
interrogare la cartella vuota e in «Progetti» restano due schede dello stesso
gioco: «Foolish Mortals» (E:, 540/33.221) e «foolishmortals» (C:, 5.771/25.645).
È lo stesso residuo della voce qui sopra, visto dal lato dei checkpoint.

**Perché il checkpoint vecchio non si porta dietro.** È una mappa indice →
traduzione, e l'indice è la posizione nell'elenco prodotto dall'euristica di
`extract_strings_from_binary`: non è un identificativo del gioco. Il `data.vis`
di oggi pesa 865.145.180 byte e dà 33.221 stringhe contro le 25.645 di allora.
Copiare il file accanto al gioco nuovo metterebbe traduzioni su stringhe che non
sono garantite essere le stesse.

**Dove vive nel codice.** `lib/tauri-api.ts` registra quell'esito come debug (il
chiamante ripiega già sul conteggio del checkpoint); `lib/backfill-visionaire-projects.ts`
controlla la lapide prima dello scan, così una scheda eliminata non fa più
interrogare la cartella.

**Cosa NON è provato.** L'allineamento non è stato misurato stringa per stringa:
l'incompatibilità è dedotta dai due totali diversi, e la misura non si può più
fare perché la cartella residua su C: è stata eliminata il 19/11/2026. Non c'è
ancora un modo di riagganciare un checkpoint a un gioco spostato.

### Visionaire: il checkpoint ora porta il testo sorgente e si riaggancia per testo (21/11/2026)

**Cosa cambia.** Il file `gamestringer_ckpt_<lang>.json` aveva già il campo
`original`, lasciato vuoto di proposito. Ora contiene il testo sorgente di ogni
stringa tradotta. All'avvio del job `reconcileVisCheckpoint`
(`lib/visionaire-translate.ts`) confronta ogni riga con l'archivio di oggi: la
traduzione resta all'indice se lì c'è ancora il sorgente, oppure la traduzione
già applicata (confronto con `trimEnd`, perché la patch riempie di spazi la coda
della regione); altrimenti passa alla stringa che ha lo stesso testo; se il
testo non esiste più, si scarta e la stringa viene ritradotta.

**Gioco spostato.** Quando la cartella di un checkpoint non ha più il `.vis`,
`lib/backfill-visionaire-projects.ts` chiede a `find_game_install_path` dove
Steam considera installato il gioco. Se è un'altra cartella Visionaire, accoda
le righe col sorgente al checkpoint di quella cartella e toglie la chiave
IndexedDB vecchia. Il file nella cartella vecchia non viene toccato.

**Per appid prima che per nome.** `find_game_path_by_appid` esisteva già ma i
chiamanti la usavano come ripiego dopo la ricerca per nome. Ora è la prima
scelta nel dettaglio gioco, nel wizard e in Translator Pro: è l'appmanifest a
dire dove sta il gioco, il nome può combaciare con una cartella residua.

**Limiti.** Le righe salvate prima di oggi non hanno il sorgente: restano legate
all'indice e non si trasportano (vale anche per le 540 già fatte su Foolish
Mortals in `E:`). Non si possono completare a posteriori leggendo l'archivio,
perché se l'indice è già sbagliato si registrerebbe come sorgente la frase
sbagliata. Due stringhe con lo stesso testo ricevono la stessa traduzione.

**Cosa NON è provato.** Il riaggancio è coperto da test unitari
(`__tests__/lib/visionaire-checkpoint-reconcile.test.ts`), non da un gioco
vero: nessun job è stato rilanciato dopo la modifica e il trasporto fra due
cartelle non è stato eseguito su un caso reale. Dopo un aggiornamento del gioco
nella stessa cartella il `.gs_bak` resta quello della versione vecchia:
«Ripristina» rimetterebbe l'archivio vecchio. Non è stato toccato.

## Come si aggiunge una voce

Quando trovi un modo nuovo di estrarre o reiniettare testo, o capisci perché un
gioco resiste:

1. Aggiungi la voce qui sotto l'engine giusto, col formato sopra.
2. Se la scoperta è lunga, falle un documento suo e lascia qui il riassunto.
3. Se la scoperta nasce da una misura, **scrivi i numeri**, non «funziona» o «è
   lento». I numeri sopravvivono, le impressioni no.
4. Se hai sbagliato strada prima di trovarla, scrivi anche quella: la trappola
   evitata vale quanto il metodo trovato.

---

## Hendrix Localization — Look Outside: cosa NON va tradotto nel CSV (13/12/2026)

`game_messages.csv` non contiene solo testo da leggere. Tre cose rompono il gioco
se tradotte; tutte e tre trovate su Look Outside (appid 3373660), provando il
gioco dopo ogni String it.

1. **Nomi di file** (`Titlescreen.png`, `.ogg`, `.json`…). Tradotto in
   «TitoliSchermo.png», il gioco non trova l'immagine e non arriva al titolo
   («Failed to load img/titles1/TitoliSchermo.png»). `isAssetFileName` in
   `lib/hendrix-translate.ts`: la riga resta vuota e il gioco usa l'inglese.
2. **Chiavi di variabile** (contesto con `VAR`, testo = un solo identificatore:
   `gamemode`, `DoorKnock_Strong`). Il gioco le confronta come stringhe:
   «gamemode» → «modalità di gioco» e la lista delle modalità usciva vuota
   (Map005 evento 2, variabile 69). `is_variable_key` in
   `src-tauri/src/commands/hendrix_csv_patcher.rs` le salta in estrazione e
   in applicazione. Le frasi nelle stesse righe VAR («Game Mode : ») si traducono.
3. **Output del traduttore con escape spuri**: «\C[10]Cursed Mode» tornò come
   «\[\\C[10]\]» e passava il controllo dei codici perché «\C[10]» c'era ancora.
   `hasStrayEscapes`: scartato, la riga resta inglese (retry a ogni run).

**Riapplicare.** `apply_hendrix_translations` leggeva il CSV già tradotto e i valori
vecchi sopravvivevano a un nuovo run. Ora parte da `{csv}.gsbak` quando esiste.

**Fuori dal CSV.** «Quit Game» del menu titolo è scritto in
`js/plugins/bunchastuff.js`: resta inglese.

**Misure.** CSV 24.013 righe, 21.583 con `it`; vuote: marcatori di mappa
(`-MAP…-`), righe di soli codici, variabili/file. Restore verificato: md5 di tutti
i 4.282 file identico allo snapshot, salvo `debug.log`, `save/config.rmmzsave`
(impostazioni del gioco) e il checkpoint `.gsprogress_it.json` lasciato apposta.

---

## Godot — The Incident at Galley House: l'italiano entra nel `.pck` (13/12/2026)

**Il metodo giusto per Godot con un `*.en.translation`.** Il testo del gioco sta
in `text/galley.{en,de,fr,jp,zhcn}.translation` dentro `galleyhouse.pck`
(Godot 4.6, pack v3, non criptato). Si traduce l'inglese e lo si mette al posto
dell'inglese: nessuna voce da aggiungere al menu lingue.

**Cosa NON funziona.**
- `runtime-hook` (`gs-hook`): è provato solo su Unreal (`FText::ToString`) e sulla
  cattura GDI; Godot disegna col suo renderer. Dichiarava «attivo» e non
  traduceva nulla (il menu restava inglese).
- Un `.pck` di override accanto all'exe (`create_godot_translation_pck`): questo
  binario è compilato senza path override (`--main-pack … compiled without support
  for path overrides`), quindi non lo carica. L'override resta valido solo se un
  Godot lo supporta: qui no.

**Formato `.translation`.** RSRC, classe `Translation`, proprietà `messages` =
Dictionary `[contesto, msgid] → [testo, plurali…]`; ogni stringa è tag u32
(0x2C), lunghezza u32 con NUL, byte, NUL. Si riscrive solo il corpo di
`messages`; header e coda restano identici (riscrittura senza traduzioni =
identica byte per byte sul file vero, 4.256 voci). Codice: `godot_patcher.rs`
(`parse_translation`, `build_translation`).

**Scrittura nel `.pck` senza riscrivere 1,8 GB.** Il file nuovo e una directory
nuova si AGGIUNGONO in coda; si cambia solo `dir_offset` (u64 a offset 32).
Finché quel campo non cambia il file è quello di prima. Ripristino: rimettere il
vecchio `dir_offset` e troncare alla lunghezza originale
(`galleyhouse.pck.gsbak.json`). Misurato: +1,6 MB; dopo il ripristino md5 identico
allo snapshot (`35cc59bc…`). Il gioco va chiuso (il file è aperto).

**Esito.** 3.804 stringhe uniche, ~11 min con Ollama locale; il menu mostra
«Prosegui / Gioco Nuovo / Impostazioni / Crediti / Fine Partita». Restano in
inglese le immagini con testo (titolo, `localized-textures-*`) e i dati in
`.dbjson` (suggerimenti, crediti): non toccati.

**Nel codice.** `lib/godot-translate.ts` (checkpoint come Hendrix, controllo dei
tag BBCode/`%s`/`{var}`), ramo Godot in `components/game-detail-client.tsx`,
ripristino in `string_it_restore.rs` (`scan_godot_pck`).

### Il piano conta i `.locres` del gioco prima di scegliere (17/12/2026)

**Il fatto.** Il filtro dei `.locres` di motore (10/12) agiva solo dentro
l'estrazione, cioè dopo aver letto tutti i pak. Ora `plan_translation` chiama
`census_locres` (`unreal_iostore.rs`), che legge **solo gli indici**: i `.utoc`
e la coda di ogni `.pak` (footer, indice, Full Directory Index con seek), mai i
dati. Se tutti i contenitori si leggono e i `.locres` del gioco sono zero,
`unreal-locres` va dopo `runtime-hook` con `skip_reason: "no-game-locres"`, e
il ramo Unreal non lancia più `extract_iostore_localization`. Un contenitore
illeggibile (indice cifrato, formato inatteso) vale «non si sa»: l'ordine resta
quello di prima.

**Misura.** Banco del piano sui 14 giochi installati: 1–4 s in tutto. Cambia
solo DREAD FLATS (`unreal-locres` → `runtime-hook`), più When Sirens Fall
Silent Playtest, nuovo nel banco, con lo stesso esito: i suoi `.pak` hanno solo
`Localization` di motore e plugin, e il testo sta in `TextTranslated` (vedi
sotto). Lettura dell'indice v10+ provata su quei pak veri; quella legacy (v8)
con i pak scritti da `create_pak_v4`.

**Cosa si perde.** Con zero `.locres` del gioco non si prova più per primo il
ripiego sui `.uasset` di localizzazione dentro l'estrazione: su When Sirens
apriva 3.566 asset audio.

**Ren'Py e GameMaker (17/12/2026).** Stessa regola, due sonde in più:
- Ren'Py conta i copioni `.rpy` sciolti sotto `game/` (non `tl/`, non i nostri
  `gs_*`) più quelli elencati negli indici di `game/*.rpa` (`rpa_names`, solo
  header e indice). Zero copioni, cioè solo `.rpyc`: `renpy-tl` va dopo il
  runtime con `no-rpy-sources`. Scarlet Hollow (D:): 199 copioni negli `.rpa`,
  34 ms.
- GameMaker: se non c'è `data.win`/`game.unx`/`game.ios` (dati dentro l'exe),
  il percorso GameMaker del workflow non ha da dove partire: `generic-workflow`
  va dopo il runtime con `no-data-win`. DELTARUNE demo (D:) ha il suo `data.win`.

Né l'uno né l'altro caso «zero» è stato visto su un gioco installato: i due
zeri misurati erano cartelle rimaste dopo una disinstallazione
(`E:/…/ScarletHollow` con solo i nostri file, `C:/…/DELTARUNEdemo` con solo
`data.win.bak`). Le altre famiglie (Visionaire, Tyrano, Hendrix…) non hanno
ancora una sonda.

## Unreal — Townfall e When Sirens Fall Silent Playtest: l'italiano c'era già (13/12/2026)

**Il fatto.** Due giochi Unreal del banco non servono a misurare String it verso
l'italiano, perché l'italiano lo hanno già.

- **SILENT HILL: Townfall** (E:, 71 GB, `pakchunk*-Windows.pak/.utoc`): la pagina
  dice «Italiano: già presente» dalle lingue dello store (13 lingue). Non
  avviato.
- **When Sirens Fall Silent Playtest** (D:, UE5, IoStore, `pakchunk0_s1..s31`):
  anche qui «Italiano: già presente», e il pulsante si ferma su un dialogo
  «Traduci comunque». A prima vista sembrava sbagliato, perché nei `.pak` ci
  sono solo `Localization/*/en/` del motore e dei plugin. Invece è giusto: lo
  sviluppatore è italiano e il testo del gioco sta in un asset proprio,
  `/Game/Localization/TextTranslated` (1,5 MB), con inglese e italiano uno
  accanto all'altro in UTF-16 (5.023 stringhe UTF-16, 6.428 ASCII).
  I 3.566 asset `Localization/en-US/*.uasset` NON sono testo: sono audio Bink
  (`BINKA`, classe `SC_Dialogue`), cioè il doppiaggio.

**Cosa ha fatto il pulsante con «Traduci comunque».** `unreal-locres` ha
trovato un `Game.locres` con 1 voce, l'ha tradotta e ha scritto la tripletta
`WhenSirensFallSilent_GameStringer_it_P.pak/.utoc/.ucas` più
`GameStringer_LEGGIMI.txt`. Il riepilogo dice «1 stringhe scritte nei file del
gioco (100% riuscito)»: il 100% è su ciò che ha estratto, non sul testo del
gioco. Prima ha aperto tutti i 3.566 asset audio («UAsset magic non trovato…
0 stringhe leggibili») e li ha copiati in `GameStringer/uasset_cache/`.

**Ripristino.** «Ripristina file originali» toglie la tripletta, il LEGGIMI e
`translation_session.json`. Confronto dimensione+data di tutti i file con lo
snapshot: identici. Resta solo `GameStringer/uasset_cache/` (3.566 asset +
`chunk_map.json`), fuori dalla cartella di contenuto del gioco.

**Da sistemare (non fatto).**
1. Un risultato con 1 stringa non è «100% riuscito»: va detto che il testo
   del gioco non è stato trovato.
2. La cache degli asset andrebbe tolta dal ripristino, o non creata quando
   da un asset si leggono 0 stringhe.
3. Un banco Unreal valido deve essere un gioco senza italiano.

**Come rifarlo.** Snapshot dimensione+data (sono troppi GB per l'md5):
`find . -type f -printf '%s %T@ %p\n' | sort -k3 > before.txt`, poi lo stesso
dopo il ripristino e `diff`.

### La prova a secco: 20 righe prima di scrivere (17/12/2026)

**Il fatto.** Hendrix e Visionaire applicano al gioco a blocchi durante la
traduzione, Danganronpa ricostruisce il WAD con quello che c'è, e RPG Maker,
dopo tre blocchi vuoti, applicava comunque. Un traduttore che va male lo si
scopriva quindi dopo averlo lasciato scrivere. Ora, dopo l'estrazione, i
cinque flussi traducono 20 righe prese lungo tutta la lista con la stessa
funzione del giro intero (`lib/string-it/preflight.ts`, `runPreflight`) e le
passano alla validazione del motore. Se meno di metà è tradotta e accettata,
il giro si ferma con `PreflightError` prima di toccare un file, e il pulsante
dice il motivo: traduttore che non risponde, testo restituito com'era
(lingua di partenza sbagliata?), codici o segnaposto rotti. Le righe buone
della prova restano tradotte: non si paga due volte.

**Dove.** RPG Maker, Hendrix, Danganronpa, Tyrano, Visionaire. Ren'Py no:
scrive i file `tl/` solo alla fine, e il suo freno (tre blocchi senza una
riga cambiata) si ferma già prima. Unreal (`upgradeUEWithAI`), Unity statico
e il workflow generico in Rust non hanno ancora la prova.

**Sul campo (17/12/2026, Look Outside, build di sviluppo).** Indirizzo Ollama
puntato a una porta chiusa (la barra dell'app diceva «Ollama spento»), poi
String it. La prova è PASSATA e il giro è andato avanti (19.503/21.081, 51
righe nuove sopra il checkpoint da 19.452): Hendrix su questa macchina usa il
backend cloud, non Ollama, quindi il traduttore rispondeva davvero. App chiusa
prima del primo salvataggio (ogni 400 righe): `game_messages.csv` e il
checkpoint identici a prima (md5 e data). Due lezioni: per far tacere il
traduttore bisogna sapere quale backend usa il motore (impostazione globale
cloud/Ollama, non solo l'indirizzo Ollama); e su una ripresa le righe ancora da
fare sono quelle difficili, eppure qui la prova è passata.

**Secondo giro (stesso giorno), motore AI di Hendrix su «Locale» e Ollama
irraggiungibile.** Il giro si è FERMATO: il referto dice «Hendrix: errore
(Ollama avviato?)», «Prova su 20 righe: il traduttore non…»; il gioco e il
checkpoint sono rimasti identici (md5 e data). Il selettore cloud/locale sta
nelle «Opzioni avanzate» sotto String it, per motore. Trovato e corretto in
passata un difetto generale: l'avviso «Operazione fallita» diceva sempre
«Errore sconosciuto» perché leggeva l'operazione prima che l'errore fosse
salvato (`hooks/use-progress-ui.ts`, ora usa l'errore dell'evento). La
correzione non è stata rivista nell'app.

**Cosa NON è provato.** La soglia del 50% è una scelta, non una misura.

### Steam come testimone del ripristino (16/12/2026)

Dopo «Ripristina file originali», su un gioco Steam il pannello offre
«Verifica con Steam»: apre `steam://validate/<appid>` e aspetta l'esito.

**Misurato su Look Outside.** Durante la verifica `StateFlags` nel
`appmanifest_*.acf` resta `4` dall'inizio alla fine (solo la data del file
cambia): non serve a capire quando Steam ha finito. Il segnale giusto è
`<Steam>/logs/content_log.txt`, che scrive «Start validating appID N on
BuildID B», una riga «Validation: …» per ogni file corretto e alla fine
«AppID N scheduler finished : removed from schedule (result No Error, …)».
La verifica di Look Outside (1,2 GB) è durata 3 s; Steam ha accorciato
`debug.log`, un file di log del gioco, e nient'altro: il ripristino era pulito.

**Come si legge.** `string_it_steam_state` trova il manifest dalla cartella
(`steamapps/common/<dir>` → l'`.acf` con quell'`installdir`) e restituisce
appid, `buildid`, `UserConfig.language` (la lingua in cui Steam avvia il
gioco: servirà a FN-02) e la lunghezza attuale del content_log. Il pannello
apre la verifica e legge solo le righe scritte dopo quel punto
(`string_it_steam_validation`), ogni 2 s, per al massimo 15 minuti. La cartella
del log si ricava da `LauncherPath` del manifest.

**Nell'app (stesso giorno).** Look Outside, build di sviluppo: «Ripristina»
ha rimesso `save/config.rmmzsave` dal `.gsbak`, è comparso «Verifica con
Steam», premuto: «Steam sta ricontrollando i file del gioco…» e, 4 s dopo,
«Steam ha verificato i file: No Error.» (content_log: 14:14:22 → 14:14:26).
`game_messages.csv` e la ripresa intatti.

**Non provato.** Un esito diverso da «No Error», né cosa scrive Steam quando
un file è mancante.

## GameMaker — DELTARUNE demo: String it sceglie il modello sbagliato (13/12/2026)

**Il fatto.** Il percorso rapido GameMaker (`execute_complete_workflow` →
`gm_translate_batch` in `prediction_tool.rs`) si sceglie il modello Ollama da
solo con `detect_ollama_model`. Cerca i prefissi `qwen3:`, `mistral`, `glm4`
e `lfm2`, e se non ne trova nessuno prende il primo modello che non sia llava.
Qui ha preso `qwen3.5:35b-a3b`: 23,7 GB, di cui solo 14 GB in memoria video,
`qwen3.5:` non corrisponde a `qwen3:`. Risultato: circa **40 stringhe/min**,
cioè ~2,5 ore per le 6.121 stringhe del capitolo 1. Galley House, con
`gemma4:e4b` passato dal TS, andava a ~350/min.

Il selettore giusto esiste già: `pick_best_translation_model` in
`offline_translation.rs`, corretto il 03/08 dopo lo stesso errore su Foolish
Mortals. `detect_ollama_model` non è mai stato allineato.

**Altre cose viste nello stesso giro.**
- Un giro di novembre aveva lasciato `lang/lang_ja_ch1.json` modificato con il
  suo `.bak`. Il pulsante «Ripristina file originali» lo ha rimesso a posto:
  dimensione 700.437 byte, data 15/11, `.bak` sparito.
- Prima di partire il pulsante apre il dialogo «Analisi Predittiva — analisi
  scaduta (662h fa)» e chiede di scegliere. È un clic in più dentro il clic
  unico.
- Si traduce solo il capitolo 1 (`lang_en_ch1.json`, 6.241 chiavi). Il
  capitolo 2 non ha un `lang_en.json`: l'inglese sta in `data.win`.

**Esito del giro (13/12/2026, 15:08 → 17:23).** String it ha scritto
**2.946 stringhe su 6.121 (48%)** in 132,8 min e l'ha dichiarato lui stesso:
«Traduzione incompleta: 2946 scritte su 6121, 3175 rimaste com'erano». Nel
file `lang_ja_ch1.json` risultano 2.912 chiavi diverse dal giapponese
originale e 358 uguali all'inglese (nomi e sigle). Sotto il 95% della soglia
«regge»: **non passa**. Il motivo più probabile è il modello lento (sopra); la
causa dello stop a metà non è stata letta nei log e va ricontrollata.

**Schermo: non verificato.** Il gioco legge l'italiano solo se gira in
giapponese (`global.lang`, scelta da `os_get_language`). Né la domanda iniziale
(«start from Chapter 1?»), né la scelta capitolo, né il menu di gioco (ITEM /
STAT / CELL) hanno una voce per la lingua: avviato dal pulsante «Gioca» il gioco
resta in inglese e mostra «Kris, if you do not wake up, we will be late for
school!». Il passo manca nel piano di String it: o forza la lingua, o dice
all'utente come ottenerla. Da risolvere prima di poter contare DELTARUNE nel
banco.

**Ripristino: pulito.** «Ripristina file originali» ha riportato
`lang_ja_ch1.json` allo stesso md5 dell'istantanea (`6222d634…`), con `.bak`
sparito. Unica differenza: `steam_appid.txt` (7 byte), scritto dal pulsante
«Gioca» al lancio, non da String it.

**Per chi guida il gioco in automatico.** I tasti inviati in raffica
(`Return` ripetuto) bastano per i dialoghi, ma i menu a cursore perdono i
movimenti: serve un tasto tenuto premuto ~0,2 s per ogni passo.

**Indagine del 13/12 (nessuna correzione ancora).** (1) Nel repo non c'è nessun
passo che porti il gioco in giapponese: il kit di prova del 28/07 dice solo
«imposta il giapponese», e l'unico interruttore noto è il debug
`[C] Switch Language` dentro `data.win`, non raggiungibile da un utente.
(2) Anche in giapponese l'italiano uscirebbe con caselle vuote sugli accenti:
`fnt_ja_main`/`fnt_ja_small` non hanno lettere accentate (ADR-005); la scheda
«Glifi GameMaker (data.win)» esiste ma il piano di String it non la usa per
DELTARUNE. (3) Il perché delle 3.175 stringhe lasciate: dal codice sono due
cause, risposta del modello incompleta e codici di controllo persi
(`gm_codes_lost`, tenute in originale); il conteggio per causa finiva nel
pannello, cancellato dal ripristino. Al prossimo giro va copiato prima di
ripristinare.

**Corretto (13/12/2026).** `detect_ollama_model` ora chiama
`pick_best_translation_model` (hy-mt > translategemma > gemma4 > gemma3 >
qwen3 > llama3; mai llava). Con i modelli installati qui sceglie l'hy-mt 7B
invece del qwen3.5 35B. Compila (`cargo check`); velocità reale ancora da
misurare con un giro.

### DELTARUNE: si scrive nel file che il gioco mostra (16/12/2026, FN-02)

**Il fatto.** Con Windows in italiano o inglese DELTARUNE gira in inglese, e il
testo del capitolo 1 lo legge da `lang/lang_en_ch1.json`. Prova: cambiata la
riga dell'introduzione `DEVICE_CONTACT_slash_Step_0_gml_6_0` («ARE YOU THERE?»)
in «PROVA GS?», il gioco l'ha mostrata subito dopo «start from Chapter 1? Yes».
Quindi lo slot raggiungibile è il file inglese, non `lang_ja_ch1.json`, che
serve solo con Windows in giapponese e non ha un menu che ci porti.

**Corretto.** `find_json_lang_dir` ora scrive nel file `lang_en*.json` (il
gemello `lang_ja*` resta solo il segno del formato). L'inglese originale va in
`lang_en*.json.bak` una volta sola, e la sorgente si legge sempre da lì
(`pristine`), così un secondo giro non ritraduce l'italiano. Il ripristino di
String it riconosce ogni `lang/lang_*.json.bak`. Il suggerimento «scegli
Japanese» non esce più, perché il backup non è più `lang_ja`.

**Provato sul gioco.** Con il codice nuovo (`patch_json_lang_files` sulla
cartella vera, una riga): il gioco ha mostrato «CI SEI LASSU'?» al posto di
«ARE YOU THERE?». Poi il ripristino di String it (`restore_all`) ha rimesso
`lang_en_ch1.json` allo stesso md5 (`136afbd2…`), `.bak` sparito.

**Accenti: nessun font di DELTARUNE li ha.** Letti i 13 font di `data.win`
(`gm_font::leggi_font`): `fnt_main`, `fnt_mainbig`, `fnt_small`,
`fnt_dotumche` e gli altri inglesi coprono solo 32–127; i `fnt_ja_*` hanno
~1.700 glifi ma nessuna lettera accentata. Prova a schermo: «è à ù ò ì» non si
vede e «PERCHÉ» diventa «PERCH». Lo slot inglese non peggiora niente; gli
accenti restano il lavoro di FN-03 (glifi nel piano).

**Non provato.** Il resto del capitolo 1 (dialoghi con `fnt_main`) a schermo,
e il capitolo 2, che non ha `lang_en.json`.

### DELTARUNE: accenti scritti come il font li sa fare (16/12/2026, FN-03)

**Provata l'iniezione di glifi, ed esclusa per i font latini.** Anteprima di
`gm_inject_glyphs` (nessuna scrittura) sui font del gioco con `àèéìòùÀÈÉÌÒÙ`:
ci starebbe nelle texture, ma nei sei font latini (`fnt_main`, `fnt_small`, …)
le celle libere sono i simboli `{ } @ ` ^ = < > ;`, alti 4 px su 13. Le
lettere verrebbero disegnate a 4 px: illeggibili, e `È É Ì` saltate. Nei
`fnt_ja_*` invece entrerebbero a grandezza piena, ma quei font si vedono solo
con Windows in giapponese.

**Scelto: ripiego dichiarato.** Prima di scrivere `lang_en*.json` si leggono i
font latini da `data.win` (`latin_font_coverage`: lettere che hanno *tutti* i
font senza kanji). Ogni lettera che manca e ha una forma disegnabile si scrive
come la scrive una macchina da scrivere italiana: `è → e'`, `À → A'`, `ç → c`,
`« » “ ” → "`, `… → ...`, `’ → '`. Se il font ha la lettera, resta com'è. Il
conteggio delle righe toccate arriva nel referto (`folded_strings` → toast
`stringItResult.fontFolded`).

**Provato sul gioco.** Riga dell'introduzione scritta dal codice nuovo con
«PERCHÉ È GIÀ LÌ?»: nel file è diventata «PERCHE' E' GIA' LI'?» e il gioco l'ha
mostrata intera. Prima, con le lettere vere, «PERCHÉ» diventava «PERCH».
Ripristinato dopo (md5 `136afbd2…`).

**Resta aperto.** Le lettere vere nei font latini, che richiederebbero di
allargare l'atlante (spostare gli offset di `data.win`) invece di riusare celle.
Gli altri motori (Danganronpa) non passano ancora da questo controllo.

### Dove scrive ogni motore, e se il giocatore lo vede (16/12/2026, FN-02)

Giro sul codice dopo la correzione di GameMaker: per ogni patcher, in quale
lingua finisce l'italiano e cosa deve fare il giocatore per vederlo.

| Motore / metodo | Dove scrive | Il giocatore lo vede | Dove sta |
|---|---|---|---|
| GameMaker (`lang/*.json`) | file inglese, originale in `.bak` | subito | `find_json_lang_dir` |
| GameMaker (`data.win` STRG) | testo originale, sul posto | subito | `patch_data_win` |
| Unreal (`.locres` in pak mod) | cultura `it` **e** override `en` | subito (anche con Windows non italiano) | `unreal_localization.rs`, «override inglese» |
| Ren'Py monolingua | `tl/<lingua>/` + `gs_language.rpy` (`config.language`) | subito | `write_language_activator` |
| Ren'Py con lingue sue | `tl/<lingua>/`, nessun attivatore | dal menu lingue del gioco | stessa funzione: non scavalca la scelta del giocatore |
| Hendrix (Look Outside) | nuova colonna CSV + `Default Language` | subito (config salvata con `.gsbak`) | `enable_hendrix_localization` |
| Unity statico (tabelle) | una lingua del gioco, la meno diffusa con la stessa scrittura | dal menu, scegliendo quella lingua (UI-03 lo dice nel referto) | `unity_static::choose_replaced` |
| Unity XUnity, gs-hook, Godot | a runtime | subito | — |
| RPG Maker, Visionaire, Tyrano, Wolf, Danganronpa | testo originale, sul posto | subito | i rispettivi patcher |

**Conclusione.** L'italiano irraggiungibile era solo GameMaker (`lang_ja`). Nei
due casi «dal menu» è una scelta voluta: Unity statico non cancella una lingua
che il gioco mostra di default, Ren'Py non forza la lingua a chi ha un menu.

**Rischi non misurati.**
- Ren'Py con lingue sue: se il menu lingue è scritto a mano (pulsanti
  `Language("french")`) e non elenca `renpy.known_languages()`, la nuova
  lingua non compare. Scarlet Hollow la mostrava; un gioco con menu fisso non
  è ancora stato provato.
- Unity statico: con Windows italiano molti giochi Unity partono dalla lingua
  di sistema e ricadono sull'inglese. Sostituire l'inglese renderebbe
  l'italiano visibile subito, ma toglierebbe l'inglese finché non si ripristina.
  Oggi si sceglie di non farlo.

### Sonde del piano per Tyrano, Hendrix e Visionaire (16/12/2026, AR-03)

Dopo Unreal, Ren'Py e GameMaker, il piano sonda anche gli ultimi tre metodi
statici, leggendo solo nomi e indici:

- `tyrano-asar`: conta i `.ks` nell'indice di `resources/app.asar` (o in
  `resources/app/`), senza leggere i copioni (`ks_script_count`). Il piano
  manda a questo metodo **ogni** gioco Electron o NW.js: un'app web qualunque
  ha zero `.ks`, e ora va dopo il runtime con `no-ks-scripts`.
- `hendrix-csv`: c'è `game_messages.csv` (in radice o in `www/`)? Se no,
  `no-messages-csv`.
- `visionaire-vis`: c'è il `.vis` (da `config.ini` o nella cartella)? Se no,
  `no-vis-file`.

Banco del piano sui 14 giochi installati (1,7 s): nessun cambio, Look Outside
parte ancora da `hendrix-csv`. Nessun gioco Tyrano o Visionaire installato: il
caso zero per loro è provato solo dai test.

## Scarlet Hollow (Ren'Py): terza riga del banco che regge (16/12/2026)

Corsa intera con String it su `D:` (83.534 righe), Ollama locale `gemma4:e4b`,
ripresa da un checkpoint di prove vecchie con 43.582 righe già fatte.

- **Il modello ragionava di nascosto.** `gemma4` scriveva centinaia di token
  di ragionamento prima di ogni riga: 3,0 s a riga su 25 righe vere, contro
  0,55 s con `"think": false` nella richiesta a Ollama (stessa resa).
  L'opzione ora è in tutte le chiamate di `offline_translation.rs`; `hy-mt`,
  `translategemma` e `qwen3.5` la accettano. Ritmo misurato in corsa:
  circa 300 righe al minuto, contro 0 nei primi 10 minuti della corsa prima.
- **Prima corsa: 79.272 / 83.534 (94,9%).** Le 4.262 righe perse erano quasi
  tutte narrazione in corsivo `{i}…{/i}` e scelte `{i}• …{/i}`: il modello
  toglieva i tag di bordo e la guardia dei codici scartava la riga.
- **Tag di bordo fuori dal modello** (`splitEdgeTags` in
  `lib/renpy-translate.ts`), come per GameMaker: i tag che aprono la riga e
  quelli che la chiudono si tolgono prima e si rimettono dopo. I tag interni
  (`{b}{i}lot{/i}{/b}`) restano al modello e alla guardia. Seconda corsa, solo
  sulle righe rimaste, in circa 15 minuti: **81.902 (98,0%)**.
- **A schermo:** menu principale in italiano («Informazioni generali sul
  gioco», «Unisciti al nostro Discord!»). I dialoghi non sono stati visti: la
  finestra di Ren'Py accetta solo clic veri, non quelli in background.
- **Ripristino:** pulito, ma il gioco avviato riscrive da solo 122 file di cache
  (`game/cache/*.rpyb`, `renpy/**/__pycache__/*.pyc`) e aggiunge `log.txt`;
  esclusi per nome insieme al nostro checkpoint, come `debug.log` per Look
  Outside. Per i Ren'Py la foto va presa dopo un primo avvio del gioco.
- **Difetto visto:** al rilancio il pulsante chiede «Italiano è già presente»
  perché vede la `tl/it` scritta dalla corsa prima. Va riconosciuta come nostra.

## DELTARUNE demo (GameMaker): seconda riga del banco che regge (16/12/2026)

Corsa intera con String it, traduttore Ollama locale (`hy-mt1.5` scelto da
`pick_best_translation_model`). Il percorso GameMaker traduce in lotti da 10 con
i codici mascherati in `[[n]]`; una riga con codici diversi dall'originale resta
in inglese (protezione dai blocchi del dialogo, invariata).

- **Prima corsa: 4.318 / 6.121 (70,5%).** Le righe perse erano quasi tutte
  frasi normali con codici. Prova a mano su 30: il modello perde i segnaposto
  soprattutto ai bordi (`\E1` del ritratto in testa, `/`, `%`, `/%` in coda) e
  a volte tutti quelli di un lotto.
- **Codici ai bordi fuori dal modello** (`gm_placeholder::split_edge_codes`):
  la loro posizione è certa, si tolgono prima e si rimettono dopo. In coda solo
  terminatori, pause e `\X`; `&` resta nel corpo.
- **Secondo giro a fine corsa**, riga per riga: prima col modello principale,
  poi col secondo installato (`translategemma:12b`). Simulato su 200 righe
  perse: 79 passano già col lotto, 63 al tentativo singolo, 54 col secondo
  modello, 4 perse. **Raggruppare per modello conta**: alternarli riga dopo
  riga costringeva Ollama a ricaricarli e il ritmo è sceso da 146 a 45
  stringhe al minuto. Seconda corsa: 5.364 (87,6%).
- **Anche le righe senza risposta o identiche** entrano nel secondo giro:
  313 frasi senza codici («* Rudinn drew near!») restavano in inglese a blocchi
  di dieci (risposta del lotto illeggibile) o tornavano uguali e venivano contate
  come tradotte. Quarta corsa: **5.832 (95,3%)**, 0 righe con codici diversi.
- **A schermo:** introduzione del capitolo 1, «SEI LI'?», «SIAMO FORSE…».
- **Ripristino:** identico alla foto con hash (160 file), nessuna esclusione.
- **Limite:** solo capitolo 1. Il capitolo 2 non ha `lang_en.json` (c'è solo
  `lang_ja.json`, 13.031 chiavi): l'inglese sta in `data.win`. Anche la
  schermata di scelta del capitolo resta in inglese.
- Restano 126 righe con minuscole non tradotte (es. «* Kris.../%», «* No./»)
  più nomi e sigle che in italiano restano uguali.

## Look Outside (Hendrix): prima riga del banco che regge (16/12/2026)

Corsa intera con String it, traduttore cloud, ripresa dal checkpoint di corse
precedenti (21.081 frasi uniche, 19.452 già tradotte).

- **Prova a secco bocciava un traduttore buono.** In ripresa le 20 righe di
  prova venivano solo dalle 1.629 rimaste: nomi («Ernest», «Audrey»),
  esclamazioni («No», «Oh!»), righe piene di codici. Il traduttore le
  restituiva uguali, risultato «unchanged, 1/20», corsa fermata. Ora
  `runPreflight` pesca da tutte le righe del gioco (fatte comprese) e tiene come
  tradotte solo quelle ancora da fare. Vale per Hendrix, RPG Maker,
  Danganronpa, Tyrano, Visionaire.
- **Le graffe `{Kitchen Knife}` sono termini del gioco.** «Find
  \C[03]{Kitchen Knife}\C[0].» tornava come «Trova \C[03]{Coltello da
  cucina}\C[0].», scartata perché la graffa è un codice. 533 righe rimaste
  avevano graffe. `acceptOfflineTranslation` ora rimette le graffe
  dell'originale, nello stesso ordine, quando sono tante quante; poi ricontrolla
  i codici. Da 19.736 (93,6%) a 20.280 (96,2%).
- **I conteggi di Hendrix erano sbagliati.** Il toast diceva 21.588/21.081:
  `applied` conta le righe del CSV (24.013 con i doppioni), `total` le frasi
  uniche. Ora il rapporto è frasi tradotte / frasi uniche. Danganronpa, Hendrix
  e Godot non passavano da `setAutoTranslateResult` e il referto restava senza
  conteggi: ora chiamano `recordRunCounts`.
- **A schermo:** menu del titolo («Gioco Nuovo», «Prosegui», «Opzioni») e
  scelta della modalità («Modalità Esploratore», «Modalità sopravvivenza») in
  italiano con gli accenti. Restano in inglese «Quit Game» e le descrizioni
  delle modalità: il gioco le legge da `data/Items.json`, non dal CSV, anche se
  il CSV le contiene tradotte. Non si entra in partita per la prova: la
  modalità Esploratore salva da sola.
- **Ripristino:** «Ripristina file originali», poi
  `bench-snapshot.js diff --hash --expect-clean --ignore
  "game_messages.csv.gsprogress_it.json,debug.log"`: identica alla foto (4.282
  file). Il checkpoint era già nella cartella prima della corsa.
- **Restano 801 righe vuote:** nomi ed esclamazioni che in italiano restano
  uguali (il filtro scarta tutto ciò che torna identico, perché un tempo il
  cloud guasto restituiva l'inglese) e frasi con codici che il traduttore sposta.

## Gabriel Knight 2 (Sierra, DOSBox): String it traduce i file di configurazione (13/12/2026)

**Il fatto.** Motore «Unknown», 904 file, 3,1 GB, 760 filmati. String it
(`generic-workflow`, modello scelto dal selettore nuovo: 338 stringhe in 21
min, contro ~40/min di prima) ha scritto 253 stringhe su 338 (75%) in **tre
file che non sono testo del gioco**: `GK2/INSTALL.TXT` (testo
dell'installatore DOS), `GK2/RESOURCE.CFG` e `SierraLauncher.ini`.

**Il danno.** Ha tradotto chiavi e valori di configurazione: `Memoria minima`,
`luminosità`, `mouseDrv = NESSUNO`, `[Launcher] → Pulsanti numerici`, e nel
comando di avvio `-c exit` è diventato `-c uscita`. Il gioco non sarebbe
partito. Il testo vero di GK2 sta nei `RESOURCE.*` SCI e non è stato toccato,
quindi a schermo non ci sarebbe stato italiano nemmeno col lancio riuscito:
**schermo non provato, lancio non tentato** per non rompere DOSBox.

**Ripristino: pulito.** Stessa lista file e dimensioni dell'istantanea
(`before_GK2.txt`).

**Da fare.** Il percorso generico non deve mai scrivere `.cfg`/`.ini`/`.conf`
né i comandi di avvio; e per un gioco senza motore riconosciuto, «75%
scritto» su file di configurazione non va contato come traduzione.

**Corretto (13/12/2026).** Nel percorso generico, con motore sconosciuto, la
scansione non prende più `.ini`/`.cfg` (`prediction_tool.rs`, ramo `_` di
`scan_extensions`). I rami per motore noto restano com'erano. `cargo check`
passa; non rifatto il giro su GK2. Resta `INSTALL.TXT` (testo dell'installatore
DOS, `.txt`): innocuo per l'avvio ma non è testo del gioco.

**Guardia sulla scrittura (17/12/2026).** La correzione sopra agiva sulla
scansione e solo per i motori sconosciuti: Unreal e GameMaker scansionano
ancora `.ini`, Godot `.cfg`. Ora lo stadio 6 del percorso generico chiede a
`write_guard.rs` prima di scrivere: niente file di configurazione, script o
binari (`.ini .cfg .conf .bat .exe …`, `steam_appid.txt`), e niente
sostituzione di stringhe che sembrano `chiave = valore`, opzioni (`-c`,
`--fullscreen`, `/NOSOUND`) o percorsi. I file e le stringhe saltati si
contano nell'esito dello stadio. Test con le righe di GK2; giro reale non
rifatto.

**Giro reale rifatto (19/12/2026).** String it su GK2 (`generic-workflow`,
Ollama locale, ~20 min): 309 stringhe estratte da un solo file, 5 scritte
(1%, sotto la soglia: giusto, non è testo del gioco). Diff con hash
(`bench-snapshot.js --hash`): cambiato **solo** `GK2/INSTALL.TXT`;
`RESOURCE.CFG`, `SierraLauncher.ini` e il comando di avvio intatti. La guardia
tiene. Ripristino: identico agli hash, e il pannello ha detto «Cartella uguale
alla foto (904 file)» (AR-04). Resta: `INSTALL.TXT` è il testo
dell'installatore DOS, non del gioco; il testo vero sta nei `RESOURCE.*` SCI,
che nessun metodo legge.

## Unreal — DREAD FLATS: String it non scrive nulla e passa all'OCR (13/12/2026)

String it su DREAD FLATS (Unreal, senza italiano: banco valido) ha trovato
il pacchetto di localizzazione ma ha dichiarato «Nel gioco non è stato
possibile scrivere nulla» e ha proposto l'OCR a schermo. Cartella del gioco
identica all'istantanea (37 file): niente da ripristinare. Il giro conta come
**non regge** (0% scritto); l'unica via funzionante resta l'OCR con overlay
(vedi sopra), che non è una traduzione nei file.

### Dallo schermo ai file: dove sta il testo che l'OCR legge (17/12/2026)

**L'idea.** Quando il metodo del motore non trova nulla, l'OCR non deve per
forza restare un overlay: ciò che il gioco *disegna* sta quasi sempre in un
file. Le righe lette dallo schermo si cercano nei file del gioco e dicono quale
asset le contiene, in che codifica, e se le altre lingue stanno lì accanto.
`scripts/screen-locate.js` (test `__tests__/lib/screen-locate.test.ts`) legge le
`FString` di Unreal (lunghezza + testo, lunghezza negativa = UTF-16) e cerca
ogni riga in modo esatto, per contenimento o approssimato (Dice sui bigrammi:
l'OCR sbaglia una lettera). Dove non trova dice «nessuna».

**Misura su DREAD FLATS** (UE5, IoStore da 13 GB, Oodle, non cifrato). Dei
`.locres` esiste solo `Engine`: 0 testi del gioco. Con `retoc get` per chunk
(`retoc list --path --size` dà gli ID; `get` vuole l'ID a 12 byte, non
l'indice) ho estratto 2.939 chunk, 244 MB, scartando texture, materiali e mesh;
il localizzatore ne ricava 24.257 stringhe in 1,5 s. Le tre righe del menu
lette dall'OCR il 13/12 — «Play», «Continue», «DREAD FLATS: Continued» — sono
**tutte e tre una corrispondenza esatta** in
`project_A/Content/主文件夹/蓝图/多语言.uasset` (23 KB, 564 stringhe): la
tabella multilingua del gioco. Ogni voce ha una chiave e un testo per lingua
(cinese, inglese, giapponese, coreano, francese, russo, tailandese, spagnolo,
tedesco, cinese tradizionale): **nessun italiano**. Altri asset con testo vero:
`蓝图/图鉴/DT_noteDetails.uasset` (DataTable delle note, 609 stringhe, in più
lingue), `蓝图/结构体/事件条件表格.uasset` (385), `UI控件/WB_设置.uasset`.

**Cosa vuol dire.** Il gioco non è intraducibile nei file: il testo sta in
tabelle di FText dentro `.uasset` Zen, non in `.locres`, ed è per questo che
`unreal-locres` scrive 0. Esiste un metodo statico senza nome: aggiungere la
colonna italiana (o sostituire una lingua che il gioco già sa mostrare) e
rimontare.

**Limiti, detti chiaramente.**
- Solo 3 righe, tutte del menu. Non ho misurato quante righe di dialogo e di
  gioco ci stanno: serve altro OCR vero.
- Molte schermate sono testo **dipinto in texture** (diario, ricettario,
  finali, una immagine per lingua: `XY_v/UI/结尾/英`, `中/法`…). Il
  localizzatore non le trova, e va bene: per quelle resta solo l'overlay.
- Non ho scritto nulla nel gioco e il metodo non è agganciato al piano di
  String it. La scrittura (Zen → legacy con `retoc to-legacy`, modifica delle
  FText, `to-zen`, tripletta `_P` del `retoc_wrapper`) è da fare e da provare.
- Su questa macchina `git bash` ha finito i fork durante 2.943 `retoc get` in
  parallelo (4 chunk mancanti); il resto gira da PowerShell.

### DREAD FLATS: italiano a schermo dalla tabella delle lingue (17/12/2026)

**Il fatto.** Il menu principale di DREAD FLATS mostra Gioca, Continua,
Opzioni, «DREAD FLATS: il seguito», Esci: visto due volte, con il gioco
avviato da Steam e catturato con `PrintWindow`. È il primo testo italiano in
questo gioco, che fino a ieri non reggeva (0 testi scritti).

**Come.** `多语言.uasset` è un DataTable a una sola export, con proprietà
*unversioned* (nessuna dimensione per campo da correggere). Ogni riga ha 14
campi: due a zero, poi un FText per lingua — 2 cinese, **3 inglese**, 4
giapponese, 5 coreano, 6 francese, 7 russo, 8 tailandese, 9 spagnolo, 10
tedesco, 11 cinese tradizionale, 12 e 13 vuoti. Ogni FText è di storia Base:
namespace vuoto, chiave GUID, testo sorgente. Il gioco gira in inglese, quindi
scrivere l'italiano nel campo 3 basta.

```powershell
# da C:\GIT\GameStringer (PowerShell: git bash esaurisce i fork)
$R = "$env:APPDATA\GameStringer\tools\retoc\retoc.exe"
& $R to-legacy --filter "多语言" --no-shaders "<gioco>\project_A\Content\Paks" <legacy>
node scripts/ue-language-table.js dump  "<legacy>\project_A\Content\主文件夹\蓝图\多语言.uasset"
node scripts/ue-language-table.js write "<legacy>\...\多语言.uasset" 3 <mappa.json> "<mod>\project_A\Content\主文件夹\蓝图"
& $R to-zen --version UE5_3 <mod> <out>\project_A_GameStringer_it_P.utoc
# copiare .pak .utoc .ucas in Content\Paks
```

**Misure.**
- Versione: `++UE5+Release-5.3`, letta in UTF-16 dall'eseguibile Shipping
  (il pacchetto è *unversioned*, non la porta).
- Controprova del convertitore: l'asset legacy **non modificato**, riconvertito
  con `to-zen --version UE5_3`, è identico byte per byte al chunk del gioco
  (23.384 byte). Quindi la strada legacy → Zen non introduce differenze.
- Scrittura: 29 voci su 31 cambiate (FPS e Volume restano uguali), +264 byte.
  Si aggiornano solo `SerialSize` della export e `BulkDataStartOffset` del
  sommario, trovati per valore e non per posizione. Lo script rilegge la tabella
  scritta e rifiuta se un campo diverso da quello scelto è cambiato.
- Il container nuovo ha lo stesso ID di chunk (`35b19a54eff9f852…`)
  dell'originale, quindi lo sostituisce.
- Codifica: un FString con lunghezza positiva è **ANSI**, non UTF-8. Una voce con
  accenti va scritta in UTF-16 (lunghezza negativa), come il gioco fa già con
  «Résolution».

**Limiti.**
- Le Opzioni le ha aperte Davide a mano (un clic mandato alla finestra con
  `PostMessage` non arriva a Unreal, che legge il mouse vero): «Qualità»,
  «Sensibilità del mouse», «Oscillazione della visuale», Attivo/Disattivo sono
  a schermo, **accenti compresi**: il font del gioco ha le lettere accentate.
  Nella stessa schermata restano inglesi i pannelli dei comandi (tastiera e
  controller, immagini) e i nomi delle lingue (immagini anch'essi).
- La schermata dei comandi (Camera, Move, Run, Quit, Light up/Light down) resta
  in inglese: il localizzatore non trova 5 righe su 6, e la sesta («Interact»)
  coincide solo per caso con la tabella. È un'immagine, con ogni probabilità
  una delle texture per lingua in `XY_v/UI/中/` (`英文`, `韩`, `法`…). Per
  queste resta l'overlay OCR.
- Le note (`DT_noteDetails`, 21 righe) sono scritte lo stesso giorno con lo
  stesso script, senza modifiche: lì l'inglese è il **campo 2** (campi 1–10,
  nessun campo a zero in testa), +7.328 byte. Anche per le note l'originale
  riconvertito è identico byte per byte al chunk del gioco. La patch ora ha due
  asset; il gioco la carica e il menu resta in italiano, ma le note compaiono
  solo giocando e a schermo non le ho viste. Quindi il campo della lingua va
  letto tabella per tabella (`dump`), non preso come fisso.
- **Pannelli dei comandi, 17/12.** Non sono le texture per lingua in
  `XY_v/UI/中/` (quelle sono l'avvertenza iniziale: `英文` è 1920×1080 DXT1).
  Il modo per trovarli è leggere i `/Game/…` nel nome della mappa di
  `WB_设置`: i pannelli sono `主文件夹/美术/UI界面/摄相机/interface_41E`
  (tastiera, 355×687) e `interface_42E` (controller, 330×681). La «E» è la
  versione inglese, mentre `interface_41`/`42` sono quelle cinesi. Sono
  `PF_B8G8R8A8` con una sola mip nel `.uexp`, seguita da `SizeX, SizeY, 1`.
  Quindi i pixel si sostituiscono alla stessa lunghezza e l'intestazione non
  cambia. Le scritte vanno cancellate (alfa 0) e ridisegnate in Perpetua (`PER_____.TTF`, il
  font di Windows più vicino all'originale), alla dimensione con cui «Interact»
  ha la stessa larghezza. Ogni scritta è centrata dove stava l'originale, e
  non parte più di 4 px prima del suo inizio. La rilettura è identica al
  disegno, e le texture originali passate da `to-zen` sono identiche ai chunk
  del gioco. Script di prova (Python + Pillow, fuori dal repo):
  `tex2png.py`, `labels.py`, `relabel.py`, `png2tex.py`.
- **Avvertenza iniziale, 17/12.** `XY_v/UI/中/英文` è 1920×1080 `PF_DXT1`
  con una sola mip nel `.uexp` (1.036.800 byte). Pillow 12 legge e **scrive** il
  BC1 (`save(…, pixel_format='DXT1')`), quindi non serve un codificatore
  esterno. Il testo è stato ridisegnato in MS Gothic (`msgothic.ttc`), con il passo
  fisso misurato riga per riga sull'originale, e il colore è stato campionato
  (231,65,66). Attenzione: la sequenza `SizeX, SizeY, 1` compare anche
  nell'intestazione, quindi la coda della mip va cercata dalla fine (`rfind`).
  Controprova `to-zen` identica anche qui. La patch ora ha 5 asset.
- **Diario e finali, 17/12.** Il taccuino (`WB_notebook`) prende il testo da
  `DT_noteDetails`, che è già tradotto. Le pagine dipinte nel mondo
  (`XY_v/UI/文本/新文本/*`, 900×900 DXT5) esistono **solo in cinese**, senza
  varianti per lingua: anche in inglese il gioco le mostra in cinese e affida
  la traduzione al taccuino, quindi restano così. Le due schermate finali sono
  per lingua: `XY_v/UI/结尾/英` («Thank you for playing») e `结尾02/英`
  («Free DLC Update Plan»), entrambe 1920×1080 DXT1. Le ho ridisegnate come
  l'avvertenza, con uno script generico che trova le righe, ne misura il passo
  e prende il colore più frequente. Per il grassetto bianco serve
  `stroke_width=1`. MS Gothic ha le lettere accentate. La patch ora ha 7 asset,
  le controprove sono identiche e il ripristino è pulito.
- Fino al 17/12 sera niente di questo passava da String it: vedi la sezione seguente.
- Ripristino provato: tolti i tre file `_P`, `bench-snapshot … --hash
  --expect-clean` dice cartella identica alla foto (exit 0). La patch è stata
  poi rimessa.

### La tabella delle lingue dentro String it: `unreal-language-table` (17/12/2026)

Il metodo fatto a mano su DREAD FLATS ora è un passo del piano
(`src-tauri/src/commands/unreal_language_table.rs`,
`lib/string-it/unreal-language-table.ts`). Si applica **solo** quando il piano
ha contato i `.locres` del gioco e ne ha trovati 0 (`unreal_game_locres ==
Some(0)`). In quel caso è il primo metodo, prima del runtime. Un gioco senza
tabella lo dice in 2–3 s e il flusso prosegue come prima.

**Come trova le tabelle senza decomprimere 13 GB.**
- Ogni pacchetto Zen ha la sua classe fra gli import, come
  `FPackageObjectIndex` di tipo import di script. L'indice è CityHash64 del
  percorso in minuscolo, con `.` e `:` resi `/`, in UTF-16LE, con `1 << 62`
  nei bit alti. Per `/Script/Engine.DataTable` vale `0x71e24a29987bd1ed`, lo
  stesso letto nelle intestazioni di `多语言` e `DT_noteDetails` (test
  `data_table_class_index_matches_dread_flats`).
- Di ogni `.uasset` del gioco si decomprime solo l'intestazione: il primo
  blocco, poi `HeaderSize` (secondo u32 del pacchetto). Il pacchetto intero si
  legge solo se quegli 8 byte ci sono. Su DREAD FLATS si leggono 10 pacchetti
  su circa 2.900, e le due tabelle delle lingue escono in **2,5 s**.
- I dati dell'export partono da `HeaderSize`. La tabella è la stessa letta
  nel `.uexp` legacy (849 byte di intestazione Zen per `多语言`, 660 per
  `DT_noteDetails`). È una tabella delle lingue se ogni riga è fatta solo di
  FText, se fra i campi ci sono almeno due scritture e se un campo latino ha
  nettamente più parole inglesi degli altri. Gli altri 8 DataTable sono
  scartati: Blueprint, storie FText non gestite, tabelle con altre proprietà.

**Come scrive.**
- `retoc to-legacy --filter <percorso dopo Content/>` sull'intera cartella
  Paks, con **i nostri `_P` messi da parte**. Altrimenti retoc leggerebbe la
  tabella già tradotta invece dell'originale.
- Controprova prima di scrivere: `to-zen --version UE5_x` degli originali non
  toccati deve ridare i pacchetti del gioco **byte per byte**. Se non succede,
  la versione del motore è sbagliata e non si scrive nulla. La versione si
  legge nel `-Shipping.exe` (`++UE5+Release-5.3` in UTF-16).
- Si riscrive il campo inglese: ASCII in ANSI, accenti in UTF-16, SerialSize
  e BulkDataStartOffset trovati per valore. Poi `to-zen` e installazione di
  `<progetto>_GameStringer_<lingua>_P.{pak,utoc,ucas}`. I `_P` messi da parte
  con altri nomi tornano al loro posto. Il ripristino resta quello di sempre:
  `scan_unreal` toglie ogni `*GameStringer*_P`.
- Misurato su DREAD FLATS dal codice Rust (test ignorato `apply_real_game`,
  con le traduzioni già riviste): 52/52 testi, 50 cambiati (FPS e Volume
  restano uguali), **2,8 s**. Le due tabelle del contenitore nuovo sono
  **identiche byte per byte** a quelle della patch fatta a mano.

**Cosa non fa.** Le texture (pannelli dei comandi, avvertenza, finali)
restano a mano, perché sono pixel e non testo. Il clic su String it nell'app,
con la traduzione AI, non è ancora stato visto girare: computer-use era
bloccato.

## Esecutori Godot e Ren'Py: prova su giochi veri (18/12/2026)

Dopo AR-01 (PR #284) i due metodi girano come esecutori. Corse dal build di
sviluppo, con il backend globale su "cloud", premendo String it nella libreria.

**The Incident at Galley House (Godot).** Ripresa dal checkpoint a 3601/3804.
Referto: estratte 4256, scritte 3927 (92%, sotto la soglia del 95%), modello
`cloud:hymt`, piano `godot-pck` → `runtime-hook` → `ocr-overlay`. Il `.pck`
cambia solo a fine corsa. "Ripristina file originali" riporta il `.pck`
all'md5 di prima (`35cc59bc…`).

**Scarlet Hollow (Ren'Py).** Ripresa dal checkpoint a 81.902/83.534. Referto:
scritte 82.542 (98,8%), 2 invariate perché uguali in italiano, modello
`cloud:ollama`. Dopo il ripristino tutti i file del gioco hanno lo stesso md5
della foto di prima (esclusi cache, `.pyc`, log).

**Da sapere.**
- Il campo `model` del referto, con backend cloud, dice il provider della
  catena (`hymt`, `ollama`), non il nome esatto del modello.
- Il ripristino lascia nella cartella del gioco `GameStringer/rpa_src/`
  (gli script estratti dagli `.rpa`, circa 19 MB) e il checkpoint
  `gs_renpy_progress_it.json`. Non toccano il gioco, ma il gioco non torna
  pulito al 100%.
- Il checkpoint perde le ultime righe tradotte dopo l'ultimo salvataggio
  (6 su Scarlet Hollow dopo un annullamento).
- Gli ultimi lotti Ren'Py sono lenti quando il modello grande non sta nella
  GPU: la sera prima circa 15 righe al minuto.

## Galley House da 92% a 99,7% e ripristino davvero pulito (18/12/2026)

**Perché Galley restava al 92%.** Delle 3.804 righe uniche ne mancavano 186:
- 82 senza parole da tradurre: codici di stanza ("KI", "AT") e contatori
  («[leaves]7[/leaves]»). Il modello le rimandava uguali e venivano scartate.
- 56 nomi propri («Pippa Smith»): uguali in italiano, scartati per lo stesso motivo.
- 48 con tag (`[enters]`, `[leaves]`, `[indent]`, `[i]`, `[url=…]`): dentro i
  lotti da 40 il modello perdeva o storpiava un tag («[indent>»).

Misurato su quelle righe con hy-mt1.5 in locale, una alla volta: richiesta
singola 26/104 accettate, tag mascherati come `<0>`, `<1>` 30/104, una delle
due 39/104 (il resto erano i nomi, giustamente uguali).

**Cosa fa ora `godot-translate.ts`.** Le righe senza parole restano come sono
senza chiederle al modello; un nome breve che torna identico conta come
invariato; le righe rifiutate fanno un secondo giro una per una, prima coi tag
mascherati poi così come sono. Risultato sul gioco: 4.242/4.256 (99,7%),
3.676 tradotte (erano 3.618), 116 invariate, 12 ancora mancanti.

**Ripristino.** `string_it_restore.rs` ora toglie anche le cartelle di lavoro
rigenerabili (`GameStringer/rpa_src`, `GameStringer/godot_pck`) e sposta i
checkpoint (`gs_renpy_progress_*.json`, `gamestringer_godot_*.json`) in
`%LOCALAPPDATA%/GameStringer/checkpoints/<gioco>/`. Provato dall'app su
Scarlet Hollow e Galley House: cartella del gioco identica alla foto di prima,
nessun file nostro rimasto. Dopo un ripristino una nuova corsa riparte da zero.

**Le 12 righe rimaste (18/12/2026).** 7 nomi con punteggiatura («Martha?»,
«Eddie!») e 2 nomi utente («@Reya_Beckon [Standard User]») sono uguali in
italiano: `isLikelyName` ora accetta `?`/`!` finali e gli `@nome`, e contano
come invariati. Restano 3 frasi vere che il modello sbaglia anche una alla
volta: 2 note lunghe con `[indent]` e una con `[url={…}]`.

## Esecutori Danganronpa e XUnity: prova su giochi veri (19/12/2026)

AR-01, quinto passo. Tyrano e Visionaire non sono provati: nessun gioco
installato.

**Danganronpa: Trigger Happy Havoc.** Partito dal checkpoint a 215/47.999,
annullato dopo circa 1,5 minuti: il WAD viene comunque ricostruito. Referto:
estratte 47.999, scritte 295, modello `cloud:ollama`. "Ripristina file
originali" riporta `dr1_data_us.wad` all'md5 dell'originale (`af9ddb2c…`) e
toglie i `.gsbackup`.

**Blake Manor (XUnity, BepInEx già installato).** Passo AI su 9.592 testi:
circa 74 al minuto, 2 ore. Referto: estratte 9.592, scritte 9.107, modello
`cloud:ollama`. Il file `BepInEx/Translation/it/Text/` passa da 11.943 a
21.050 righe.

**Da sapere.**
- Il passo AI di XUnity non si ferma a mano; salva ogni 10 gruppi.
- L'app mostra "Italiano è già presente" perché vede il nostro file XUnity:
  per rifare la corsa serve "Traduci comunque".
- Il ripristino Danganronpa lasciava `GameStringer_Translation/`
  (translations.json) nella cartella del gioco: corretto, vedi sotto.

## Danganronpa: il ripristino toglie anche il checkpoint (19/12/2026)

`GameStringer_Translation/translations.json` è il checkpoint di
`danganronpa-translate.ts` e la fonte del rebuild del WAD. Prima restava nella
cartella del gioco dopo "Ripristina file originali". Ora `string_it_restore.rs`
lo sposta in `%LOCALAPPDATA%/GameStringer/checkpoints/<gioco>/`, come i
checkpoint Ren'Py e Godot, e toglie la cartella se resta vuota (un altro file
dentro la fa restare). Provato su Danganronpa: Trigger Happy Havoc, cartella
del gioco senza file nostri e `dr1_data_us.wad` all'md5 originale. Dopo il
ripristino una nuova corsa riparte da zero.

## Esecutore Visionaire: prova su Foolish Mortals (19/12/2026)

Foolish Mortals (Inklingwood Studios, 2025, Steam 1848440) è fatto con
Visionaire Studio: `data.vis` da 865 MB, 33.221 stringhe traducibili. String it
sceglie `visionaire-vis` → `runtime-hook` → `ocr-overlay`, backend cloud.
Circa 70 stringhe al minuto: la corsa intera stima quasi 8 ore.

Annullata dopo circa 5 minuti: a ogni annullamento la patch parziale va nel
gioco (`data.vis`, con l'originale in `data.vis.gs_bak`) e il checkpoint
`gamestringer_ckpt_it.json` resta accanto. Il pannello dice "Traduzione
interrotta: 420 su 33221 al sicuro nel checkpoint". Il referto della corsa però
non ha i conteggi né il modello: il ramo Visionaire, quando l'utente annulla,
esce senza `recordRunCounts` (Danganronpa annullato li scrive). Corretto
il 19/12: il ramo registra conteggi e modello prima di guardare `stopped`,
come Ren'Py. Non ancora riprovato sul gioco.

**Ripristino.** Riporta `data.vis` all'md5 originale (`69ac28db…`). Il
checkpoint restava nella cartella del gioco: ora `string_it_restore.rs` lo
sposta in `%LOCALAPPDATA%/GameStringer/checkpoints/<gioco>/` come quelli di
Ren'Py, Godot e Danganronpa. Provato sul gioco: cartella identica alla foto di
prima (nomi, dimensioni e date di tutti i 270 file).

Memoria (Daedalic, Visionaire) è comprato ma non ancora installato.

## Cause delle righe mancanti anche per Ren'Py e GameMaker (19/12/2026)

La barra della soglia divide le tacche vuote per causa (`MissCause`: senza
risposta, tag persi, rimaste in originale, troppo lunghe), ma fino a oggi le
passava solo Godot.

- **Ren'Py** (`renpy-translate.ts`): per ogni riga scartata si ricorda l'ultima
  causa. Risposta vuota o `[ERRORE]` → `incomplete`; la sorgente rimandata
  tale e quale → `untranslated`; tag `{..}`/`[..]` che non combaciano →
  `tags`. Le righe mai tentate (Stop, lotto di prova) contano come
  `incomplete`. Le «invariate» sono le identità legittime (`identical`).
- **GameMaker** (`prediction_tool.rs`): `gm_codes_lost` mescolava tre cose
  (risposta mancante, riga identica, codici persi). Ora ogni riga da ritentare
  porta la sua causa, aggiornata a ogni nuovo tentativo, e il risultato espone
  `missCauses`. Le mancanti che nessuna causa spiega (non applicate) vanno in
  `incomplete`.
- **Unreal**: il canale c'è dal 19/12 sera. `rejectBrokenTranslations`
  restituisce anche `rejectedIndexes` e `translateWithFallback` li passa nel
  risultato (solo se ce n'è almeno uno). `upgradeUEWithAI` conta ogni riga
  non cambiata: nessuna risposta → `incomplete`, scartata dal controllo finale
  (eco del prompt, segnaposto inventati) → `tags`, restituita uguale →
  `untranslated`. Le identità legittime (nomi propri) finiscono in
  `untranslated`, come già nel conteggio dei «falliti».
  Corsa vera il 19/12 su Heritage (UE, pak di localizzazione, 110 stringhe,
  Ollama `qwen3.5:35b-a3b` in locale, circa 4 minuti): 101/110 scritte (91%),
  referto `byCause: { untranslated: 9 }`, la barra mostra «9 rimaste in
  originale». Nessuno scarto del controllo finale, quindi `tags` non si è
  visto su un gioco. Ripristino pulito (via `_P.pak`, nessuna cartella
  `GameStringer` rimasta). REANIMAL (5 stringhe, 5/5) non aveva mancanti.
  DREAD FLATS, Townfall e When Sirens Fall Silent passano dalla tabella delle
  lingue, che non chiama `upgradeUEWithAI`.
- **Tyrano, Visionaire, Hendrix, Danganronpa** (19/12 sera): stessa regola per
  tutti in `run-log.ts`. `missCauseOf(originale, risposta)` dice perché il
  filtro del motore ha scartato una riga: vuota o `[ERRORE]` → `incomplete`,
  uguale alla sorgente → `untranslated`, altrimenti codici/tag che non
  combaciano → `tags`. `countMisses` somma l'ultima causa di ogni riga rimasta
  fuori; quelle mai tentate (Stop, freno anti-batch-a-vuoto) contano
  `incomplete`. Hendrix conta in frasi uniche, come il suo `total`. Visionaire
  le passa anche quando la corsa è fermata. Limite: una riga che il controllo
  finale di `translateWithFallback` rimette in originale (eco del prompt,
  segnaposto inventati) qui risulta `untranslated`, perché
  `translateWithFallbackBatched` non porta ancora gli indici scartati.
- **Metodi statici (tabelle Unity, tabella delle lingue Unreal) e XUnity**
  (19/12 sera). I metodi statici traducono con la funzione della pagina: lo
  stesso esecutore (`static-tables.ts`) registra per ogni testo mandato cosa è
  tornato e somma le cause. `translateWithFallbackBatched` ora porta
  `rejectedIndexes` (indici nell'intero elenco, non nel lotto), quindi qui una
  riga rimandata all'originale dal controllo finale vale `tags`, non
  `untranslated`. XUnity calcola le cause in `xunity-ai.ts` sull'ultima
  risposta di ogni testo (`missCauseOf`); lì il controllo dei tag è
  `sameMarkup`, quindi non usa `rejectedIndexes` e una riga rimasta in
  originale per il controllo finale vale `untranslated`. Corsa vera sulla
  tabella delle lingue di DREAD FLATS (Unreal, Ollama locale): 51/52 scritte,
  referto con `byCause: {untranslated: 1}`, barra «1 rimaste in originale»;
  gioco ripristinato. Unity statico e XUnity provati solo con test.

Provato con test (Vitest su Ren'Py, Rust sui nomi dei campi), non su una corsa
vera.


## Visionaire — Memoria: «VBIN non trovato nell'archivio .vis» (21/12/2026)

The Dark Eye: Memoria (Daedalic, 2013, Steam) è Visionaire, ma String it si
ferma subito: `visionaire_patcher.rs` cerca il blocco VBIN (testi compressi)
dentro `data.vis` e non lo trova. Il messaggio all'utente è «Visionaire: errore
(Ollama avviato?) — VBIN non trovato nell'archivio .vis»: la parte «Ollama
avviato?» è fuorviante, Ollama c'entra niente. Cartella del gioco identica alla
foto con hash (399 file): non viene scritto nulla.

Ipotesi da verificare: un Visionaire più vecchio (Memoria è del 2013, Foolish
Mortals del 2025) con un'altra struttura di `data.vis`. Non ancora aperto il
file. Prossimo passo: guardare l'intestazione di `data.vis` e l'elenco dei
file dell'archivio.

**Risolto lo stesso giorno: è un archivio VIS3, e ora si legge e si scrive**
(`src-tauri/src/commands/vis3.rs`, agganciato ai comandi Visionaire esistenti,
nessuna modifica lato TypeScript). Misure su `data.vis` (80.470.139 byte):

- Header `VIS3` + numero di file BE (2182). Poi la directory: `6 + 16·n` byte
  cifrati XOR con una chiave di **16 caratteri esadecimali usati come testo**.
  In chiaro: `HDR`, n voci BE `[offset][dim. compressa][dim.][flag]`, `END`.
  Gli offset contano dall'inizio dei dati (subito dopo la directory), non
  dall'inizio del file.
- La chiave di Memoria (`a986265a4cba51d3`) **non è tra quelle note** (GUS
  VISUnpacker ne elenca 5, nessuna va). Non serve conoscerla: si ricava dalla
  struttura. `HDR` + primo offset 0 danno 7 caratteri; l'offset della seconda
  voce dà la dimensione compressa della prima (altri 4); i file non compressi
  hanno le due dimensioni uguali (gli ultimi 4, a maggioranza); il byte alto
  dei flag è 0. Controllo: tutte le 2182 voci contigue, l'ultima finisce
  esattamente a fine file, `END` in fondo. Con la chiave di VIS5
  (`md5("AGAME4VISPL4")`) non si decifra niente: è un'altra famiglia.
- File: 1393 PNG (flag 8), 788 OGG (flag 0) e **uno solo con flag 0x12** (0x10 =
  a blocchi, 0x2 = cifrato): 5,3 MB → 81.125.363 byte. Blocchi
  `[BE dim. in chiaro][BE dim. compressa][zlib XOR stessa chiave]` da 2 MiB,
  **chiusi da `FF EE FF EE` + 0** (senza saltarlo la decompressione fallisce
  con «incomplete deflate stream»).
- Dentro c'è **XML** con tag numerati, non un VBIN. Le battute sono
  `<T255 … T256="testo" …><T258 … T13="id lingua"/></T255>`; le lingue in
  `<T261 T12="EN|EN" T13="1">` (Memoria: DE=0, EN=1, «XX|RU»=5, circa 13.800
  battute ciascuna). I `T178`/`T209` con frasi sono **nomi dell'editor in
  tedesco**, non testo a schermo: non tradurli.
- Il font (bitmap, `T141`) ha già à è ì ò ù é (e cirillico).

Scelta di Davide: l'italiano va **sopra l'inglese** (come VIS5 su Foolish
Mortals), si traduce dall'inglese. Si riscrive sempre partendo dal `.gs_bak`
originale, si ricomprime e si spostano gli offset delle voci successive; gli
altri 2181 file restano byte per byte. A differenza di VIS5 la lunghezza è
libera (l'XML si ricomprime tutto, niente vincolo «a parità di regione»).

Prova sull'archivio vero, solo in memoria: 13.849 battute inglesi, 1979
traduzioni di prova scritte e rilette identiche, le altre invariate, tutte le
altre voci con le stesse dimensioni.

**Corsa vera dall'app (21/12/2026, Ollama locale, 33 minuti):** 13.849 battute
lette, **3.891 scritte (28%, sotto la soglia del 95%)**. `data.vis` riscritto
(80.470.139 -> 80.433.852 byte), salvataggi incrementali tutti andati a buon
fine (`Archivio patchato: N su N proposte`), nessuna traduzione uguale
all'originale. «Ripristina file originali»: hash **identici** allo snapshot,
`.gs_bak` e checkpoint spariti. Il 72% mancante non è un guasto della scrittura:
`accept` in `lib/visionaire-translate.ts` scarta le uscite uguali all'originale
o con segnaposto diversi, e le battute brevi (nomi, «...», numeri) escono
uguali. Da fare: contare quante sono per motivo, e la **prova in gioco** (il
gioco potrebbe controllare l'archivio).

**Correzione (23/12/2026):** quelle 3.891 righe non erano italiano, ma inglese
riscritto in inglese. «Diverso dall'originale» non vuol dire tradotto.

## Campione prima/dopo nel referto: prova su Danganronpa (21/12/2026, UI-05)

Corsa vera su Danganronpa con Ollama locale, fermata a 600 righe su 47.999:
il pannello mostra «Campione (25)» e la tabella si apre con 25 coppie, 0 con
difetti (le variabili tipo `%CTRL_…%` restano). Ripristino: cartella identica
alla foto con hash (3.081 file). Il testo del campione resta nel referto in
`%LOCALAPPDATA%`, mai nel repository.

## «from en to it»: HY-MT rimandava le righe in inglese (22/12/2026, AR-11)

**Il fatto.** Il 72% mancante di Memoria non erano codici persi né battute
brevi: il modello restituiva la riga **in inglese**, tale e quale. I prompt di
`offline_translation.rs` mettevano i codici lingua, «Translate … from en to it»,
e «it» in inglese è una parola qualunque. Colpisce HY-MT 1.5 7B, che è il
modello scelto da solo dall'app; gemma4:e4b capisce lo stesso.

**Misure** (stesse 160 righe di Memoria, lotti da 40, prompt dell'app):

| prompt | codici ai bordi | accettate | tempo |
|---|---|---|---|
| en / it | nel testo | 43 | 111 s |
| en / it | tolti | 17 | 18 s |
| English / Italian | nel testo | 155 | 49 s |
| English / Italian | tolti | **157** | 28 s |

Secondo campione, 280 righe sparse: 271 accettate (96,8%). Le 9 rimaste sono
versi («Hmph.») e segnaposto. Prompt con contesto (quello di Ren'Py), 20 righe:
HY-MT da 9 a 20, gemma4 20 e 20.

**La cura.** `get_language_name` in tutti i prompt Ollama con lingua variabile
(anche il ponte Unity); un test controlla che ogni lingua dell'app abbia un
nome («no», «id», «hi» hanno lo stesso problema). In più i codici di sola
impaginazione ai bordi (`<pa>`) escono dal modello: `lib/string-it/edge-codes.ts`,
usato da Visionaire e TyranoScript. Le variabili restano nel testo.

**Strada sbagliata da non rifare.** Dare la colpa ai codici perché le righe
scartate ne avevano quasi tutte: ne avevano anche quelle accettate. Prima di
correggere un filtro, guardare la risposta grezza del modello.

**Da fare.** La corsa vera dall'app su Memoria e la prova in gioco. Vale la pena
rifare le corse andate male con HY-MT (Foolish Mortals: 540 su 2.000).

**Corsa dall'app fermata e corretta (23/12/2026).** A 9.956 righe su 13.849:

- Le 3.891 righe del 21/12 erano inglese parafrasato e rientravano dalla cache
  IndexedDB, che il ripristino non svuotava. Ora `forgetVisionaireCheckpoint`.
- Il modello a volte si ripete senza fine: col tetto fisso di 6.144 token (2.048
  per riga) l'app aspettava 2-5 minuti. Ora il tetto è `answer_budget` (caratteri
  + 128) e una risposta troncata non si accetta.
- 13.849 battute sono 7.566 testi diversi: ognuno si traduce una volta sola, e
  gli scarti si ritentano uno alla volta.

Misura col codice vero e HY-MT su tutte le battute, **senza scrivere nel gioco**:
13.030 tradotte, 744 invariate (numeri, variabili, nomi), 75 mancanti; 97,6%
sulle sole righe con testo; codici tutti intatti; 46 minuti con Unreal aperto.
Limite noto: `isLikelyName` prende per nomi propri anche nomi comuni isolati
(«Hammer», «Lantern»), che restano in inglese. La corsa completa dall'app e lo
sguardo in gioco mancano ancora.

**Corsa completa dall'app (23/12/2026).** 13.789 / 13.849 in circa 39 minuti:
13.064 righe cambiate nell'archivio, 725 lasciate uguali, 60 mancanti, codici tutti
intatti. Provata in gioco da Davide: funziona. Il referto perdeva le invariate perché il
ramo scriveva i conteggi due volte: corretto in `recordRunCounts`. Nota per i
controlli: un intervallo «non latino» che parte da U+0400 e arriva a U+9FFF prende
anche ’ e …; vanno controllati i blocchi cirillico, kana e CJK separati.

## Scrivere nei file del gioco: un solo modo (23/12/2026)

`src-tauri/src/commands/game_write.rs`: `backup_once` (copia su `.gs_tmp`, dimensione
e hash confrontati, poi rinomina), `replace` / `replace_text` (temporaneo,
`sync_all`, rinomina), `copy_verified` per i ripristini. Un patcher nuovo scrive
solo da qui: mai `fs::write` sul file vivo, mai `fs::copy` per il backup.

Agganciati: GameMaker, Hendrix, glifi GameMaker, Visionaire, percorso generico,
RPG Maker e il ripristino di String it. Non ancora: gli altri patcher.

## Tracciante: prima corsa vera su DREAD FLATS (25/12/2026)

Il metodo `unreal-language-table` si vede a schermo: 5 codici letti nel menu
(Play, Continue, Options…). La scrittura aggiunge tre file
`project_A_GameStringer_it_P.{pak,ucas,utoc}`; il ripristino li toglie e la
cartella torna identica agli hash presi prima.

Due errori trovati dal gioco vero, non dai test finti:

- **La classe della finestra non dice che è il gioco.** `UnrealWindow` è anche
  Unreal Editor: con l'editor aperto la prova rifiutava di partire. Si conta solo
  una finestra il cui programma sta nella cartella del gioco.
- **Una finestra sparita non vuol dire gioco chiuso.** Ridotta a icona ha area
  client 0×0 ed esce da `list_capture_windows`; il giro passava al ripristino con
  il gioco aperto e il `.ucas` restava (os error 32). «Aperto» ora si chiede ai
  processi (`is_game_running`).

Per la diagnosi: `node scripts/bench-snapshot.js diff <cartella> <foto> --hash`.

### Heritage: la patch finiva nella cartella `Paks` di CrashReportClient (25/12/2026)

Il Tracciante non ha visto nessun codice con `unreal-locres`, pur avendo scritto
senza errori. Il gioco ha due cartelle `Paks`:

- `HorrorGame/Content/Paks`, quella vera;
- `Engine/Programs/CrashReportClient/Content/Paks`, del segnalatore di crash.

`find_paks_dir` prendeva la prima in ordine alfabetico, cioè `Engine`. Errore
doppio: lì non ci sono `.utoc`, quindi il gioco non risultava IoStore e si
scriveva il `_P.pak` da solo, senza la coppia. La corsa del 19/12 su Heritage
(101 stringhe su 110 «scritte») è passata dallo stesso codice: quei testi con
ogni probabilità non si sono mai visti in gioco.

Ora `find_paks_dir` scarta ciò che sta sotto `Engine` e, se non resta altro, non
restituisce niente. Per togliere le patch si guardano invece TUTTE le cartelle
`Paks` (`installed_patch_files`): quelle già finite nel posto sbagliato si
devono poter ripristinare.

**Misura.** Stessa prova dopo la correzione, 25/12/2026: tripletta scritta in
`HorrorGame/Content/Paks` e 3 codici letti nel menu (New Game, Options, Quit
Game). Prima della correzione: zero.

Per sapere quali giochi installati hanno la doppia cartella (Git Bash):

```bash
# da qualunque cartella: elenca le Paks di CrashReportClient in una libreria Steam
find /d/SteamLibrary/steamapps/common -maxdepth 7 -type d -path '*CrashReportClient/Content/Paks'
```

### Visto nel gioco (25/12/2026)

Con la tripletta in `HorrorGame/Content/Paks` e `it` aggiunto al locmeta, menu e opzioni di Heritage sono in italiano senza scegliere nulla nel gioco, il cui menu lingue non ha la bandiera italiana. Dedotto, non provato: la lingua viene presa da quella di Windows.
Su 110 voci, 8 non si traducono (numeri, `%`, `W`, Lorem ipsum). Attenzione ai simboli soli: per `/` il modello ha risposto «Nessun testo da tradurre fornito.» e la risposta è finita nel gioco.
Dal 25/12 `unreal-locres` tiene al loro posto i testi senza lettere o di una sola lettera latina, senza mandarli al modello (`hasText` in `lib/string-it/executors/unreal-locres.ts`).
Schermate dal gioco (25/12): i giornali di Heritage sono immagini e restano in inglese. I sottotitoli non vanno a capo da soli: la riga «Three days after…» va a capo solo dove lo dice il testo, e in italiano la seconda riga (125 caratteri contro 95) esce dallo schermo.
Rimedio: `unreal-locres` passa ogni traduzione per `rewrap` (`lib/string-it/rewrap.ts`): solo dove l'originale ha a capo, i paragrafi con righe più lunghe del 105% della riga più lunga dell'originale vengono ridistribuiti.

### Ren'Py: enfasi a metà riga persa dal modello (30/12/2026)

Su Scarlet Hollow restavano 500 righe scartate (326 testi diversi), quasi tutte
con `{b}{i}parola{/i}{/b}` dentro la frase: il modello traduce bene ma toglie i
codici. Spesso la parola in enfasi in italiano non esiste più («you» → «ne»).

- Le righe scartate si riprovano una volta con `<b>parola</b>` al posto dei
  codici, rimessi dopo (`foldEmphasis`, `recoverEmphasis` in
  `lib/renpy-translate.ts`).
- Se manca ancora solo `{b}`, `{i}`, `{u}` o `{s}`, la riga si accetta
  senza enfasi. Variabili `[..]` e ogni altro codice restano obbligatori, e lo
  stile si può perdere ma non aggiungere.

Misura sui 326 testi: con hy-mt 7B da 26 a 302 accettati (197 con l'enfasi),
con gemma4:e4b da 23 a 302 (66 con l'enfasi). `<b>` batte `*` con hy-mt
(30 contro 15 su 50), con gemma4 vince di poco `*` (26 contro 22).

#### hy-mt 7B contro gemma4:e4b, campione a caso (30/12/2026)

I 326 testi qui sopra erano già stati scartati, quindi non dicono quale modello
sia migliore. Su righe di Scarlet Hollow prese da tutto il gioco:

| | hy-mt 7B | gemma4:e4b |
|---|---|---|
| Velocità, quattro richieste insieme | 9,2 righe/s | 8,7 righe/s |
| Enfasi intatta al primo colpo, su 200 | 27 | 122 |
| Enfasi intatta dopo la seconda prova | 154 | 145 |
| Righe con enfasi accettate | 197 | 198 |
| Righe con variabili `[..]` accettate, su 120 | 94 | 117 |
| Frase migliore, 40 coppie lette (22 pari) | 13 | 5 |

hy-mt scrive meglio, ma perde o traduce le variabili in una riga su cinque, che
così resta in inglese. La lettura l'ha fatta un solo lettore (Claude), ed era
cieca a metà: hy-mt aggiunge quasi sempre le virgolette “ ” e si riconosce.

**Non usare hy-mt come predefinito:** la sua licenza (Tencent HY Community
License) esclude l'Unione Europea, testi prodotti compresi (clausola 5c).

**Come riconoscere un testo di hy-mt:** l'apostrofo curvo tra due lettere
(«l’avevo»). Su Scarlet Hollow: 3.734 righe su 3.734 di hy-mt, 0 su 3.217 di
gemma4. Vale solo per le righe che hanno un apostrofo, circa una su sei, e se
l'originale non ne ha già.

**gemma4 toglie gli a capo** (Look Outside, 30/12/2026): in 3.741 testi su 7.660
a più righe ne restavano meno dell'originale, e 4.255 avevano righe oltre i 65
caratteri. Non serve ritradurre: `rewrap(originale, traduzione, 62)` rimanda a
capo anche le traduzioni già salvate, quando si preme di nuovo String it. 62 è la
larghezza che contiene il 95% delle righe originali. Dopo: 180 righe oltre i 65.
Su Galley House (Godot) il problema quasi non c'è: 2 testi su 54.
