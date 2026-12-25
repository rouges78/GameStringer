// L'esito del Tracciante (SG-01) riordina il piano: il metodo i cui codici si
// sono visti nel gioco passa in testa, quello non visto va in fondo e non si
// prova. L'esito resta salvato per gioco; si può rifare la prova o azzerarlo.

import type { MethodId, TranslationPlan } from '@/lib/string-it/plan';
import type { TraceResult } from '@/lib/string-it/trace-run';

export type TraceVerdict = 'seen' | 'not-seen';
export type TraceVerdicts = Partial<Record<MethodId, TraceVerdict>>;

/** `skip_reason` di un metodo provato nel gioco e non visto. */
export const NOT_SEEN = 'trace-not-seen';

/** Sotto questo numero di schermate lette, «nessun codice» non prova niente. */
const MIN_SCREENS = 3;

export function traceVerdict(r: Pick<TraceResult, 'status' | 'hits' | 'screens'>): TraceVerdict | null {
  if (r.status !== 'read') return null;
  if (r.hits.length > 0) return 'seen';
  return (r.screens ?? 0) >= MIN_SCREENS ? 'not-seen' : null;
}

/** Il piano di Rust con gli esiti applicati. I metodi bloccati o esclusi dalla sonda non si toccano. */
export function applyTrace(plan: TranslationPlan, verdicts: TraceVerdicts): TranslationPlan {
  const verdictOf = (m: TranslationPlan['methods'][number]) => (m.blocked_by || m.skip_reason ? undefined : verdicts[m.id]);
  return {
    ...plan,
    methods: [
      ...plan.methods.filter(m => verdictOf(m) === 'seen'),
      ...plan.methods.filter(m => !verdictOf(m)),
      ...plan.methods.filter(m => verdictOf(m) === 'not-seen').map(m => ({ ...m, skip_reason: NOT_SEEN })),
    ],
  };
}

const keyOf = (gameKey: string) => `gs.stringit.trace.${gameKey}`;

export function loadTrace(gameKey: string): TraceVerdicts {
  try {
    return JSON.parse(localStorage.getItem(keyOf(gameKey)) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

export function saveTrace(gameKey: string, method: MethodId, verdict: TraceVerdict): void {
  localStorage.setItem(keyOf(gameKey), JSON.stringify({ ...loadTrace(gameKey), [method]: verdict }));
}

export function clearTrace(gameKey: string): void {
  localStorage.removeItem(keyOf(gameKey));
}
