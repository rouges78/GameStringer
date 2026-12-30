// String it per i giochi Godot con un `*.en.translation` dentro il .pck
// (The Incident at Galley House, 13/12/2026).
//
// Rust (godot_patcher.rs) legge i testi inglesi e, a traduzione finita, aggiunge
// in coda al .pck il .translation italiano al posto dell'inglese: niente menu
// lingue da toccare, niente override accanto all'exe (che questi Godot, compilati
// senza path override, non caricano). Checkpoint/resume come Hendrix.

import { isStopRequested } from '@/lib/string-it/stop';
import { invoke } from '@/lib/tauri-api';
import { buildSample, pairsFromMap, type SamplePair } from '@/lib/string-it/sample';
import { ollamaArgs } from '@/lib/ai/ollama-endpoint';
import { translateWithFallbackBatched } from '@/lib/ai/ai-translate-direct';
import { getTranslationBackend, type TranslationBackend } from '@/lib/translation-backend';
import { acceptOfflineTranslation, withOriginalEdges } from '@/lib/hendrix-translate';
import { chainAnswers, type MissCause } from '@/lib/string-it/run-log';
import { clientLogger } from '@/lib/client-logger';

export interface GodotProgress {
  phase: 'extract' | 'translate' | 'apply' | 'done';
  done: number;
  total: number;
}

interface ProgressRow { id: string; original: string; translated: string; context: string }

// Tag BBCode, segnaposto e {variabili}: devono tornare identici, come i codici RPG Maker.
const GODOT_TOKENS = /\[\/?[A-Za-z][^\]]*\]|%[-+0-9.]*[sdif]|\{[^}]*\}/g;
function tokenKey(s: string): string {
  return (s.match(GODOT_TOKENS) ?? []).slice().sort().join('\u0001');
}

/** Traduzione accettabile: codici ok (come Hendrix) e stessi tag/segnaposto dell'originale. */
export function acceptGodotTranslation(orig: string, out: string): string | null {
  const ok = acceptOfflineTranslation(orig, out);
  if (ok === null) return null;
  return tokenKey(ok) === tokenKey(orig) ? ok : null;
}

/**
 * C'è qualcosa da tradurre una volta tolti tag e segnaposto? Galley House
 * (18/12/2026): codici di stanza ("KI") e contatori («[leaves]7[/leaves]»)
 * erano 82 delle 186 righe rimaste in inglese. Restano come sono.
 */
export function hasWordsToTranslate(orig: string): boolean {
  return /\p{L}{3,}/u.test(orig.replace(GODOT_TOKENS, ''));
}

