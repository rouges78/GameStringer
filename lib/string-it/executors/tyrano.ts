// TyranoScript (`tyrano-asar`): estrae i .ks dentro app.asar, traduce e riapplica
// con backup (apply_tyrano_patch).

import { runTyranoTranslation, TYRANO_ERR_NO_ASAR, TYRANO_ERR_NO_STRINGS } from '@/lib/tyrano-translate';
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
      return { kind: 'written', extracted: r.total, written: r.applied, model: r.model, report: r, sample: r.sample, ...(r.byCause ? { byCause: r.byCause } : {}) };
    } catch (error) {
      // Niente app.asar o nessun copione .ks: il metodo non ha di che
      // scrivere, e la corsa passa al metodo successivo del piano. Le
      // costanti restano nel motivo: la pagina le mappa su testi specifici.
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes(TYRANO_ERR_NO_ASAR) || msg.includes(TYRANO_ERR_NO_STRINGS)) return { kind: 'nothing', reason: msg };
      return { kind: 'error', error };
    }
  },
};
