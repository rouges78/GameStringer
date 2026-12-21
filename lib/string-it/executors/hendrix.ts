// Hendrix_Localization (RPG Maker MV/MZ con game_messages.csv): riempie la
// colonna della lingua, abilita il plugin e registra la lingua nel gioco.

import { runHendrixTranslation } from '@/lib/hendrix-translate';
import type { MethodExecutor } from './types';

/** Nome della lingua come lo mostra il menu del gioco. */
const LANGUAGE_NAMES: Record<string, string> = {
  it: 'Italiano', en: 'English', fr: 'Français', es: 'Español', sp: 'Español', de: 'Deutsch',
  pt: 'Português', ja: '日本語', cn: '中文', zh: '中文', ru: 'Русский',
};

export function hendrixLanguageName(lang: string): string {
  return LANGUAGE_NAMES[lang] || lang.toUpperCase();
}

export const hendrixExecutor: MethodExecutor = {
  id: 'hendrix-csv',
  async run(ctx) {
    try {
      const r = await runHendrixTranslation({
        gamePath: ctx.gamePath,
        targetLang: ctx.targetLang,
        targetName: hendrixLanguageName(ctx.targetLang),
        gameId: ctx.gameId,
        backend: ctx.backend,
        onProgress: ctx.onProgress,
      });
      if (!(r.total > 0)) return { kind: 'nothing', reason: 'nessuna stringa in game_messages.csv' };
      return { kind: 'written', extracted: r.total, written: r.translated, model: r.model, sample: r.sample, ...(r.byCause ? { byCause: r.byCause } : {}) };
    } catch (error) {
      return { kind: 'error', error };
    }
  },
};
