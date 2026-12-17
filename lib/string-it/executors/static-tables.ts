// Metodi statici: tabelle di localizzazione Unity (`unity-loc-tables`) e
// tabella delle lingue di Unreal (`unreal-language-table`). Stessi passi:
// sonda, traduce con la catena della pagina, scrive.

import { runUnityStaticTranslation, type UnityStaticOutcome, type UnityStaticReport } from '@/lib/string-it/unity-static';
import { runUnrealLanguageTable, type UeLangTableReport } from '@/lib/string-it/unreal-language-table';
import type { MethodId } from '@/lib/string-it/plan';
import type { ExecutorContext, MethodExecutor, MethodOutcome } from './types';

type StaticRunner<R> = (opts: {
  gamePath: string;
  targetLang: string;
  translate: (texts: string[], source: string) => Promise<(string | null)[]>;
  onPhase?: (phase: 'probing' | 'translating' | 'writing') => void;
}) => Promise<UnityStaticOutcome<unknown, R>>;

function staticExecutor<R>(id: MethodId, runner: StaticRunner<R>): MethodExecutor<R> {
  return {
    id,
    async run(ctx: ExecutorContext): Promise<MethodOutcome<R>> {
      const translate = ctx.translate;
      if (!translate) return { kind: 'error', error: new Error(`${id}: manca la funzione di traduzione`) };
      let provider = '';
      try {
        const outcome = await runner({
          gamePath: ctx.gamePath,
          targetLang: ctx.targetLang,
          translate: async (texts, source) => {
            const res = await translate(texts, source);
            if (res.provider) provider = res.provider;
            return res.translations;
          },
          onPhase: phase => ctx.onProgress({ phase, done: 0, total: 0 }),
        });
        if (outcome.status === 'not-applicable') return { kind: 'nothing', reason: outcome.reason };
        if (outcome.status === 'failed') return { kind: 'error', error: new Error(outcome.reason) };
        return {
          kind: 'written', extracted: outcome.total, written: outcome.translated,
          model: `cloud:${provider || 'sconosciuto'}`, report: outcome.report,
        };
      } catch (error) {
        return { kind: 'error', error };
      }
    },
  };
}

export const unityStaticExecutor = staticExecutor<UnityStaticReport>('unity-loc-tables', runUnityStaticTranslation);
export const unrealLanguageTableExecutor = staticExecutor<UeLangTableReport>('unreal-language-table', runUnrealLanguageTable);
