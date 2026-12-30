// Flusso condiviso per la traduzione di giochi con Hendrix_Localization (game_messages.csv).
// Usato sia dal pulsante "STRING IT!" (game-detail-client) sia da "Traduci Tutto"
// (translation-recommendation). Include checkpoint/resume e apply incrementale, così un
// job lungo (decine di migliaia di stringhe in locale) sopravvive a interruzioni.

import { isStopRequested } from '@/lib/string-it/stop';
import { invoke } from '@/lib/tauri-api';
import { buildSample, pairsFromMap, type SamplePair } from '@/lib/string-it/sample';
import { autoFixPlaceholders } from '@/lib/ai/placeholder-guard';
import { ollamaArgs } from '@/lib/ai/ollama-endpoint';
import { translateWithFallbackBatched } from '@/lib/ai/ai-translate-direct';
import { chainAnswers, countMisses, missCauseOf, type MissCause } from '@/lib/string-it/run-log';
import { getTranslationBackend, type TranslationBackend } from '@/lib/translation-backend';
import { clientLogger } from '@/lib/client-logger';
import { runPreflight } from '@/lib/string-it/preflight';
import { rewrap } from '@/lib/string-it/rewrap';

// Riquadro dei messaggi: in Look Outside il 95% delle righe originali sta in 62 caratteri.
const BOX = 62;

export interface HendrixProgress {
  phase: 'detect' | 'extract' | 'translate' | 'apply' | 'enable' | 'done';
  done: number;
  total: number;
}

interface HendrixRow {
  id: string;
  original: string;
  translated: string;
  context: string;
}

// Codici di controllo RPG Maker / placeholder da preservare: \C[n] \N[n] \V[n] \I[n],
// \. \! \| \^ ecc., token {ITEM}/{...}, e segnaposto %1..%9.
// Niente masking: i test su gemma4:e4b mostrano che il modello preserva meglio i codici se
// istruito nel prompt (vedi offline_translation.rs) che sostituendoli con token che poi altera.
// Qui i codici servono solo a VALIDARE: se la traduzione li perde/altera, la scartiamo e
// lasciamo la stringa non tradotta (così non finiscono codici rotti in gioco; retry al resume).
const CODE = /(\\[A-Za-z]+\[[^\]]*\]|\\[.!|^><$]|\{[^}]*\}|%\d)/g;
function codeKey(s: string): string {
  return (s.match(CODE) ?? []).slice().sort().join('');
}

// Look Outside (30/12/2026): 768 righe avevano perso il colore, perché il modello
// dimentica \C[n] e la riparazione lo accoda in fondo. Le parole colorate vanno
// al modello come <cN>…</cN>: su 40 di quelle righe i codici restano al loro
// posto 31 volte contro 6.
const PAIR = /(\\C\[0*[1-9]\d*\])([\s\S]*?)(\\C\[0+\])/g;
const colorOf = (code: string) => String(Number(code.slice(3, -1)));
const tagColors = (s: string) => s.replace(PAIR, (_, open, text) => `<c${colorOf(open)}>${text}</c${colorOf(open)}>`);

/** Rimette i codici al posto delle etichette; null se ne resta una fuori posto. */
function untagColors(orig: string, out: string): string | null {
  const pairs = [...orig.matchAll(PAIR)];
  const back = out.replace(/<c(\d+)>([\s\S]*?)<\/c\1>/g, (tag, n, text) => {
    const i = pairs.findIndex(p => colorOf(p[1]) === n);
    if (i < 0) return tag;
    const [[, open, , close]] = pairs.splice(i, 1);
    return open + text + close;
  });
  return /<\/?c\d+>/.test(back) ? null : back;
}

/** Traduce con le parole colorate marcate; chi torna senza i codici si richiede com'era. */
export async function translateKeepingColors(
  texts: string[],
  call: (texts: string[]) => Promise<string[]>,
): Promise<string[]> {
  const tagged = texts.map(tagColors);
  const outs = await call(tagged);
  const retry: number[] = [];
  const result = texts.map((text, i) => {
    // Le righe di un blocco vanno in un solo prompt: chi non ha coppie può
    // copiare le etichette dalle vicine, anche se non ne aveva.
    if (tagged[i] === text && !/<\/?c\d+>/.test(outs[i] || '')) return outs[i];
    const back = untagColors(text, outs[i] || '');
    if (back !== null && codeKey(restoreBraces(text, back)) === codeKey(text)) return back;
    retry.push(i);
    return '';
  });
  if (retry.length) {
    const again = await call(retry.map(i => texts[i]));
    retry.forEach((i, k) => { result[i] = again[k]; });
  }
  return result;
}

