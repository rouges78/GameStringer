// Flusso condiviso per la traduzione di giochi Visionaire Studio (stringhe nel
// binario game.veb / .vis). Estrae le stringhe, traduce via Ollama
// (offline_translate_batch) e applica con patch_vis_strings (che crea backup
// .gs_bak automatico). Checkpoint/resume su idb-keyval: un job lungo (decine di
// migliaia di stringhe in locale) sopravvive a interruzioni e applica risultati
// parziali in-game.
//
// Coerente con il pattern "hero" degli altri motori (Ren'Py/Hendrix):
// orchestratore lib/<engine>-translate.ts + ramo in startAutoTranslate.

import { invoke } from '@/lib/tauri-api';
import { buildSample, pairsFromMap, type SamplePair } from '@/lib/string-it/sample';
import { runPreflight } from '@/lib/string-it/preflight';
import { translateWithoutEdgeCodes } from '@/lib/string-it/edge-codes';
import { acceptVisionaire, VIS_CODE as CODE } from '@/lib/string-it/visionaire-accept';
import type { RejectLine } from '@/lib/string-it/rejects';
import { get, set, del, keys } from 'idb-keyval';
import { gamePathKey } from '@/lib/game-path';
import { isLikelyName } from '@/lib/godot-translate';
import { translateWithFallbackBatched } from '@/lib/ai/ai-translate-direct';
import { chainAnswers, countMisses, missCauseOf, type MissCause } from '@/lib/string-it/run-log';
import { projectService } from '@/lib/services/translation-projects';
import { ollamaArgs } from '@/lib/ai/ollama-endpoint';

export type VisionaireBackend = 'ollama' | 'cloud';

export interface VisionaireProgress {
  phase: 'scan' | 'extract' | 'translate' | 'apply' | 'done';
  done: number;
  total: number;
}

interface VisString {
  index: number;
  text: string;
  offset_in_veb: number;
  language_id: number;
}

// Codici/placeholder da preservare: {var}, <tag>, %s/%d/%1, \n.
// Quelli ai bordi escono dal modello e rientrano dopo; gli altri si VALIDANO soltanto. Se la traduzione perde/altera i codici la
// scartiamo e lasciamo la stringa non tradotta (ritentata al resume), così non
// finiscono codici rotti nel game.veb.
// I codici che non portano testo: ai bordi della riga il modello non li vede (AR-11).
const EDGE_MARKUP = /<[^>]+>|\\n/;

/** Tolti i codici non resta una lettera: numeri, «...», variabili di sistema. */
export function hasVisText(s: string): boolean {
  return /\p{L}/u.test(s.replace(CODE, ''));
}

/**
 * Dopo un ripristino la cache in IndexedDB va buttata: la copia su disco è già
 * stata spostata, e quella in cache non ha il testo sorgente per verificarsi.
 * Su Memoria (22/12/2026) 3.891 righe di una corsa andata male rientravano così
 * nella corsa dopo, senza essere mai ritentate.
 */
export async function forgetVisionaireCheckpoint(gamePath: string): Promise<void> {
  const prefix = `gs_vis_ckpt_${gamePathKey(gamePath)}_`;
  for (const k of await keys()) if (String(k).startsWith(prefix)) await del(k);
}

/** Riga del checkpoint su disco (`gamestringer_ckpt_<lang>.json`). */
export interface VisCheckpointRow {
  id: string;
  original: string;
  translated: string;
}

/**
 * Riaggancia un checkpoint alle stringhe dell'archivio di OGGI.
 *
 * L'indice è la posizione nell'elenco dell'estrattore, non un identificativo:
 * cambia se il gioco viene aggiornato o reinstallato (Foolish Mortals,
 * 19/11/2026: 25.645 stringhe prima, 33.221 dopo). Le righe che portano il
 * testo sorgente (`original`) si verificano contro l'archivio: valgono
 * all'indice se lì c'è ancora il sorgente (o la traduzione già applicata),
 * altrimenti si riassegnano alla stringa col medesimo testo. Le righe vecchie
 * senza `original` restano legate all'indice come prima: non c'è modo di
 * verificarle.
 */
