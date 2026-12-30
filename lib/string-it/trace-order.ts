// L'esito del Tracciante (SG-01) riordina il piano: il metodo i cui codici si
// sono visti nel gioco passa in testa, quello non visto va in fondo e non si
// prova. L'esito resta salvato per gioco; si può rifare la prova o azzerarlo.
// Sta in localStorage e su disco: la copia del browser si perde se l'app viene
// chiusa subito (Heritage, 25/12/2026).

import { invoke } from '@/lib/tauri-api';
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

function writeDisk(gameKey: string, verdicts: TraceVerdicts): void {
  // Fuori da Tauri o disco non scrivibile: resta la copia in localStorage.
  void (async () => invoke('save_trace_verdicts', { gameKey, verdicts }))().catch(() => {});
}

export function saveTrace(gameKey: string, method: MethodId, verdict: TraceVerdict): void {
  const verdicts = { ...loadTrace(gameKey), [method]: verdict };
  localStorage.setItem(keyOf(gameKey), JSON.stringify(verdicts));
  writeDisk(gameKey, verdicts);
}

export function clearTrace(gameKey: string): void {
  localStorage.removeItem(keyOf(gameKey));
  // Un oggetto vuoto, non la cancellazione: così il disco dice «azzerato».
  writeDisk(gameKey, {});
}

/** Riporta in localStorage l'esito salvato su disco. `true` se è cambiato qualcosa. */
export async function syncTrace(gameKey: string): Promise<boolean> {
  try {
    const disk = await invoke<TraceVerdicts | null>('load_trace_verdicts', { gameKey });
    if (!disk || JSON.stringify(disk) === JSON.stringify(loadTrace(gameKey))) return false;
    localStorage.setItem(keyOf(gameKey), JSON.stringify(disk));
    return true;
  } catch {
    return false;
  }
}