/**
 * Valida (ed eventualmente ripara) una traduzione del batch offline.
 * Ritorna la stringa da accettare, o null se va scartata (retry al resume).
 * Se il modello ha perso/alterato i codici, tenta PRIMA l'auto-fix
 * deterministico del guard: sblocca stringhe che altrimenti resterebbero
 * non tradotte per sempre. Esportata per i test.
 */
export function acceptOfflineTranslation(orig: string, out: string): string | null {
  if (!out || out.startsWith('[ERRORE]')) return null;
  if (hasStrayEscapes(orig, out)) return null;
  if (codeKey(out) === codeKey(orig)) return out;
  const braced = restoreBraces(orig, out);
  if (codeKey(braced) === codeKey(orig)) return braced;
  const fixed = autoFixPlaceholders(orig, out);
  return codeKey(fixed) === codeKey(orig) ? fixed : null;
}

// Look Outside (16/12/2026): «Find \C[03]{Kitchen Knife}\C[0].» tornava come
// «Trova \C[03]{Coltello da cucina}\C[0].». Le graffe sono un termine che il
// gioco risolve da sé e devono restare come sono: la frase intorno è buona,
// quindi si rimettono le graffe dell'originale, nello stesso ordine, se sono
// tante quante. 120 raccolte di oggetti restavano in inglese per questo.
function restoreBraces(orig: string, out: string): string {
  const BRACE = /\{[^}]*\}/g;
  const keep = orig.match(BRACE) ?? [];
  if (keep.length === 0 || (out.match(BRACE) ?? []).length !== keep.length) return out;
  let i = 0;
  return out.replace(BRACE, () => keep[i++]);
}

// Look Outside (13/12/2026): «\C[10]Cursed Mode» tornò come «\[\\C[10]\]», che passa il
// confronto dei codici ma in gioco mostra «[\C[10]]». Tolti i codici, nel testo non devono
// comparire backslash o parentesi quadre che l'originale non aveva.
function hasStrayEscapes(orig: string, out: string): boolean {
  const bare = (s: string) => s.replace(CODE, '');
  const strays = (s: string) => (bare(s).match(/[\\[\]]/g) ?? []).length;
  return strays(out) > strays(orig);
}

/**
 * Rimette attorno alla traduzione gli spazi ai bordi dell'originale: il
 * traduttore li toglie, e in Look Outside quelli iniziali centrano i cartelli.
 */
/**
 * Il CSV Hendrix contiene anche nomi di file (immagini localizzabili). Tradotti
 * rompono il gioco: Look Outside (13/12/2026) cercava «TitoliSchermo.png» al
 * posto di «Titlescreen.png» e non arrivava al titolo. Si lasciano vuoti, come
 * fa la colonna francese, così il gioco usa quello inglese.
 */
export function isAssetFileName(text: string): boolean {
  return /^[^\s]+\.(png|jpe?g|webp|gif|bmp|ogg|m4a|wav|mp3|webm|mp4|json|js|txt|csv)$/i.test(text.trim());
}

export function withOriginalEdges(orig: string, translated: string): string {
  const core = orig.trim();
  const start = orig.indexOf(core);
  return orig.slice(0, start) + translated.trim() + orig.slice(start + core.length);
}

function lsGet(key: string): string | null {
  try { return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null; } catch { return null; }
}