export function reconcileVisCheckpoint(
  rows: VisCheckpointRow[],
  current: { index: number; text: string }[],
): { translations: Record<number, string>; sources: Record<number, string> } {
  const textAt = new Map(current.map(s => [s.index, s.text]));
  const translations: Record<number, string> = {};
  const sources: Record<number, string> = {};
  const moved = new Map<string, string>(); // sorgente → traduzione, indice non più valido
  for (const r of rows) {
    if (!r.translated) continue;
    const i = Number(r.id);
    if (!r.original) { translations[i] = r.translated; continue; }
    const cur = textAt.get(i);
    // trimEnd: la patch riempie di spazi la coda della regione originale.
    if (cur !== undefined && (cur === r.original || cur.trimEnd() === r.translated.trimEnd())) {
      translations[i] = r.translated;
      sources[i] = r.original;
    } else {
      moved.set(r.original, r.translated);
    }
  }
  if (moved.size > 0) {
    for (const s of current) {
      if (translations[s.index] !== undefined) continue;
      const t = moved.get(s.text);
      if (t !== undefined) { translations[s.index] = t; sources[s.index] = s.text; }
    }
  }
  return { translations, sources };
}

function lsGet(key: string): string | null {
  try { return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null; } catch { return null; }
}

// ── Stop richiesto dall'utente ──────────────────────────────────────────────
// Fino al 03/08/2026 un job da ore si fermava SOLO chiudendo la app (Ctrl+C
// in dev): il pulsante Annulla del widget ora imposta questo flag e il loop
// lo controlla tra un blocco e l'altro. Fermarsi TRA i blocchi significa:
// checkpoint scritto (disco+idb), patch parziale applicata, niente stato a
// metà. Il resume riparte esattamente da lì.
const stopRequests = new Set<string>();
export function requestVisionaireStop(gamePath: string): void {
  stopRequests.add(gamePathKey(gamePath));
}

// Traduce un blocco di testi col backend scelto, restituendo le traduzioni
// allineate per indice. Cloud = Gemini→fallback (veloce); Ollama = locale.
async function translateChunk(
  // model opzionale: se assente, il comando Rust sceglie il migliore tra i
  // modelli installati (resolve_model) — vedi nota in runVisionaireTranslation.
  texts: string[], tgt: string, backend: VisionaireBackend, model?: string,
  onProvider?: (provider: string) => void,
): Promise<string[]> {
  if (backend === 'cloud') {
    const res = await translateWithFallbackBatched(
      { texts, targetLanguage: tgt, sourceLanguage: 'en' }, 20
    );
    if (res.provider) onProvider?.(res.provider);
    return chainAnswers(res);
  }
  const res = await invoke<{ translated: string }[]>('offline_translate_batch', {
    texts, sourceLang: 'en', targetLang: tgt, model, ...ollamaArgs(),
  });
  return res.map(r => r.translated);
}

