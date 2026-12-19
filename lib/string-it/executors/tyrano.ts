// TyranoScript (`tyrano-asar`): estrae i .ks dentro app.asar, traduce e riapplica
// con backup (apply_tyrano_patch).

import { runTyranoTranslation } from '@/lib/tyrano-translate';
import type { MethodExecutor } from './types';

export type TyranoReport = Awaited<ReturnType<typeof runTyranoTranslation>>;

export const tyranoExecutor: MethodExecutor<TyranoReport> = {
  id: 'tyrano-asar',
  async run(ctx) {
    try {
      const r = await runTyranoTranslation({
        gamePath: ctx.gamePath,
        targetLang: ctx.targetLang,
        backend: ctx.backend,
        onProgress: ctx.onProgress,
      });
      // `written` = stringhe realmente scritte nei file (`applied`), non quelle tradotte.
      return { kind: 'written', extracted: r.total, written: r.applied, model: r.model, report: r, ...(r.byCause ? { byCause: r.byCause } : {}) };
    } catch (error) {
      // Le costanti TYRANO_ERR_* restano nel messaggio: la pagina le mappa su testi specifici.
      return { kind: 'error', error };
    }
  },
};
