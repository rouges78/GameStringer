// Unreal (`unreal-locres`): estrae i .locres, traduce con la catena della pagina
// e scrive la patch _P.pak.

import { isStopRequested } from '@/lib/string-it/stop';
import { invoke } from '@/lib/tauri-api';
import { clientLogger } from '@/lib/client-logger';
import { countMisses, type MissCause } from '@/lib/string-it/run-log';
import { rewrap } from '@/lib/string-it/rewrap';
import { buildSample } from '@/lib/string-it/sample';
import { isSameInTarget } from '@/lib/translation/menu-terms';
import type { MethodExecutor } from './types';

export const UE_ERR_NO_STRINGS = 'UE_NO_STRINGS';
/** Nessuna riga è cambiata: la patch sarebbe identica all'originale. */
export const UE_ERR_NO_EFFECT = 'UE_NO_EFFECT';

const BATCH = 15;

interface UeEntry { namespace: string; key: string; source_hash: string; value: string }
export interface UeTranslatedEntry { namespace: string; key: string; source_hash: string; original: string; translated: string }
export interface UnrealLocresReport { entries: UeTranslatedEntry[]; pakPath?: string; message?: string }

const extract = (cmd: string, gamePath: string) =>
  invoke<{ entries?: UeEntry[] }>(cmd, { gamePath }).catch((e: unknown) => {
    clientLogger.warn(`[UE AI] ${cmd}:`, String(e));
    return null;
  });

/**
 * Simboli, numeri e lettere latine sole (`/`, `100+`, `W`) non hanno niente da
 * tradurre: al modello si prestano a risposte inventate, che finiscono nel gioco.
 */
function hasText(value: string): boolean {
  const letters = value.match(/\p{L}/gu);
  return !!letters && !(letters.length === 1 && /\p{Script=Latin}/u.test(letters[0]));
}

export const unrealLocresExecutor: MethodExecutor<UnrealLocresReport> = {
  id: 'unreal-locres',
  async run(ctx) {
    const translate = ctx.translate;
    if (!translate) return { kind: 'error', error: new Error('unreal-locres: manca la funzione di traduzione') };
    try {
      // PRIMA il container IoStore (.utoc/.ucas): è lì che i giochi UE5 moderni
      // tengono il Game.locres. I .locres sciolti solo se è vuoto: in un gioco
      // IoStore sono al più file di sistema.
      ctx.onProgress({ phase: 'extract', done: 0, total: 0 });
      let found = await extract('extract_iostore_localization', ctx.gamePath);
      if (!found?.entries?.length) found = await extract('extract_unreal_localization', ctx.gamePath);
      const source = (found?.entries ?? []).filter(e => e.value?.trim());
      const total = source.length;
      if (total === 0) return { kind: 'nothing', reason: UE_ERR_NO_STRINGS };

      ctx.onProgress({ phase: 'translate', done: 0, total });
      const entries: UeTranslatedEntry[] = source.map(e => ({ namespace: e.namespace, key: e.key, source_hash: e.source_hash, original: e.value, translated: e.value }));
      const todo = source.map((_, i) => i).filter(i => hasText(source[i].value));
      const misses = new Map<number, MissCause>();
      // Uguali di proposito (FPS, Volume, simboli): valgono come scritte.
      let unchanged = total - todo.length;
      let provider = '';
      for (let i = 0; i < todo.length; i += BATCH) {
        if (isStopRequested(ctx.gamePath)) break;
        const indexes = todo.slice(i, i + BATCH);
        const batch = indexes.map(n => source[n]);
        const res = await translate(batch.map(e => e.value), 'en').catch((e: unknown) => {
          clientLogger.error(`[UE AI] batch ${i}: ${String(e)}`);
          return null;
        });
        if (res?.provider) provider = res.provider;
        const rejected = new Set(res?.rejectedIndexes ?? []);
        batch.forEach((e, k) => {
          const got = res?.translations[k];
          // Una traduzione identica all'originale NON è una traduzione.
          if (got === e.value && !rejected.has(k) && isSameInTarget(e.value, ctx.targetLang)) unchanged++;
          else if (!got || got === e.value) misses.set(indexes[k], !got ? 'incomplete' : rejected.has(k) ? 'tags' : 'untranslated');
          entries[indexes[k]].translated = got && got !== e.value ? rewrap(e.value, got) : e.value;
        });
        ctx.onProgress({ phase: 'translate', done: total - todo.length + Math.min(i + BATCH, todo.length), total });
      }

      // Una patch identica all'originale si installa benissimo e lascia il gioco
      // com'era, senza un errore: non si crea.
      // Fermata: niente patch a metà.
      if (isStopRequested(ctx.gamePath)) return { kind: 'nothing', reason: 'fermata dall\'utente' };
      const written = total - misses.size;
      if (written === unchanged) return { kind: 'error', error: new Error(UE_ERR_NO_EFFECT) };

      ctx.onProgress({ phase: 'writing', done: 0, total });
      const pak = await invoke<{ message?: string; pak_path?: string }>('auto_translate_unreal', {
        gamePath: ctx.gamePath, translations: entries, targetLanguage: ctx.targetLang,
      });
      const byCause = countMisses(misses.keys(), misses);
      return {
        kind: 'written', extracted: total, written,
        model: `cloud:${provider || 'sconosciuto'}`,
        report: { entries, pakPath: pak?.pak_path, message: pak?.message },
        sample: buildSample(entries.filter(e => e.translated !== e.original).map(e => ({ source: e.original, target: e.translated }))),
        ...(unchanged ? { unchanged } : {}),
        ...(byCause ? { byCause } : {}),
      };
    } catch (error) {
      return { kind: 'error', error };
    }
  },
};
