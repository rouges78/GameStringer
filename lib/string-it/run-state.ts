// Stato a schermo di una corsa di String it (AR-01): passi, avanzamento, errore
// e risultato cambiano insieme, con una sola funzione.

import type { EffectVerification } from '@/lib/translation/effect-verdict';
import type { RunCounts } from '@/lib/string-it/run-log';

export interface RunStep {
  label: string;
  status: 'pending' | 'running' | 'done' | 'error' | 'skipped';
  detail?: string;
}

export interface RunOutcome {
  /** In PERCENTO (0-100). */
  successRate: number;
  /** In minuti. */
  duration: number;
  deliverables: number;
  errors: number;
  engine: string;
  targetLang: string;
  stringsTranslated: number;
  stringsTotal: number;
  /** Il gioco è cambiato davvero? La prova è `stringsWritten`, non i file. */
  verification?: EffectVerification;
  /** Stringhe non scritte, per causa, quando il percorso le conta (UI-01). */
  byCause?: RunCounts['byCause'];
}

export interface RunState {
  /** Il pannello dei passi è aperto. */
  active: boolean;
  /** Una traduzione è in corso. Distinto da `active`: non tutti i metodi hanno passi. */
  busy: boolean;
  /** «fatte/totale», vuoto quando il metodo non conta. */
  progress: string;
  steps: RunStep[];
  error: string | null;
  result: RunOutcome | null;
}

export type RunAction =
  | { type: 'start' }
  | { type: 'end' }
  | { type: 'open'; steps?: RunStep[] }
  | { type: 'close' }
  | { type: 'steps'; steps: RunStep[] }
  | { type: 'step'; index: number; status: RunStep['status']; detail?: string }
  | { type: 'appendStep'; step: RunStep }
  | { type: 'progress'; progress: string }
  | { type: 'error'; error: string }
  | { type: 'result'; result: RunOutcome | null };

/**
 * Percentuale del titolo a fine corsa. Una corsa completa (anche ripresa da un
 * checkpoint) si misura sul copione intero, come il referto: il titolo le
 * affianca il totale scritto. Lotto di prova o corsa fermata: solo su ciò che è
 * stato tentato, altrimenti 149 righe buone su 83.000 darebbero «0%».
 */
export function titleSuccessRate(
  run: { translated: number; total: number; attempted: number; accepted: number },
  partialRun: boolean,
): number {
  const [ok, of] = partialRun ? [run.accepted, run.attempted] : [run.translated, run.total];
  return of ? Math.round((100 * ok) / of) : 0;
}

export const IDLE_RUN: RunState = { active: false, busy: false, progress: '', steps: [], error: null, result: null };

export function runReducer(state: RunState, action: RunAction): RunState {
  switch (action.type) {
    case 'start': return { ...state, busy: true, progress: '' };
    case 'end': return { ...state, busy: false, progress: '' };
    // Un metodo apre il pannello: errore e risultato di prima non sono i suoi.
    case 'open': return { ...state, active: true, error: null, result: null, steps: action.steps ?? state.steps };
    case 'close': return { ...state, active: false };
    case 'steps': return { ...state, steps: action.steps };
    // I passi prima di quello indicato sono fatti, ma uno fallito resta rosso.
    case 'step': return {
      ...state,
      steps: state.steps.map((s, i) => {
        if (i === action.index) return { ...s, status: action.status, detail: action.detail };
        return i < action.index && s.status !== 'error' ? { ...s, status: 'done' } : s;
      }),
    };
    case 'appendStep': return { ...state, steps: [...state.steps.filter(s => s.label !== action.step.label), action.step] };
    case 'progress': return { ...state, progress: action.progress };
    case 'error': return { ...state, error: action.error };
    case 'result': return { ...state, result: action.result };
  }
}
