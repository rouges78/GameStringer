// Flusso condiviso per la traduzione di giochi TyranoScript / Electron-VN
// (stringhe nei file .ks dentro resources/app.asar). Estrae le stringhe con
// extract_tyrano_strings, traduce via cloud (Gemini→fallback) o Ollama e
// applica UNA volta a fine job con apply_tyrano_patch (backup app.asar.bak
// automatico, ripristinabile con restore_tyrano_backup).
//
// Nota backend: apply_tyrano_patch supporta SOLO giochi con app.asar (i giochi
// a cartella resources/app non vengono patchati) e sostituisce `original` →
// `translated` riga per riga. Per questo l'apply è singolo e finale: un apply
// parziale ripetuto non ritroverebbe più le `original` già sostituite.
// Checkpoint/resume su idb-keyval: la fase di traduzione riprende da dove era.
//
// Coerente con il pattern "hero" degli altri motori (Ren'Py/Hendrix/Visionaire):
// orchestratore lib/<engine>-translate.ts + ramo in startAutoTranslate.

import { isStopRequested } from '@/lib/string-it/stop';
import { invoke } from '@/lib/tauri-api';
import { buildSample, pairsFromMap, type SamplePair } from '@/lib/string-it/sample';
import { runPreflight } from '@/lib/string-it/preflight';
import { translateWithoutEdgeCodes } from '@/lib/string-it/edge-codes';
import { get, set, del } from 'idb-keyval';
import { gamePathKey } from '@/lib/game-path';
import { translateWithFallbackBatched } from '@/lib/ai/ai-translate-direct';
import { chainAnswers, countMisses, missCauseOf, type MissCause } from '@/lib/string-it/run-log';
import { ollamaArgs } from '@/lib/ai/ollama-endpoint';

export type TyranoBackend = 'ollama' | 'cloud';

export interface TyranoProgress {
  phase: 'detect' | 'extract' | 'translate' | 'apply' | 'done';
  done: number;
  total: number;
}

interface TyranoString {
  id: string;
  original: string;
  translated: string;
  file: string;
  line_number: number;
  string_type: string;
  character?: string | null;
}

// Errori "parlanti" per il chiamante (mappati su chiavi i18n nel game-detail).
export const TYRANO_ERR_NO_ASAR = 'TYRANO_NO_ASAR';
export const TYRANO_ERR_NO_STRINGS = 'TYRANO_NO_STRINGS';

// Codici/markup da preservare nei testi .ks: tag Tyrano [l]/[r]/[ruby …],
// tag HTML-like, placeholder {var}/%s e \n. Quelli ai bordi escono dal modello e rientrano dopo; gli altri si VALIDANO soltanto:
// se la traduzione perde/altera i codici la scartiamo (ritentata al resume).
const CODE = /(\[[^\]]*\]|\{[^}]*\}|<[^>]+>|%[sd0-9]|\\n)/g;
// I codici che non portano testo: ai bordi della riga il modello non li vede (AR-11).
// [emb] è una variabile e [ruby] si lega al carattere dopo: restano nel testo.
const EDGE_MARKUP = /\[(?!emb\b|ruby\b)[^\]]*\]|<[^>]+>|\\n/;
function codeKey(s: string): string {
  return (s.match(CODE) ?? []).slice().sort().join('');
}

// Heuristica lingua sorgente: la maggior parte dei giochi TyranoScript è
// giapponese. Se una quota significativa delle stringhe contiene CJK → 'ja'.
function guessSourceLang(texts: string[]): string {
  const sample = texts.slice(0, 500);
  if (!sample.length) return 'en';
  const cjk = sample.filter(t => /[぀-ヿ㐀-鿿]/.test(t)).length;
  return cjk / sample.length > 0.3 ? 'ja' : 'en';
}

function lsGet(key: string): string | null {
  try { return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null; } catch { return null; }
}

async function translateChunk(
  texts: string[], src: string, tgt: string, backend: TyranoBackend, model: string,
  onProvider?: (provider: string) => void,
): Promise<string[]> {
  if (backend === 'cloud') {
    const res = await translateWithFallbackBatched(
      { texts, targetLanguage: tgt, sourceLanguage: src }, 20
    );
    if (res.provider) onProvider?.(res.provider);
    return chainAnswers(res);
  }
  const res = await invoke<{ translated: string }[]>('offline_translate_batch', {
    texts, sourceLang: src, targetLang: tgt, model, ...ollamaArgs(),
  });
  return res.map(r => r.translated);
}