export async function runVisionaireTranslation(opts: {
  gamePath: string;
  targetLang?: string;
  backend?: VisionaireBackend;
  model?: string;
  chunkSize?: number;
  // Meta gioco: se presenti, il job crea/aggiorna una voce nella pagina "Progetti".
  gameId?: string;
  gameName?: string;
  gameImage?: string;
  onProgress?: (p: VisionaireProgress) => void;
}): Promise<{ applied: number; total: number; translated: number; backend: VisionaireBackend; stopped?: boolean; model: string; unchanged: number; byCause?: Partial<Record<MissCause, number>>; sample?: SamplePair[]; rejects?: RejectLine[] }> {
  const tgt = (opts.targetLang || 'it').toLowerCase();
  const backend: VisionaireBackend = opts.backend || 'ollama';
  // Niente default cablato. Il 03/08/2026 'gemma4:e4b' hardcoded ha prodotto
  // 25.936 errori 404 su Foolish Mortals — e la diagnosi di allora («modello
  // fantasma, nome inventato») era SBAGLIATA: gemma4:e4b esiste eccome nella
  // libreria Ollama (verificato 08/08/2026). Il 404 di Ollama significa
  // «modello non presente IN LOCALE», non «modello inesistente»: era
  // semplicemente non scaricato su quella macchina. La cura non cambia — un
  // default cablato è sbagliato comunque, perché nomina un modello che non
  // sappiamo se l'utente ha — ma la causa sì, e una causa sbagliata scritta
  // nei commenti si ripete per anni. Con undefined il comando Rust sceglie il
  // migliore tra i modelli DAVVERO installati (resolve_model), che fa anche da
  // rete di sicurezza se localStorage contiene un modello disinstallato.
  const model = opts.model || lsGet('gs_hendrix_model') || undefined;
  // Cloud parallelizza internamente → blocchi più grandi; Ollama è seriale.
  const CHUNK = opts.chunkSize || Number(lsGet('gs_vis_chunk')) || (backend === 'cloud' ? 200 : 40);
  const SAVE_EVERY = 400; // checkpoint + apply parziale ogni ~400 stringhe
  const EXTRACT_PAGE = 2000; // estrai a pagine per non caricare tutto in memoria
  const report = opts.onProgress || (() => {});
  let cloudProvider = '';
  const translate = (texts: string[]) => translateWithoutEdgeCodes(texts, EDGE_MARKUP,
    (bodies) => translateChunk(bodies, tgt, backend, model, (p) => { cloudProvider = p; }));
  // Con Ollama senza modello scelto lo decide il comando Rust: il nome non c'è.
  const modelLabel = () => backend === 'cloud' ? `cloud:${cloudProvider || 'sconosciuto'}` : model ? `ollama:${model}` : 'ollama';

  // 1) Scan: numero totale di stringhe
  report({ phase: 'scan', done: 0, total: 0 });
  const info = await invoke<{ version?: string; file_count?: number; total_strings: number }>(
    'scan_vis_strings', { gamePath: opts.gamePath }
  );
  const total = info.total_strings;

  // Checkpoint per questo gioco+lingua: index -> testo tradotto.
  // gamePathKey: chiave stabile anche se il path arriva con separatori/casing diversi.
  const ckptKey = `gs_vis_ckpt_${gamePathKey(opts.gamePath)}_${tgt}`;
  // ⚠️ L'IndexedDB è legata all'ORIGINE del webview, e in dev la porta cambia
  // a ogni avvio (port-manager): il 03/08/2026 un checkpoint da 16.164
  // stringhe è "sparito" così — porta nuova, origine nuova, tutto da zero.
  // Per questo il checkpoint vive ANCHE su disco (via Rust, accanto al
  // gioco): sopravvive a porte, riavvii e reinstallazioni. idb resta come
  // cache veloce; il file è la verità.
  const diskCkptPath = `${opts.gamePath}/gamestringer_ckpt_${tgt}.json`;
  let translations: Record<number, string> =
    (await get<Record<number, string>>(ckptKey).catch(() => undefined)) || {};
  if (Object.keys(translations).length === 0) {
    // Migrazione: checkpoint salvati prima della normalizzazione (chiave col path grezzo)
    const legacyKey = `gs_vis_ckpt_${opts.gamePath}_${tgt}`;
    if (legacyKey !== ckptKey) {
      const legacy = await get<Record<number, string>>(legacyKey).catch(() => undefined);
      if (legacy && Object.keys(legacy).length > 0) {
        translations = legacy;
        await set(ckptKey, legacy).catch(() => {});
        await del(legacyKey).catch(() => {});
      }
    }
  }
  // Il file su disco si legge più sotto, dopo l'estrazione: va confrontato con
  // le stringhe dell'archivio di oggi (reconcileVisCheckpoint).

  // Registra il gioco nella pagina "Progetti" (IndexedDB), così appare appena
  // si inizia a lavorarci e mostra il progresso reale.
  let projectId: string | null = null;
  if (opts.gameId) {
    try {
      const proj = await projectService.createOrGetProject({
        gameId: opts.gameId,
        gameName: opts.gameName || opts.gameId,
        gameImage: opts.gameImage,
        engine: 'Visionaire Studio',
        sourceLanguage: 'en',
        targetLanguage: tgt,
        // Identità per percorso: senza, il backfill (gameId `vis-<path>`) e
        // questo job (gameId di libreria) creavano DUE progetti per lo stesso
        // gioco e la pagina Progetti ne sommava i contatori.
        gamePathKey: gamePathKey(opts.gamePath),
        files: [{ path: opts.gamePath, name: 'data.vis', type: 'visionaire', strings: total }],
      });
      projectId = proj.id;
      // Allinea il totale (un progetto esistente potrebbe averlo a 0).
      if (proj.totalStrings !== total) {
        proj.totalStrings = total;
        await projectService.saveProject(proj);
      }
    } catch { /* progetto non disponibile: si prosegue comunque */ }
  }
  const syncProject = async () => {
    if (projectId) {
      await projectService.updateProgress(projectId, Object.keys(translations).length).catch(() => {});
    }
  };

  // 2) Estrazione a pagine
  report({ phase: 'extract', done: 0, total });
  const all: VisString[] = [];
  for (let off = 0; off < total; off += EXTRACT_PAGE) {
    const page = await invoke<VisString[]>('extract_vis_strings', {
      gamePath: opts.gamePath, offset: off, limit: EXTRACT_PAGE,
    });
    if (!page.length) break;
    all.push(...page);
  }

  // Checkpoint su disco, riagganciato alle stringhe appena estratte. Le righe
  // col testo sorgente comandano su idb: se l'archivio è cambiato, l'indice
  // salvato in idb punta a un'altra frase. Ciò che è solo in idb (scrittura su
  // disco fallita) resta com'è.
  let sources: Record<number, string> = {};
  try {
    const rows = await invoke<VisCheckpointRow[]>(
      'load_hendrix_translations', { inputPath: diskCkptPath }
    );
    const rec = reconcileVisCheckpoint(rows, all);
    for (const r of rows) if (r.original) delete translations[Number(r.id)];
    translations = { ...translations, ...rec.translations };
    sources = rec.sources;
    if (rows.length > 0) await set(ckptKey, translations).catch(() => {});
  } catch { /* nessun checkpoint su disco */ }

  // Accetta solo se i codici combaciano e la stringa è effettivamente cambiata
  // (evita di marcare come "fatte" stringhe rimaste in lingua originale).
  const accept = acceptVisionaire;
  // Righe che restano com'erano perché è giusto così: numeri, variabili, nomi.
  const kept = new Set<string>(all.filter(s => !hasVisText(s.text)).map(s => s.text));
  const daFare = (s: { text: string; index: number }) => !kept.has(s.text) && translations[s.index] === undefined;
  const unchanged = () => all.filter(s => kept.has(s.text) && translations[s.index] === undefined).length;

  // Prova a secco: 20 righe prima di tutto il resto. Questo flusso applica
  // al gioco a ogni salvataggio, quindi un traduttore che non va va fermato qui.
  const prova = await runPreflight(
    all.filter(daFare).map(s => s.text),
    (texts) => translate(texts),
    accept,
    all.filter(s => !kept.has(s.text) && translations[s.index] !== undefined).map(s => s.text),
  );
  for (const s of all) {
    const t = daFare(s) ? prova.translated.get(s.text) : undefined;
    if (t) { translations[s.index] = t; sources[s.index] = s.text; }
  }

  // Da tradurre: testo non vuoto e indice non già nel checkpoint
  // Ogni testo una volta sola: su Memoria 13.849 battute sono 7.566 testi diversi.
  const byText = new Map<string, number[]>();
  for (const s of all) if (daFare(s)) byText.set(s.text, [...(byText.get(s.text) ?? []), s.index]);
  const todo = Array.from(byText.keys());
  let done = all.length - all.filter(daFare).length;
  report({ phase: 'translate', done, total });

  const toMap = (): Record<number, string> => {
    const m: Record<number, string> = {};
    for (const k of Object.keys(translations)) m[Number(k)] = translations[Number(k)];
    return m;
  };

  const flush = async () => {
    await set(ckptKey, translations).catch(() => {});
    // Copia su disco: è QUESTA la persistenza vera (vedi nota su diskCkptPath).
    // original = testo sorgente: è ciò che permette di riagganciare la
    // traduzione quando l'indice cambia (gioco aggiornato o reinstallato).
    // Vuoto solo per le righe nate prima del 21/11/2026.
    await invoke('save_hendrix_translations', {
      outputPath: diskCkptPath,
      strings: Object.keys(translations).map(k => ({
        id: String(k), original: sources[Number(k)] ?? '', translated: translations[Number(k)], context: '',
      })),
    }).catch(() => {});
    // patch_vis_strings è idempotente (backup .gs_bak creato una volta sola):
    // applica i risultati parziali così sono già provabili in-game.
    await invoke('patch_vis_strings', { gamePath: opts.gamePath, translations: toMap() }).catch(() => {});
    await syncProject(); // aggiorna il progresso nella pagina "Progetti"
  };

  // 3) Traduzione a blocchi via Ollama
  let sinceSave = 0;
  // Perché una riga resta fuori (UI-01); le righe ancora da fare a fine corsa.
  const lastMiss = new Map<number, MissCause>();
  const missing = () => countMisses(all.filter(daFare).map(s => s.index), lastMiss);
  const sample = () => buildSample(Object.entries(translations).filter(([i]) => sources[i as unknown as number] !== undefined).map(([i, target]) => ({ key: i, source: sources[i as unknown as number], target })));
  const stopped = () => stopRequests.delete(gamePathKey(opts.gamePath));
  const stopNow = async () => {
    // Stop pulito: salva e applica quanto fatto, poi esci senza errore.
    await flush();
    const translated = Object.keys(translations).length + unchanged();
    report({ phase: 'done', done, total });
    return { applied: translated, total, translated, backend, stopped: true, model: modelLabel(), unchanged: unchanged(), byCause: missing(), sample: sample(), rejects: rejects() };
  };
  // L'ultima risposta scartata per ogni testo, per il rigioco a costo zero (FN-09).
  const answers = new Map<string, string>();
  const rejects = (): RejectLine[] => Array.from(byText)
    .filter(([text, ix]) => answers.has(text) && !kept.has(text) && translations[ix[0]] === undefined)
    .map(([text, ix]) => ({ key: String(ix[0]), source: text, raw: answers.get(text)!, rule: missCauseOf(text, answers.get(text)), rows: ix.length, lang: tgt }));
  // Tiene la traduzione per tutte le battute con quel testo; false se è da rifare.
  const keep = (text: string, raw: string): boolean => {
    const out = (raw || '').trim();
    const ok = out && !out.startsWith('[ERRORE]') && accept(text, out) !== null;
    if (!ok) answers.set(text, raw ?? '');
    for (const index of byText.get(text)!) {
      if (ok) { translations[index] = out; sources[index] = text; } else lastMiss.set(index, missCauseOf(text, raw));
    }
    return Boolean(ok);
  };
  const rejected: string[] = [];
  for (let i = 0; i < todo.length; i += CHUNK) {
    if (stopped()) return stopNow();
    const slice = todo.slice(i, i + CHUNK);
    const outs = await translate(slice);
    slice.forEach((text, k) => { if (!keep(text, outs[k])) rejected.push(text); });
    const rows = slice.reduce((n, text) => n + byText.get(text)!.length, 0);
    done += rows;
    sinceSave += rows;
    report({ phase: 'translate', done, total });
    if (sinceSave >= SAVE_EVERY) { await flush(); sinceSave = 0; }
  }

  // Secondo giro, una riga alla volta: nel lotto il modello ne salta qualcuna.
  // Un nome che torna uguale anche da solo («Harun») è giusto così.
  for (const text of rejected) {
    if (stopped()) return stopNow();
    const [raw] = await translate([text]);
    if (!keep(text, raw) && missCauseOf(text, raw) === 'untranslated' && isLikelyName(text.replace(CODE, ''))) kept.add(text);
  }

  // 4) Applicazione finale
  report({ phase: 'apply', done, total });
  await flush();
  const result = await invoke<{ patched?: number }>('patch_vis_strings', {
    gamePath: opts.gamePath, translations: toMap(),
  });

  const translated = Object.keys(translations).length + unchanged();
  await syncProject(); // progresso finale nella pagina "Progetti"
  report({ phase: 'done', done: total, total });
  return {
    applied: result?.patched ?? translated, total, translated, backend, model: modelLabel(), unchanged: unchanged(), byCause: missing(),
    sample: sample(), rejects: rejects(),
  };
}
