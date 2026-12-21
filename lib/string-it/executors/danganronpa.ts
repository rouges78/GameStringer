// Danganronpa (`danganronpa-wad`): estrae i testi dal WAD, traduce con
// checkpoint e ricostruisce il WAD in Rust con verifica interna.

import { runDanganronpaTranslation } from '@/lib/danganronpa-translate';
import type { MethodExecutor } from './types';

export type DanganronpaReport = Awaited<ReturnType<typeof runDanganronpaTranslation>>;

export const danganronpaExecutor: MethodExecutor<DanganronpaReport> = {
  id: 'danganronpa-wad',
  async run(ctx) {
    try {
      const r = await runDanganronpaTranslation({
        gamePath: ctx.gamePath,
        targetLang: ctx.targetLang,
        backend: ctx.backend,
        gameId: ctx.gameId,
        onProgress: ctx.onProgress,
      });
      // `totalTranslated` conta anche il checkpoint di corse precedenti; `stopped`
      // e `rebuild` restano nel report per i messaggi della pagina.
      return { kind: 'written', extracted: r.total, written: r.totalTranslated, model: r.model, report: r, sample: r.sample, ...(r.byCause ? { byCause: r.byCause } : {}) };
    } catch (error) {
      return { kind: 'error', error };
    }
  },
};
