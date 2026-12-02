#!/usr/bin/env node
/**
 * Guard anti file-di-gioco nel repo.
 *
 * Il 02/08/2026, durante una ricognizione di routine, è saltato fuori che
 * `estratti_pak/` era TRACCIATA da git: 18 file (9 .locres estratti dal .pak di
 * un gioco UE5 commerciale, più 9 .json col testo in chiaro) entrati col commit
 * 9c6971e0 del 01/08 e già su origin/main, cioè su un repo PUBBLICO.
 *
 * Non era malizia e non era distrazione: era il modo in cui era scritta la
 * difesa. Il .gitignore elencava le cartelle di lavoro una per una —
 * `/estratti/`, `/estratti2/` — e la terza, nata dopo con un nome nuovo, non
 * era nell'elenco. Un elenco copre i nomi che qualcuno si è ricordato di
 * aggiungere; non copre quelli di domani. Il .gitignore ora usa un glob su
 * "estratti" seguito da qualsiasi cosa, ma un glob difende solo dal caso che
 * abbiamo già visto: la prossima cartella potrebbe chiamarsi "dump-ue5" o
 * "lavoro-tmp".
 *
 * Questo gate difende dall'ALTRO lato: non da come si chiama la cartella, ma da
 * COSA c'è dentro. Se un file con estensione da gioco risulta tracciato fuori
 * da `__tests__/fixtures/`, la CI si ferma. È l'unico controllo che non dipende
 * da chi si ricorda di aggiornare il .gitignore.
 *
 * PERCHÉ CONTA PIÙ DI 108 KB. GameStringer promette esattamente questo:
 * docs/ANTI_PIRACY.md, docs/DMCA.md, il redistribution-guard che blocca la
 * pubblicazione di un .gspack contenente testo sorgente ("solo diff"), il gate
 * "possiedi il gioco". Un repo che ridistribuisce dialoghi estratti da un
 * gioco commerciale smentisce le sue stesse difese — e lo fa nel momento
 * peggiore, cioè quando si scrive a un publisher per chiedere collaborazione.
 *
 * LE TRE REGOLE
 *
 *  1. Nessun file con estensione da gioco tracciato fuori da
 *     `__tests__/fixtures/`. Le eccezioni si dichiarano in ALLOWLIST, con
 *     motivazione scritta: un'eccezione senza motivo è un buco, non un permesso.
 *
 *  2. Ogni fixture binaria dev'essere CITATA PER NOME in un README della sua
 *     cartella (o di quella sopra). Il .gitignore chiede fixture "tagliate e
 *     documentate": una fixture di cui nessuno sa dire da dove viene è
 *     indistinguibile da un file di gioco infilato lì per comodità.
 *
 *  3. Nessuna fixture oltre MAX_FIXTURE_BYTES. "Tagliata" è una parola che
 *     serve solo se qualcuno la misura. Dal 02/08/2026 sera NESSUNA fixture
 *     autentica da gioco commerciale è più nel repo (l'ultima, il .locres autentico, è stata spostata fuori: vive in estratti/, ignorata, e i test la
 *     ricevono via GS_UE_AUTHENTIC_LOCRES). Il tetto resta come cintura di
 *     sicurezza per le fixture sintetiche.
 *
 * COSA QUESTO GATE NON FA. Non legge il contenuto dei file. E non ripulisce la
 * storia: quella si riscrive a parte (vedi sotto).
 *
 * IL 02/12/2026 IL GATE NON BASTAVA. Un controllo sulla storia pubblica ha
 * trovato, oltre ai 18 .locres: 12.800 file di testo di Danganronpa
 * (tools/drat/, estensione .rawtext), le stringhe di Esoteric Ebb (.json), i
 * dialoghi completi di Decarnation (un .txt da 2 MB in patches/, tracciato da
 * v1.0.0), le stringhe di Tangy TD (.json) e le credenziali cifrate di sei store
 * (src-tauri/.cache/*_credentials.json), con una chiave ricavabile. Nessuno
 * aveva un'estensione da motore, quindi il gate li lasciava passare, e girava
 * solo in CI, cioè dopo il push. La storia è stata riscritta (filter-repo) e il
 * gate ora ha altre tre regole e gira anche prima di ogni commit:
 *
 *  4. Nessun binario o archivio tracciato (.dll, .exe, .7z, .rar, .zip, …) senza
 *     una voce in ALLOWLIST. Gli strumenti esterni si scaricano, non si committano.
 *
 *  5. Nessun dato locale o segreto: .enc, .log, chiavi (.pem, .key, .p12, .pfx),
 *     .env (tranne .env.example), cartelle .cache/ e src-tauri/profiles/, e file
 *     di dati con "credential" nel nome. Il codice che le gestisce (.rs, .ts) è
 *     escluso: conta il file di dati, non chi lo legge.
 *
 *  6. Niente testo di gioco riconoscibile: file di dati (.json, .txt, .csv, .tsv,
 *     .xml) con strings/dialog/dump/extracted/estratti/rawtext nel nome, oppure
 *     oltre MAX_DATA_BYTES, fuori da __tests__/fixtures/.
 *
 * Uso:
 *   node scripts/check-game-assets.js           # verifica (esce 1 se rosso)
 *   node scripts/check-game-assets.js --report  # elenca tutto ciò che vede
 *
 * Gira in CI e, dopo `npm install`, prima di ogni commit (.githooks/pre-commit).
 * `git ls-files` legge l'indice, quindi al pre-commit controlla esattamente
 * quello che sta per entrare nel commit.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const FIXTURE_PREFIX = '__tests__/fixtures/';
const MAX_FIXTURE_BYTES = 256 * 1024;

// Estensioni di archivi e file di localizzazione dei motori che sappiamo
// gestire. Deliberatamente NON include i font (.ttf/.otf): sono un problema di
// licenza diverso e le fixture font del repo sono sintetiche.
const GAME_EXT = new Set([
  // Unreal
  'locres', 'locmeta', 'pak', 'utoc', 'ucas', 'uasset', 'uexp', 'umap',
  // Unity
  'assets', 'bundle', 'resource', 'resS',
  // GameMaker / Godot / Ren'Py / RPG Maker
  'win', 'pck', 'rpa', 'rpyc', 'rvdata', 'rvdata2', 'rgssad', 'rgss3a',
  // Bethesda / CRI / Danganronpa / Wwise
  'bsa', 'ba2', 'esp', 'esm', 'cpk', 'acb', 'awb', 'stx', 'bnk', 'rawtext', 'lin',
  // dump di memoria
  'dmp',
]);

// Regola 4: binari e archivi. Uno strumento esterno committato porta con sé
// licenze altrui (e in tools/drat/ c'era anche una DLL proprietaria di CRI).
const BIN_EXT = new Set(['dll', 'exe', 'so', 'dylib', 'msi', '7z', 'rar', 'zip']);

// Regola 5: dati locali e segreti.
const SECRET_EXT = new Set(['enc', 'log', 'pem', 'key', 'p12', 'pfx']);
const DATA_EXT = new Set(['json', 'txt', 'csv', 'tsv', 'xml', 'dat', 'db', 'ini', 'enc']);
const LOCAL_DIRS = [/(^|\/)\.cache\//, /^src-tauri\/profiles\//];

// Regola 6: testo di gioco riconoscibile dal nome o dalla mole.
const TEXT_EXT = new Set(['json', 'txt', 'csv', 'tsv', 'xml']);
const GAME_TEXT_NAME = /(strings|dialog|dump|extracted|estratt|rawtext)/i;
// Le traduzioni dell'interfaccia arrivano a ~500 KB, package-lock a ~460 KB.
const MAX_DATA_BYTES = 1024 * 1024;

/**
 * Eccezioni FUORI da __tests__/fixtures/. Ogni voce vuole un motivo scritto e
 * un percorso esatto — niente glob, altrimenti l'eccezione cresce da sola.
 * Formato: { file: 'percorso/relativo', perche: 'motivo' }
 */
