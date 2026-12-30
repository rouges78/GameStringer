// Il ciclo di String it (AR-01): quali metodi provare, in che ordine, e quando
// passare al successivo. I metodi veri li porta la pagina del gioco, uno per
// MethodId; qui c'è solo la regola, così si prova con Vitest senza React.

import type { MethodId, TranslationPlan } from '@/lib/string-it/plan';
import { engineMatches, pageRouteFor, type EngineRoute } from '@/lib/string-it/route';

/**
 * `finished`: la corsa si chiude qui (scritto, errore vero, già in corso).
 * `next`: il metodo non aveva niente da scrivere, tocca al successivo.
 */
export type StepResult = 'finished' | 'next';
export type MethodRunners = Partial<Record<MethodId, () => Promise<StepResult>>>;

/** Nell'ordine in cui si riconoscono: il primo che combacia vince. */
const BY_ROUTE: [EngineRoute, MethodId[]][] = [
  ['danganronpa', ['danganronpa-wad']],
  ['hendrix', ['hendrix-csv']],
  ['renpy', ['renpy-tl']],
  ['visionaire', ['visionaire-vis']],
  ['tyrano', ['tyrano-asar']],
  // Le tabelle si leggono solo se il piano le ha trovate: vedi FROM_PLAN.
  ['unity', ['unity-xunity']],
  ['unreal', ['unreal-locres']],
  ['godot', ['godot-pck']],
];

/** Motori con più metodi: l'ordine (e quali) lo dice il piano. */
const FROM_PLAN: Partial<Record<EngineRoute, MethodId[]>> = {
  unity: ['unity-loc-tables', 'unity-xunity'],
  unreal: ['unreal-locres', 'unreal-language-table'],
};

const PAGE_METHOD: Record<string, MethodId> = {
  '/wolfrpg-patcher': 'wolfrpg',
  '/bethesda-patcher': 'bethesda',
  '/cri-patcher': 'cri',
  '/telltale-patcher': 'telltale',
};

/** I metodi propri del motore, nell'ordine in cui provarli (runtime e OCR vengono dopo). */
export function methodsToTry(plan: TranslationPlan | null | undefined, engine: string): MethodId[] {
  const found = BY_ROUTE.find(([route]) => engineMatches(engine, route));
  if (found) {
    const [route, fallback] = found;
    const planned = plan?.methods.map(m => m.id).filter(id => FROM_PLAN[route]?.includes(id)) ?? [];
    return planned.length > 0 ? planned : fallback;
  }
  const page = pageRouteFor(engine);
  if (page) return [PAGE_METHOD[page.href]];
  // Un RPG Maker non MV/MZ con stringhe estraibili prosegue col percorso generico.
  if (engineMatches(engine, 'rpgmaker')) return ['rpgmaker-json', 'generic-workflow'];
  return ['generic-workflow'];
}

/**
 * Prova i metodi in ordine. `exhausted` = nessuno aveva niente da scrivere.
 * L'anti-cheat (`blocked_by`) lo guarda il metodo: XUnity già installato può
 * ancora migliorare i suoi testi senza iniettare niente.
 */
export async function runMethodLoop(
  plan: TranslationPlan | null | undefined,
  ids: MethodId[],
  runners: MethodRunners,
  onSkipped: (id: MethodId, reason: string) => void,
  onRun?: (id: MethodId) => void,
): Promise<'finished' | 'exhausted'> {
  for (const id of ids) {
    const reason = plan?.methods.find(m => m.id === id)?.skip_reason;
    if (reason) {
      onSkipped(id, reason);
      continue;
    }
    const run = runners[id];
    if (!run) throw new Error(`String it: nessun esecutore per ${id}`);
    onRun?.(id);
    if (await run() === 'finished') return 'finished';
  }
  return 'exhausted';
}
