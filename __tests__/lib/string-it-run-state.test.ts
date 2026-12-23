import { describe, expect, it } from 'vitest';
import { IDLE_RUN, runReducer, type RunAction, type RunOutcome, type RunStep } from '@/lib/string-it/run-state';

const play = (...actions: RunAction[]) => actions.reduce(runReducer, IDLE_RUN);
const steps: RunStep[] = ['a', 'b', 'c'].map(label => ({ label, status: 'pending' }));
const result: RunOutcome = { successRate: 100, duration: 1, deliverables: 1, errors: 0, engine: 'X', targetLang: 'it', stringsTranslated: 1, stringsTotal: 1 };

describe('runReducer', () => {
  it('aprire il pannello toglie errore e risultato di prima', () => {
    const s = play({ type: 'error', error: 'vecchio' }, { type: 'result', result }, { type: 'open', steps });
    expect(s).toMatchObject({ active: true, error: null, result: null, steps });
  });

  it('un passo avanti segna fatti i precedenti, ma quello fallito resta rosso', () => {
    const s = play({ type: 'open', steps }, { type: 'step', index: 0, status: 'error', detail: 'no' }, { type: 'step', index: 2, status: 'running' });
    expect(s.steps.map(x => x.status)).toEqual(['error', 'done', 'running']);
    expect(s.steps[0].detail).toBe('no');
  });

  it('la fine della corsa libera il pulsante e lascia aperto il pannello con il suo esito', () => {
    const s = play({ type: 'start' }, { type: 'open', steps }, { type: 'progress', progress: '1/2' }, { type: 'error', error: 'rotto' }, { type: 'end' });
    expect(s).toMatchObject({ busy: false, progress: '', active: true, error: 'rotto' });
  });

  it('un passo aggiunto due volte resta uno solo, in fondo', () => {
    const s = play({ type: 'open', steps }, { type: 'appendStep', step: { label: 'a', status: 'running' } });
    expect(s.steps.map(x => `${x.label}:${x.status}`)).toEqual(['b:pending', 'c:pending', 'a:running']);
  });
});
