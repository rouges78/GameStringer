// RPG Maker MV/MZ (`rpgmaker-json`): traduce i JSON di data/ sul posto, con un
// backup ripristinabile per ogni file.

import { runRpgmakerTranslation, RPGMAKER_ERR_NO_STRINGS } from '@/lib/rpgmaker-translate';
import type { MethodExecutor } from './types';

export type RpgmakerReport = Awaited<ReturnType<typeof runRpgmakerTranslation>>;

export const rpgmakerExecutor: MethodExecutor<RpgmakerReport> = {
  id: 'rpgmaker-json',
  async run(ctx) {
    try {
      const r = await runRpgmakerTranslation({
        gamePath: ctx.gamePath,
        targetLang: ctx.targetLang,
        sourceLang: 'en',
        backend: ctx.backend,
        gameId: ctx.gameId,
        onProgress: ctx.onProgress,
      });
      return { kind: 'written', extracted: r.total, written: r.applied, model: r.model, report: r, sample: r.sample, ...(r.byCause ? { byCause: r.byCause } : {}) };
    } catch (error) {
      if (error instanceof Error && error.message === RPGMAKER_ERR_NO_STRINGS) return { kind: 'nothing', reason: error.message };
      return { kind: 'error', error };
    }
  },
};
