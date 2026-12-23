import { useMemo, useReducer } from 'react';
import { IDLE_RUN, runReducer, type RunOutcome, type RunStep } from '@/lib/string-it/run-state';

/** Stato della corsa di String it e i soli modi per cambiarlo (le azioni sono stabili). */
export function useStringItRun() {
  const [run, dispatch] = useReducer(runReducer, IDLE_RUN);
  const actions = useMemo(() => ({
    start: () => dispatch({ type: 'start' }),
    end: () => dispatch({ type: 'end' }),
    open: (steps?: RunStep[]) => dispatch({ type: 'open', steps }),
    close: () => dispatch({ type: 'close' }),
    steps: (steps: RunStep[]) => dispatch({ type: 'steps', steps }),
    step: (index: number, status: RunStep['status'], detail?: string) => dispatch({ type: 'step', index, status, detail }),
    appendStep: (step: RunStep) => dispatch({ type: 'appendStep', step }),
    progress: (progress: string) => dispatch({ type: 'progress', progress }),
    error: (error: string) => dispatch({ type: 'error', error }),
    result: (result: RunOutcome | null) => dispatch({ type: 'result', result }),
  }), []);
  return [run, actions] as const;
}