export async function runHendrixTranslation(opts: {
  gamePath: string;
  targetLang?: string;
  targetName?: string;
  gameId?: string;
  model?: string;
  chunkSize?: number;
  backend?: TranslationBackend;
  onProgress?: (p: HendrixProgress) => void;
}): Promise<{ applied: number; translated: number; total: number; model: string; byCause?: Partial<Record<MissCause, number>>; sample?: SamplePair[] }> {
  const tgt = (opts.targetLang || 'it').toLowerCase();
  const name = opts.targetName || 'Italiano';
  const model = opts.model || lsGet('gs_hendrix_model') || 'gemma4:e4b';
  // LOCALE o ONLINE: la scelta è dell'utente. Fino al 15/08/2026 Hendrix era
  // l'ULTIMO motore con una via sola: chi sceglieva ONLINE veniva ignorato in
  // silenzio e il job partiva comunque su Ollama — un fallimento muto
  // travestito da preferenza. Era l'ultima voce di [backend-locale-online].
  const backend = opts.backend || getTranslationBackend('hendrix');
  const CHUNK = opts.chunkSize || Number(lsGet('gs_hendrix_chunk')) || 40;
  const SAVE_EVERY = 400; // salva checkpoint + applica al CSV ogni ~400 stringhe
  const report = opts.onProgress || (() => {});

  report({ phase: 'detect', done: 0, total: 0 });
  const det = await invoke<{ csv_path: string }>('detect_hendrix_game', { gamePath: opts.gamePath });
  const progressPath = `${det.csv_path}.gsprogress_${tgt}.json`;

  report({ phase: 'extract', done: 0, total: 0 });
  const extraction = await invoke<{ strings: { original: string; context?: string }[] }>(
    'extract_hendrix_strings', { gamePath: opts.gamePath }
  );
  // Original unici (extract già deduplica lato Rust).
  const rows: HendrixRow[] = extraction.strings.map((s, i) => ({
    id: String(i + 1), original: s.original, translated: '', context: s.context || '',
  }));
  const total = rows.length;

  // Resume: carica eventuale checkpoint precedente.
  const translations: Record<string, string> = {};
  try {
    const saved = await invoke<HendrixRow[]>('load_hendrix_translations', { inputPath: progressPath });
    for (const r of saved) if (r.translated && !isAssetFileName(r.original)) translations[r.original] = rewrap(r.original, r.translated, BOX);
  } catch { /* nessun checkpoint: si parte da zero */ }

  // Un blocco, LOCALE (Ollama) o ONLINE (catena provider): la stessa funzione
  // per la prova a secco e per il giro intero.
  // Chi ha tradotto davvero, per il referto della corsa (AR-04): in cloud lo
  // dice la catena dei provider, in locale è il modello Ollama.
  let cloudProvider = '';
  const callEngine = async (texts: string[]): Promise<string[]> => {
    if (backend === 'cloud') {
      const res = await translateWithFallbackBatched({
        texts,
        targetLanguage: tgt,
        sourceLanguage: 'en',
        gameId: opts.gameId,
        context: [
          'Hendrix_Localization game text (game_messages.csv): dialogue and system strings.',
          'Preserve ALL control codes EXACTLY as they appear, in the same position:',
          'backslash codes like \\C[n] \\N[n] \\V[n] \\I[n], \\. \\! \\| \\^,',
          'curly-brace tokens like {ITEM}, and %1..%9 placeholders.',
          'Keep <cN>...</cN> highlight tags around the words that translate the highlighted ones.',
          'Do not translate, remove, reorder or alter them.',
        ].join('\n'),
      }, CHUNK);
      if (res.provider) cloudProvider = res.provider;
      return chainAnswers(res);
    }
    const res = await invoke<{ translated: string }[]>('offline_translate_batch', {
      texts, sourceLang: 'en', targetLang: tgt, model, ...ollamaArgs(),
    });
    return res.map(r => r.translated);
  };
  const translateSlice = (texts: string[]) => translateKeepingColors(texts, callEngine);
  // Stessa validazione per ENTRAMBE le vie: anche il cloud può perdere i
  // codici, e un codice rotto in gioco è peggio di una stringa non tradotta.
  // Uguale all'originale non è una traduzione: quando tutti i provider
  // falliscono il cloud restituisce i testi sorgente, e accettarli scriveva
  // l'inglese nella colonna della lingua (Look Outside, 13/11/2026). Il
  // confronto ignora gli spazi ai bordi: `raw` arriva già senza.
  const accept = (orig: string, out: string): string | null => {
    const accepted = acceptOfflineTranslation(orig, out);
    return accepted !== null && accepted.trim() !== orig.trim() ? rewrap(orig, withOriginalEdges(orig, accepted), BOX) : null;
  };

  // Prova a secco: 20 righe prima di tutto il resto. Questo flusso applica al
  // CSV ogni ~400 stringhe, quindi un traduttore che non va va fermato qui.
  const prova = await runPreflight(
    rows.filter(r => !translations[r.original] && !isAssetFileName(r.original)).map(r => r.original),
    translateSlice, accept,
    rows.filter(r => translations[r.original]).map(r => r.original),
  );
  for (const [o, t] of prova.translated) translations[o] = t;

  let done = Object.keys(translations).length;
  report({ phase: 'translate', done, total });

  // Da tradurre: original non ancora presenti nel checkpoint.
  const todo = rows.filter(r => !translations[r.original] && !isAssetFileName(r.original));

  const syncRowsAndSave = async () => {
    for (const r of rows) if (translations[r.original]) r.translated = translations[r.original];
    await invoke('save_hendrix_translations', { outputPath: progressPath, strings: rows }).catch(() => {});
    await invoke('apply_hendrix_translations', {
      csvPath: det.csv_path, translations, targetLanguage: tgt, outputPath: det.csv_path,
    }).catch(() => {});
  };

  // ⛔ Freno anti-batch-a-vuoto (stessa lezione di rpgmaker/danganronpa:
  // sul cloud un batch vuoto costa credito, in locale segnala Ollama giù).
  const MAX_VUOTI = 3;
  let batchVuoti = 0;
  let sinceSave = 0;
  const lastMiss = new Map<string, MissCause>(); // perché una frase resta fuori (UI-01)
  for (let i = 0; i < todo.length; i += CHUNK) {
    if (isStopRequested(opts.gamePath)) break;
    const slice = todo.slice(i, i + CHUNK);
    const outs = await translateSlice(slice.map(r => r.original));
    let accettateNelBatch = 0;
    outs.forEach((raw, k) => {
      const orig = slice[k].original;
      const kept = accept(orig, (raw || '').trim());
      if (kept !== null) { translations[orig] = kept; accettateNelBatch++; }
      else lastMiss.set(orig, missCauseOf(orig, raw));
    });
    if (accettateNelBatch === 0) {
      batchVuoti++;
      clientLogger.warn(`[Hendrix] batch senza traduzioni accettate (${batchVuoti}/${MAX_VUOTI}) — backend: ${backend}`);
      if (batchVuoti >= MAX_VUOTI) {
        clientLogger.error(`[Hendrix] FERMO: ${MAX_VUOTI} batch di fila a vuoto — backend: ${backend}. Cause tipiche: ${backend === 'cloud' ? 'credito/API key esaurita o non configurata' : 'Ollama spento o modello non installato'}. Salvo il checkpoint e applico quanto c'è.`);
        break;
      }
    } else {
      batchVuoti = 0;
    }
    done += slice.length;
    sinceSave += slice.length;
    report({ phase: 'translate', done, total });

    if (sinceSave >= SAVE_EVERY) {
      await syncRowsAndSave(); // checkpoint + applica risultati parziali in-game
      sinceSave = 0;
    }
  }

  // Senza nemmeno una traduzione non si tocca il gioco: abilitare il plugin
  // con la colonna vuota lo farebbe partire in una lingua che non c'è.
  if (Object.keys(translations).length === 0) {
    throw new Error(`nessuna traduzione ottenuta dal motore AI (${backend})`);
  }

  // Finalizzazione: salva, applica colonna, abilita plugin + lingua.
  await syncRowsAndSave();
  report({ phase: 'apply', done, total });
  const applied = await invoke<{ applied: number }>('apply_hendrix_translations', {
    csvPath: det.csv_path, translations, targetLanguage: tgt, outputPath: det.csv_path,
  });
  report({ phase: 'enable', done, total });
  await invoke<string>('enable_hendrix_localization', {
    gamePath: opts.gamePath, symbol: tgt, name, setDefault: true,
  });
  report({ phase: 'done', done, total });
  // `applied` conta le RIGHE del CSV (24.013 su Look Outside, con i doppioni);
  // `total` le frasi uniche (21.081). Il confronto giusto è `translated`/`total`.
  return {
    applied: applied.applied, translated: Object.keys(translations).length, total,
    model: backend === 'cloud' ? `cloud:${cloudProvider || 'sconosciuto'}` : `ollama:${model}`,
    // Frasi uniche come `total` (i nomi di file restano fuori di proposito).
    byCause: countMisses(new Set(todo.map(r => r.original).filter(o => !translations[o])), lastMiss),
    sample: buildSample(pairsFromMap(translations)),
  };
}
