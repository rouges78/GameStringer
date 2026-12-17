// String it per i giochi Godot con un `*.en.translation` dentro il .pck
// (The Incident at Galley House, 13/12/2026).
//
// Rust (godot_patcher.rs) legge i testi inglesi e, a traduzione finita, aggiunge
// in coda al .pck il .translation italiano al posto dell'inglese: niente menu
// lingue da toccare, niente override accanto all'exe (che questi Godot, compilati
// senza path override, non caricano). Checkpoint/resume come Hendrix.

import { invoke } from '@/lib/tauri-api';
import { ollamaArgs } from '@/lib/ai/ollama-endpoint';
import { translateWithFallbackBatched } from '@/lib/ai/ai-translate-direct';
import { getGlobalTranslationBackend, type TranslationBackend } from '@/lib/translation-backend';
import { acceptOfflineTranslation, withOriginalEdges } from '@/lib/hendrix-translate';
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

export async function runGodotTranslation(opts: {
  gamePath: string;
  targetLang?: string;
  gameId?: string;
  model?: string;
  chunkSize?: number;
  backend?: TranslationBackend;
  onProgress?: (p: GodotProgress) => void;
}): Promise<{ applied: number; total: number; model: string }> {
  const tgt = (opts.targetLang || 'it').toLowerCase();
  const model = opts.model || 'gemma4:e4b';
  const backend = opts.backend || getGlobalTranslationBackend() || 'ollama';
  const CHUNK = opts.chunkSize || 40;
  // Chi ha tradotto davvero, per il referto della corsa (AR-04).
  let cloudProvider = '';
  const SAVE_EVERY = 400;
  const report = opts.onProgress || (() => {});
  const progressPath = `${opts.gamePath.replace(/[\\/]+$/, '')}/gamestringer_godot_${tgt}.json`;

  report({ phase: 'extract', done: 0, total: 0 });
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

  let done = Object.keys(translations).length;
  report({ phase: 'translate', done, total });
  const todo = rows.filter(r => !translations[r.original]);

  const saveCheckpoint = async () => {
    for (const r of rows) if (translations[r.original]) r.translated = translations[r.original];
    await invoke('save_hendrix_translations', { outputPath: progressPath, strings: rows }).catch(() => {});
  };

  const MAX_VUOTI = 3;
  let batchVuoti = 0;
  let sinceSave = 0;
  for (let i = 0; i < todo.length; i += CHUNK) {
    const slice = todo.slice(i, i + CHUNK);
    let outs: string[];
    if (backend === 'cloud') {
      const res = await translateWithFallbackBatched({
        texts: slice.map(r => r.original),
        targetLanguage: tgt,
        sourceLanguage: 'en',
        gameId: opts.gameId,
        context: [
          'Godot game text (*.translation): dialogue and UI strings of an adventure game.',
          'Preserve EXACTLY, in the same position: BBCode tags like [b] [/b] [color=red],',
          'printf placeholders like %s %d, and {variables}. Do not translate or alter them.',
        ].join('\n'),
      }, CHUNK);
      if (res.provider) cloudProvider = res.provider;
      outs = res.translations;
    } else {
      const res = await invoke<{ translated: string }[]>('offline_translate_batch', {
        texts: slice.map(r => r.original), sourceLang: 'en', targetLang: tgt, model, ...ollamaArgs(),
      });
      outs = res.map(r => r.translated);
    }
    let accettate = 0;
    outs.forEach((raw, k) => {
      const orig = slice[k].original;
      const accepted = acceptGodotTranslation(orig, (raw || '').trim());
      // Uguale all'originale non è una traduzione (cloud che ricade sull'inglese).
      if (accepted !== null && accepted.trim() !== orig.trim()) { translations[orig] = withOriginalEdges(orig, accepted); accettate++; }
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

  if (Object.keys(translations).length === 0) {
    throw new Error(`nessuna traduzione ottenuta dal motore AI (${backend})`);
  }
  await saveCheckpoint();
  report({ phase: 'apply', done, total });
  const r = await invoke<{ translated: number; total: number }>('apply_godot_translation', {
    gamePath: opts.gamePath, translations,
  });
  report({ phase: 'done', done, total });
  return {
    applied: r.translated, total: r.total,
    model: backend === 'cloud' ? `cloud:${cloudProvider || 'sconosciuto'}` : `ollama:${model}`,
  };
}
