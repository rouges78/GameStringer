// Ren'Py (`renpy-tl`): estrae le .rpy, traduce e genera game/tl/<lingua>/.

import { runRenpyTranslation, RENPY_ERR_NO_STRINGS } from '@/lib/renpy-translate';
import type { MethodExecutor } from './types';

export type RenpyReport = Awaited<ReturnType<typeof runRenpyTranslation>>;

export const renpyExecutor: MethodExecutor<RenpyReport> = {
  id: 'renpy-tl',
  async run(ctx) {
    try {
      const r = await runRenpyTranslation({
        gamePath: ctx.gamePath,
        targetLang: ctx.targetLang,
        sourceLang: 'en',
        gameId: ctx.gameId,
        backend: ctx.backend,
        limit: ctx.limit,
        onProgress: ctx.onProgress,
      });
      return { kind: 'written', extracted: r.total, written: r.translated, unchanged: r.identical, byCause: r.byCause, model: r.model, report: r, sample: r.sample };
    } catch (error) {
      // Nessuna stringa nelle .rpy: si passa al metodo successivo del piano.
      if (error instanceof Error && error.message === RENPY_ERR_NO_STRINGS) return { kind: 'nothing', reason: error.message };
      return { kind: 'error', error };
    }
  },
};
