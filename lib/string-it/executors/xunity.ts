// Unity con XUnity (`unity-xunity`), passo AI: ritraduce i testi catturati e
// pre-traduce quelli dei file del gioco. L'installazione di BepInEx+XUnity
// resta alla pagina; questo esecutore parte a installazione fatta.

import { runXUnityAiTranslation, type XUnityAiOutcome } from '@/lib/string-it/xunity-ai';
import { buildSample, type SamplePair } from '@/lib/string-it/sample';
import type { MethodExecutor } from './types';

export type XUnityReport = Extract<XUnityAiOutcome, { status: 'done' }>;

export interface XUnityExtras {
  /** La lingua come la usa XUnity (`Translation/{lang}/Text`). */
  lang: string;
  gameName: string;
  /** Traduzione della pagina: `context` e `bulk` come in `XUnityAiOptions.translate`. */
  translate: (texts: string[], context?: string, bulk?: boolean) => Promise<{ translations: (string | null)[]; provider?: string }>;
}

export function xunityExecutor(extras: XUnityExtras): MethodExecutor<XUnityReport> {
  return {
    id: 'unity-xunity',
    async run(ctx) {
      let provider = '';
      // Le coppie tradotte, per il campione del referto (UI-05).
      const pairs: SamplePair[] = [];
      try {
        const outcome = await runXUnityAiTranslation({
          gamePath: ctx.gamePath,
          lang: extras.lang,
          gameName: extras.gameName,
          translate: async (texts, context, bulk) => {
            const res = await extras.translate(texts, context, bulk);
            if (res.provider) provider = res.provider;
            texts.forEach((text, i) => {
              const got = res.translations[i]?.trim();
              if (got && got !== text.trim()) pairs.push({ source: text, target: got });
            });
            return res.translations;
          },
          onProgress: (done, total) => ctx.onProgress({ phase: 'translate', done, total }),
        });
        if (outcome.status === 'no-captures') return { kind: 'nothing', reason: 'XUnity non ha ancora catturato testi: serve giocare prima' };
        if (outcome.status === 'failed') return { kind: 'error', error: new Error(outcome.reason) };
        return {
          kind: 'written', extracted: outcome.total, written: outcome.changed,
          model: `cloud:${provider || 'sconosciuto'}`, report: outcome,
          sample: buildSample(pairs),
          ...(outcome.byCause ? { byCause: outcome.byCause } : {}),
        };
      } catch (error) {
        return { kind: 'error', error };
      }
    },
  };
}
