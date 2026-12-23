// Visionaire Studio (`visionaire-vis`): estrae le stringhe dal game.veb, traduce
// e le riscrive con patch_vis_strings (backup automatico).

import { runVisionaireTranslation } from '@/lib/visionaire-translate';
import type { MethodExecutor } from './types';

export type VisionaireReport = Awaited<ReturnType<typeof runVisionaireTranslation>>;

export interface VisionaireExtras {
  gameName?: string;
  gameImage?: string;
}

/** Ctx più i meta gioco che il runner usa per la voce in «Progetti». */
export function visionaireExecutor(extras: VisionaireExtras = {}): MethodExecutor<VisionaireReport> {
  return {
    id: 'visionaire-vis',
    async run(ctx) {
      try {
        const r = await runVisionaireTranslation({
          gamePath: ctx.gamePath,
          targetLang: ctx.targetLang,
          backend: ctx.backend,
          gameId: ctx.gameId,
          gameName: extras.gameName,
          gameImage: extras.gameImage,
          onProgress: ctx.onProgress,
        });
        // Un Annulla dell'utente non è un errore: il report porta `stopped`
        // e la pagina lo chiude a parte.
        return { kind: 'written', extracted: r.total, written: r.translated, unchanged: r.unchanged, model: r.model, report: r, sample: r.sample, ...(r.byCause ? { byCause: r.byCause } : {}) };
      } catch (error) {
        return { kind: 'error', error };
      }
    },
  };
}