const ALLOWLIST = [
  {
    file: 'src-tauri/resources/unity-translator/unity_auto_translator.dll',
    perche: 'build nostra di unity-translator-dll/ (CMake, OUTPUT_NAME unity_auto_translator), caricata da unity_injector.rs',
  },
];

function tracked() {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 })
    .toString('utf8');
  return out.split('\0').filter(Boolean);
}

function extOf(f) {
  const e = path.extname(f);
  return e ? e.slice(1) : '';
}

function isGameFile(f) {
  const e = extOf(f);
  // confronto case-insensitive: .LOCRES esiste, e un gate che non lo vede è peggio di nessun gate
  for (const known of GAME_EXT) if (known.toLowerCase() === e.toLowerCase()) return true;
  return false;
}

function extIs(f, set) {
  return set.has(extOf(f).toLowerCase());
}

/** Regola 5: restituisce il motivo se il file è un dato locale o un segreto. */
function secretReason(f) {
  const base = path.posix.basename(f);
  if (extIs(f, SECRET_EXT)) return `estensione .${extOf(f)}`;
  if (base === '.env' || (base.startsWith('.env.') && base !== '.env.example')) return 'file .env';
  if (LOCAL_DIRS.some((re) => re.test(f))) return 'cartella di dati locali';
  if (/credential/i.test(base) && extIs(f, DATA_EXT)) return 'credenziali';
  return null;
}

