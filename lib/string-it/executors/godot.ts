// Godot (`godot-pck`): traduce i .translation inglesi e aggiunge l'italiano
// in coda al .pck (godot_patcher.rs).

import { runGodotTranslation } from '@/lib/godot-translate';
import type { MethodExecutor } from './types';

export const godotExecutor: MethodExecutor = {
  id: 'godot-pck',
  async run(ctx) {
    try {
      const r = await runGodotTranslation({
        gamePath: ctx.gamePath,
        targetLang: ctx.targetLang,
        gameId: ctx.gameId,
        backend: ctx.backend,
        onProgress: ctx.onProgress,
      });
      return { kind: 'written', extracted: r.total, written: r.applied, unchanged: r.unchanged, byCause: r.byCause, model: r.model, sample: r.sample };
    } catch (error) {
      // Senza il .translation inglese il metodo non si applica: non è un errore
      // da mostrare, la pagina passa alla pagina dedicata e al runtime.
      if (String(error).includes('en.translation')) {
        return { kind: 'nothing', reason: 'nessun en.translation nel gioco' };
      }
      return { kind: 'error', error };
    }
  },
};