/** Un nome proprio breve («Pippa Smith»): se torna identico è giusto così. */
export function isLikelyName(orig: string): boolean {
  // «Martha?», «Eddie!», «@Reya_Beckon [Standard User]» (Galley House).
  const words = orig.replace(GODOT_TOKENS, '').trim().replace(/[?!…]+$/u, '').split(/\s+/).filter(Boolean);
  return words.length > 0 && words.length <= 4 && words.every(w => /^(@[\p{L}\d_]+|\p{Lu}[\p{L}'’.-]*)$/u.test(w));
}

/** Tag e segnaposto → `<0>`, `<1>`…: il modello li tocca meno dei tag del gioco. */
export function maskTags(orig: string): { masked: string; tags: string[] } {
  const tags: string[] = [];
  const masked = orig.replace(GODOT_TOKENS, t => { tags.push(t); return `<${tags.length - 1}>`; });
  return { masked, tags };
}

/** Rimette i tag; null se il modello ne ha perso, inventato o ripetuto uno. */
export function unmaskTags(out: string, tags: string[]): string | null {
  const seen = [...out.matchAll(/<(\d+)>/g)].map(m => Number(m[1])).sort((a, b) => a - b);
  if (seen.length !== tags.length || seen.some((v, i) => v !== i)) return null;
  return out.replace(/<(\d+)>/g, (_, i) => tags[Number(i)]);
}

export async function runGodotTranslation(opts: {
  gamePath: string;
  targetLang?: string;
  gameId?: string;
  model?: string;
  chunkSize?: number;
  backend?: TranslationBackend;
  onProgress?: (p: GodotProgress) => void;
}): Promise<{ applied: number; total: number; unchanged: number; byCause: Partial<Record<MissCause, number>>; model: string; sample?: SamplePair[] }> {
  const tgt = (opts.targetLang || 'it').toLowerCase();
  const model = opts.model || 'gemma4:e4b';
  const backend = opts.backend || getTranslationBackend('godot');
  const CHUNK = opts.chunkSize || 40;
  // Chi ha tradotto davvero, per il referto della corsa (AR-04).
  let cloudProvider = '';
  const SAVE_EVERY = 400;
  const report = opts.onProgress || (() => {});
  const progressPath = `${opts.gamePath.replace(/[\\/]+$/, '')}/gamestringer_godot_${tgt}.json`;

  report({ phase: 'extract', done: 0, total: 0 });
  // L'estrazione rimette comunque il .pck originale: qui si sa se era già tradotto.
  const wasTranslated = await invoke<boolean>('restore_godot_pck', { gamePath: opts.gamePath });
  const extraction = await invoke<{ strings: string[]; messages: number }>(
    'extract_godot_translation_strings', { gamePath: opts.gamePath }
  );
  const rows: ProgressRow[] = extraction.strings.map((s, i) => ({ id: String(i + 1), original: s, translated: '', context: '' }));
  const total = rows.length;

  const translations: Record<string, string> = {};
  try {
    const saved = await invoke<ProgressRow[]>('load_hendrix_translations', { inputPath: progressPath });
    for (const r of saved) if (r.translated) translations[r.original] = r.translated;
  } catch { /* nessun checkpoint */ }

  // Niente da tradurre: resta com'è, senza chiedere al modello.
  let unchanged = 0;
  for (const r of rows) {
    if (!translations[r.original] && !hasWordsToTranslate(r.original)) { translations[r.original] = r.original; unchanged++; }
  }

  let done = Object.keys(translations).length;
  report({ phase: 'translate', done, total });
  const todo = rows.filter(r => !translations[r.original]);

  const CONTEXT = [
    'Godot game text (*.translation): dialogue and UI strings of an adventure game.',
    'Preserve EXACTLY, in the same position: BBCode tags like [b] [/b] [color=red],',
    'printf placeholders like %s %d, and {variables}. Do not translate or alter them.',
  ].join('\n');
  const translateTexts = async (texts: string[], context: string): Promise<string[]> => {
    if (backend === 'cloud') {
      const res = await translateWithFallbackBatched({
        texts, targetLanguage: tgt, sourceLanguage: 'en', gameId: opts.gameId, context,
      }, CHUNK);
      if (res.provider) cloudProvider = res.provider;
      return chainAnswers(res);
    }
    const res = await invoke<{ translated: string }[]>('offline_translate_batch', {
      texts, sourceLang: 'en', targetLang: tgt, model, ...ollamaArgs(),
    });
    return res.map(r => r.translated);
  };
  const rejected: string[] = [];
  // Perché una riga è rimasta fuori, per la barra della corsa (UI-01).
  const lastMiss: Record<string, MissCause> = {};
  const missOf = (raw: string, accepted: string | null): MissCause =>
    !raw.trim() ? 'incomplete' : accepted === null ? 'tags' : 'untranslated';

  const saveCheckpoint = async () => {
    for (const r of rows) if (translations[r.original]) r.translated = translations[r.original];
    await invoke('save_hendrix_translations', { outputPath: progressPath, strings: rows }).catch(() => {});
  };

  const MAX_VUOTI = 3;
  let batchVuoti = 0;
  let sinceSave = 0;
  for (let i = 0; i < todo.length; i += CHUNK) {
    if (isStopRequested(opts.gamePath)) break;
    const slice = todo.slice(i, i + CHUNK);
    const outs = await translateTexts(slice.map(r => r.original), CONTEXT);
    let accettate = 0;
    outs.forEach((raw, k) => {
      const orig = slice[k].original;
      const accepted = acceptGodotTranslation(orig, (raw || '').trim());
      // Uguale all'originale non è una traduzione (cloud che ricade sull'inglese).
      if (accepted !== null && accepted.trim() !== orig.trim()) { translations[orig] = withOriginalEdges(orig, accepted); accettate++; }
      else if (accepted !== null && isLikelyName(orig)) { translations[orig] = orig; unchanged++; accettate++; }
      else { rejected.push(orig); lastMiss[orig] = missOf(raw || '', accepted); }
    });
    if (accettate === 0) {
      batchVuoti++;
      clientLogger.warn(`[Godot] batch senza traduzioni accettate (${batchVuoti}/${MAX_VUOTI}) — backend: ${backend}`);
      if (batchVuoti >= MAX_VUOTI) {
        clientLogger.error(`[Godot] FERMO: ${MAX_VUOTI} batch di fila a vuoto — backend: ${backend}. Salvo il checkpoint e applico quanto c'è.`);
        break;
      }
    } else {
      batchVuoti = 0;
    }
    done += slice.length;
    sinceSave += slice.length;
    report({ phase: 'translate', done, total });
    if (sinceSave >= SAVE_EVERY) { await saveCheckpoint(); sinceSave = 0; }
  }

  // Secondo giro, una riga alla volta: nei lotti da 40 le righe con tag si
  // perdono (Galley House: 48 righe). Prima coi tag mascherati, poi così com'è.
  if (batchVuoti < MAX_VUOTI) {
    for (const orig of rejected) {
      if (isStopRequested(opts.gamePath)) break;
      if (translations[orig]) continue;
      const { masked, tags } = maskTags(orig);
      const tries: Array<() => Promise<string | null>> = [];
      if (tags.length > 0) {
        tries.push(async () => {
          const [raw] = await translateTexts([masked], `${CONTEXT}\nKeep every <N> marker exactly once, unchanged.`);
          const back = unmaskTags((raw || '').trim(), tags);
          const got = back === null ? null : acceptGodotTranslation(orig, back);
          lastMiss[orig] = missOf(raw || '', got);
          return got;
        });
      }
      tries.push(async () => {
        const [raw] = await translateTexts([orig], CONTEXT);
        const got = acceptGodotTranslation(orig, (raw || '').trim());
        lastMiss[orig] = missOf(raw || '', got);
        return got;
      });
      for (const attempt of tries) {
        const got = await attempt().catch(() => null);
        if (got !== null && got.trim() !== orig.trim()) { translations[orig] = withOriginalEdges(orig, got); break; }
      }
    }
    clientLogger.info(`[Godot] secondo giro: ${rejected.filter(o => translations[o]).length}/${rejected.length} righe recuperate`);
  }

  // Solo righe lasciate com'erano = il modello non ha dato nulla.
  if (!Object.entries(translations).some(([o, t]) => o !== t)) {
    throw new Error(`nessuna traduzione ottenuta dal motore AI (${backend})`);
  }
  await saveCheckpoint();
  const byCause: Partial<Record<MissCause, number>> = {};
  for (const row of rows) {
    if (translations[row.original]) continue;
    const c = lastMiss[row.original] ?? 'incomplete';
    byCause[c] = (byCause[c] ?? 0) + 1;
  }
  const modelLabel = backend === 'cloud' ? `cloud:${cloudProvider || 'sconosciuto'}` : `ollama:${model}`;
  // Annullata su un gioco ancora in inglese: si tiene il checkpoint e il gioco
  // non si tocca, invece di lasciarlo tradotto a pezzi (Galley House, 30/12/2026).
  if (isStopRequested(opts.gamePath) && !wasTranslated) {
    return { applied: 0, total, unchanged, byCause, sample: buildSample(pairsFromMap(translations)), model: modelLabel };
  }
  report({ phase: 'apply', done, total });
  const r = await invoke<{ translated: number; total: number }>('apply_godot_translation', {
    gamePath: opts.gamePath, translations,
  });
  report({ phase: 'done', done, total });
  return {
    applied: r.translated, total: r.total, unchanged, byCause,
    sample: buildSample(pairsFromMap(translations)),
    model: modelLabel,
  };
}