export async function runTyranoTranslation(opts: {
  gamePath: string;
  targetLang?: string;
  backend?: TyranoBackend;
  model?: string;
  chunkSize?: number;
  onProgress?: (p: TyranoProgress) => void;
}): Promise<{ applied: number; total: number; translated: number; backend: TyranoBackend; sourceLang: string; model: string; byCause?: Partial<Record<MissCause, number>>; sample?: SamplePair[] }> {
  const tgt = (opts.targetLang || 'it').toLowerCase();
  const backend: TyranoBackend = opts.backend || 'ollama';
  const model = opts.model || lsGet('gs_hendrix_model') || 'gemma4:e4b';
  const CHUNK = opts.chunkSize || (backend === 'cloud' ? 200 : 40);
  const SAVE_EVERY = 400; // checkpoint su idb-keyval ogni ~400 stringhe
  const report = opts.onProgress || (() => {});
  let cloudProvider = '';
  const translate = (texts: string[], src: string) =>
    translateWithoutEdgeCodes(texts, EDGE_MARKUP,
      (bodies) => translateChunk(bodies, src, tgt, backend, model, (p) => { cloudProvider = p; }));

  // 1) Detect: il patch backend supporta solo app.asar → fallire subito e onesti.
  report({ phase: 'detect', done: 0, total: 0 });
  const game = await invoke<{ has_asar: boolean; total_strings: number }>(
    'detect_tyrano_game', { gamePath: opts.gamePath }
  );
  if (!game.has_asar) throw new Error(TYRANO_ERR_NO_ASAR);

  // 2) Estrazione stringhe dai .ks (dentro l'asar)
  report({ phase: 'extract', done: 0, total: 0 });
  const extraction = await invoke<{ success: boolean; strings: TyranoString[]; total_count: number }>(
    'extract_tyrano_strings', { gamePath: opts.gamePath }
  );
  const all = (extraction?.strings || []).filter(s => s.original && s.original.trim());
  const total = all.length;
  if (!total) throw new Error(TYRANO_ERR_NO_STRINGS);

  const src = guessSourceLang(all.map(s => s.original));

  // Checkpoint per questo gioco+lingua: id stringa -> testo tradotto.
  // gamePathKey: chiave stabile anche se il path arriva con separatori/casing diversi.
  const ckptKey = `gs_tyrano_ckpt_${gamePathKey(opts.gamePath)}_${tgt}`;
  let translations: Record<string, string> =
    (await get<Record<string, string>>(ckptKey).catch(() => undefined)) || {};
  if (Object.keys(translations).length === 0) {
    // Migrazione: checkpoint salvati prima della normalizzazione (chiave col path grezzo)
    const legacyKey = `gs_tyrano_ckpt_${opts.gamePath}_${tgt}`;
    if (legacyKey !== ckptKey) {
      const legacy = await get<Record<string, string>>(legacyKey).catch(() => undefined);
      if (legacy && Object.keys(legacy).length > 0) {
        translations = legacy;
        await set(ckptKey, legacy).catch(() => {});
        await del(legacyKey).catch(() => {});
      }
    }
  }

  // Accetta solo se i codici combaciano e la stringa è effettivamente cambiata.
  const accept = (orig: string, out: string) => (out !== orig && codeKey(out) === codeKey(orig) ? out : null);

  // Prova a secco: 20 righe prima di tutto il resto, e prima dell'apply.
  const prova = await runPreflight(
    all.filter(s => translations[s.id] === undefined).map(s => s.original),
    (texts) => translate(texts, src),
    accept,
    all.filter(s => translations[s.id] !== undefined).map(s => s.original),
  );
  for (const s of all) {
    const t = translations[s.id] === undefined ? prova.translated.get(s.original) : undefined;
    if (t) translations[s.id] = t;
  }

  // Ogni testo una volta sola: le righe gemelle ricevono lo stesso esito, anche
  // quelle di un testo già tradotto in un giro precedente.
  const known = new Map(all.filter(s => translations[s.id] !== undefined).map(s => [s.original, translations[s.id]]));
  const twins = new Map<string, TyranoString[]>();
  for (const s of all) {
    if (translations[s.id] !== undefined) continue;
    const t = known.get(s.original);
    if (t !== undefined) { translations[s.id] = t; continue; }
    twins.set(s.original, [...(twins.get(s.original) ?? []), s]);
  }
  const todo = Array.from(twins.keys());
  let done = all.filter(s => translations[s.id] !== undefined).length;
  report({ phase: 'translate', done, total });

  // 3) Traduzione a blocchi (checkpoint periodico, resume automatico)
  let sinceSave = 0;
  const lastMiss = new Map<string, MissCause>(); // perché una riga resta fuori (UI-01)
  for (let i = 0; i < todo.length; i += CHUNK) {
    if (isStopRequested(opts.gamePath)) break;
    const slice = todo.slice(i, i + CHUNK);
    const outs = await translate(slice, src);
    outs.forEach((raw, k) => {
      const out = (raw || '').trim();
      const ok = Boolean(out) && !out.startsWith('[ERRORE]') && accept(slice[k], out) !== null;
      for (const s of twins.get(slice[k])!) {
        if (ok) translations[s.id] = out; else lastMiss.set(s.id, missCauseOf(s.original, raw));
      }
    });
    const rows = slice.reduce((n, t) => n + twins.get(t)!.length, 0);
    done += rows;
    sinceSave += rows;
    report({ phase: 'translate', done, total });
    if (sinceSave >= SAVE_EVERY) {
      await set(ckptKey, translations).catch(() => {});
      sinceSave = 0;
    }
  }
  await set(ckptKey, translations).catch(() => {});

  // 4) Applicazione UNICA e finale (estrae asar, patcha i .ks, repack + backup)
  report({ phase: 'apply', done, total });
  const payload = all
    .filter(s => translations[s.id] !== undefined)
    .map(s => ({ ...s, translated: translations[s.id] }));
  const result = await invoke<{ success: boolean; strings_replaced: number; files_patched: number }>(
    'apply_tyrano_patch', { gamePath: opts.gamePath, strings: payload }
  );

  const translated = payload.length;
  report({ phase: 'done', done: total, total });
  return {
    applied: result?.strings_replaced ?? translated, total, translated, backend, sourceLang: src,
    model: backend === 'cloud' ? `cloud:${cloudProvider || 'sconosciuto'}` : `ollama:${model}`,
    byCause: countMisses(all.filter(s => translations[s.id] === undefined).map(s => s.id), lastMiss),
    sample: buildSample(payload.map(s => ({ key: String(s.id), source: s.original, target: s.translated }))),
  };
}
