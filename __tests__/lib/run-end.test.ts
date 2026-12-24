import { describe, it, expect } from 'vitest';
import { runEndNotice } from '@/lib/string-it/run-end';
import { chainAnswers, missCauseOf, type RunResult, type RunLogEntry } from '@/lib/string-it/run-log';

const run = (level: RunLogEntry['level'], counts?: RunResult['counts']): RunResult =>
  ({ startedAt: 1, entries: [{ level: 'info', message: 'inizio', at: 1 }, { level, message: 'esito', description: 'perché', at: 2 }], counts });
const t = (k: string) => `${k} {written}/{extracted} {pct}`;

describe('runEndNotice', () => {
  it('a buon fine porta conteggi e soglia', () => {
    expect(runEndNotice(run('success', { extracted: 200, written: 192 }), 'Gioco', t))
      .toEqual({ failed: false, title: 'Gioco', body: 'esito\nstringItResult.thresholdHolds 192/200 96' });
    expect(runEndNotice(run('warning', { extracted: 200, written: 20 }), 'Gioco', t)!.body).toContain('thresholdShort');
  });
  it('un errore dice perché', () => {
    expect(runEndNotice(run('error', { extracted: 200, written: 192 }), 'Gioco', t)).toEqual({ failed: true, title: 'Gioco', body: 'esito\nperché' });
  });
  it('tace dopo uno stop o senza esito', () => {
    expect(runEndNotice(run('info'), 'Gioco', t)).toBeNull();
    expect(runEndNotice(null, 'Gioco', t)).toBeNull();
  });
});

it('una riga muta conta come senza risposta, non come lasciata uguale', () => {
  const out = chainAnswers({ translations: ['Ciao', 'Open'], unansweredIndexes: [1] });
  expect(out).toEqual(['Ciao', '']);
  expect(missCauseOf('Open', out[1])).toBe('incomplete');
});