function sizeOf(rel) {
  const abs = path.join(ROOT, rel);
  return fs.existsSync(abs) ? fs.statSync(abs).size : 0;
}

/** README candidati: la cartella del file, quella sopra, e la radice delle fixture. */
function readmesFor(rel) {
  const dir = path.posix.dirname(rel);
  const up = path.posix.dirname(dir);
  const cands = [
    path.posix.join(dir, 'README.md'),
    path.posix.join(up, 'README.md'),
    `${FIXTURE_PREFIX}engines/README.md`,
    `${FIXTURE_PREFIX}README.md`,
  ];
  return [...new Set(cands)];
}

function main() {
  const report = process.argv.includes('--report');
  const files = tracked();

  // Prova di effetto: se git non ha elencato nulla, il gate NON è verde —
  // è cieco. Un controllo che esamina zero file passa sempre.
  if (files.length === 0) {
    console.error('✖ git ls-files non ha restituito alcun file: il gate non ha esaminato niente.');
    process.exit(1);
  }

  const gameFiles = files.filter(isGameFile);
  const allowed = new Set(ALLOWLIST.map((a) => a.file));

  const fuori = [];
  const nonDocumentate = [];
  const troppoGrandi = [];

  for (const rel of gameFiles) {
    if (allowed.has(rel)) continue;

    if (!rel.startsWith(FIXTURE_PREFIX)) {
      fuori.push(rel);
      continue;
    }

    const base = path.posix.basename(rel);
    const citata = readmesFor(rel).some((r) => {
      const abs = path.join(ROOT, r);
      return fs.existsSync(abs) && fs.readFileSync(abs, 'utf8').includes(base);
    });
    if (!citata) nonDocumentate.push(rel);

    const abs = path.join(ROOT, rel);
    if (fs.existsSync(abs)) {
      const size = fs.statSync(abs).size;
      if (size > MAX_FIXTURE_BYTES) troppoGrandi.push({ rel, size });
    }
  }

  // Regole 4-6: valgono per tutti i file tracciati, non solo per le estensioni
  // da motore. Le fixture restano governate dalle regole 1-3.
  const binari = [];
  const segreti = [];
  const testoDiGioco = [];
  for (const rel of files) {
    if (allowed.has(rel)) continue;
    const reason = secretReason(rel);
    if (reason) {
      segreti.push(`${rel}  (${reason})`);
      continue;
    }
    if (rel.startsWith(FIXTURE_PREFIX)) continue;
    if (extIs(rel, BIN_EXT)) binari.push(rel);
    else if (extIs(rel, TEXT_EXT) && GAME_TEXT_NAME.test(path.posix.basename(rel))) testoDiGioco.push(`${rel}  (nome)`);
    else if (extIs(rel, TEXT_EXT) && sizeOf(rel) > MAX_DATA_BYTES)
      testoDiGioco.push(`${rel}  (${(sizeOf(rel) / 1024).toFixed(0)} KB)`);
  }

  if (report) {
    console.log(`File tracciati: ${files.length} · con estensione da gioco: ${gameFiles.length}`);
    for (const f of gameFiles) {
      const abs = path.join(ROOT, f);
      const kb = fs.existsSync(abs) ? (fs.statSync(abs).size / 1024).toFixed(1) : '?';
      const dove = f.startsWith(FIXTURE_PREFIX) ? 'fixture' : allowed.has(f) ? 'allowlist' : 'FUORI';
      console.log(`  [${dove}] ${f} (${kb} KB)`);
    }
    if (ALLOWLIST.length) {
      console.log('\nEccezioni dichiarate:');
      for (const a of ALLOWLIST) console.log(`  ${a.file} — ${a.perche}`);
    }
  }

  let rosso = false;

  if (fuori.length) {
    rosso = true;
    console.error(`\n✖ ${fuori.length} file di gioco tracciati FUORI da ${FIXTURE_PREFIX}:`);
    for (const f of fuori) console.error(`    ${f}`);
    console.error(
      '\n  Questi file finiscono nel repo pubblico. Se sono materiale di lavoro:\n' +
        '    git rm -r --cached <cartella>/   e aggiungi la cartella al .gitignore\n' +
        '  Se invece servono ai test, spostali in __tests__/fixtures/, tagliali al minimo\n' +
        '  e scrivi nel README della cartella da dove vengono.\n' +
        '  Se esiste un motivo vero per tenerli dove sono, dichiaralo in ALLOWLIST\n' +
        '  dentro questo script, con la motivazione: un permesso senza motivo è un buco.'
    );
  }

  if (nonDocumentate.length) {
    rosso = true;
    console.error(`\n✖ ${nonDocumentate.length} fixture binarie non citate in nessun README:`);
    for (const f of nonDocumentate) console.error(`    ${f}`);
    console.error(
      '\n  Aggiungi il nome del file al README della sua cartella, con una riga su\n' +
        "  cos'è e da dove viene (sintetica? estratta da un gioco? quale?).\n" +
        '  Una fixture anonima è indistinguibile da un file di gioco lasciato lì.'
    );
  }

  if (troppoGrandi.length) {
    rosso = true;
    console.error(`\n✖ ${troppoGrandi.length} fixture oltre ${(MAX_FIXTURE_BYTES / 1024).toFixed(0)} KB:`);
    for (const t of troppoGrandi) console.error(`    ${t.rel} (${(t.size / 1024).toFixed(1)} KB)`);
    console.error(
      '\n  Le fixture vanno tagliate al minimo che riproduce il caso. Se un file\n' +
        '  grande serve davvero, alza MAX_FIXTURE_BYTES scrivendo QUI il perché.'
    );
  }

  if (segreti.length) {
    rosso = true;
    console.error(`\n✖ ${segreti.length} file con dati locali o segreti tracciati:`);
    for (const f of segreti) console.error(`    ${f}`);
    console.error(
      '\n  Credenziali, profili, log e chiavi non vanno mai nel repo pubblico:\n' +
        '    git rm --cached <file>   e aggiungilo al .gitignore\n' +
        '  Se il file era già stato pushato, toglierlo dal commit non basta:\n' +
        '  cambia le credenziali e riscrivi la storia.'
    );
  }

  if (binari.length) {
    rosso = true;
    console.error(`\n✖ ${binari.length} binari o archivi tracciati senza eccezione dichiarata:`);
    for (const f of binari) console.error(`    ${f}`);
    console.error(
      '\n  Gli strumenti esterni si scaricano (o si compilano), non si committano.\n' +
        '  Se il binario è una build nostra, dichiaralo in ALLOWLIST con il motivo.'
    );
  }

  if (testoDiGioco.length) {
    rosso = true;
    console.error(`\n✖ ${testoDiGioco.length} file che sembrano testo estratto da un gioco:`);
    for (const f of testoDiGioco) console.error(`    ${f}`);
    console.error(
      '\n  Stringhe, dialoghi e dump di un gioco commerciale non vanno nel repo pubblico.\n' +
        '  Tienili in una cartella ignorata (estratti-<qualcosa>/). Se è un file nostro\n' +
        '  con un nome sfortunato, dichiaralo in ALLOWLIST con il motivo.'
    );
  }

  if (rosso) process.exit(1);

  console.log(
    `✅ Nessun file di gioco fuori posto (${gameFiles.length} file con estensione da gioco, ` +
      `tutti sotto ${FIXTURE_PREFIX}, documentati e sotto i ${(MAX_FIXTURE_BYTES / 1024).toFixed(0)} KB). ` +
      `Nessun segreto, binario non dichiarato o testo di gioco riconoscibile.`
  );
}

main();
