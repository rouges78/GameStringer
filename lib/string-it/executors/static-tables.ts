// Metodi statici: tabelle di localizzazione Unity (`unity-loc-tables`) e
// tabella delle lingue di Unreal (`unreal-language-table`). Stessi passi:
// sonda, traduce con la catena della pagina, scrive.

import { isStopRequested } from '@/lib/string-it/stop';
import { runUnityStaticTranslation, type UnityStaticOutcome, type UnityStaticReport } from '@/lib/string-it/unity-static';
import { runUnrealLanguageTable, type UeLangTableReport } from '@/lib/string-it/unreal-language-table';
import { countMisses, type MissCause } from '@/lib/string-it/run-log';
import { isSameInTarget } from '@/lib/translation/menu-terms';
import type { MethodId } from '@/lib/string-it/plan';
import { buildSample, type SamplePair } from '@/lib/string-it/sample';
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
      // Per ogni testo, perché non è tornato tradotto: il numero va al referto.
      const misses = new Map<number, MissCause>();
      let seen = 0;
      // Uguali di proposito (FPS, Volume): valgono come scritte.
      let unchanged = 0;
      // Le coppie tradotte, per il campione del referto (UI-05).
      const pairs: SamplePair[] = [];
      try {
        const outcome = await runner({
          gamePath: ctx.gamePath,
          targetLang: ctx.targetLang,
          translate: async (texts, source) => {
            const res = await translate(texts, source);
            // Fermata: si esce prima che le tabelle vengano scritte.
            if (isStopRequested(ctx.gamePath)) throw new Error('fermata dall\'utente');
            if (res.provider) provider = res.provider;
            const rejected = new Set(res.rejectedIndexes ?? []);
            texts.forEach((text, i) => {
              const got = res.translations[i]?.trim();
              if (got && got !== text.trim()) { pairs.push({ source: text, target: got }); return; }
              if (got && !rejected.has(i) && isSameInTarget(text, ctx.targetLang)) { unchanged++; return; }
              misses.set(seen + i, !got ? 'incomplete' : rejected.has(i) ? 'tags' : 'untranslated');
            });
            seen += texts.length;
            return res.translations;
          },
          onPhase: phase => ctx.onProgress({ phase, done: 0, total: 0 }),
        });
        if (outcome.status === 'not-applicable') return { kind: 'nothing', reason: outcome.reason };
        if (outcome.status === 'failed') return { kind: 'error', error: new Error(outcome.reason) };
        const byCause = countMisses(misses.keys(), misses);
        return {
          kind: 'written', extracted: outcome.total, written: outcome.translated + unchanged,
          model: `cloud:${provider || 'sconosciuto'}`, report: outcome.report,
          sample: buildSample(pairs),
          ...(unchanged ? { unchanged } : {}),
          ...(byCause ? { byCause } : {}),
        };
      } catch (error) {
        return { kind: 'error', error };
      }
    },
  };
}

export const unityStaticExecutor = staticExecutor<UnityStaticReport>('unity-loc-tables', runUnityStaticTranslation);
export const unrealLanguageTableExecutor = staticExecutor<UeLangTableReport>('unreal-language-table', runUnrealLanguageTable);
