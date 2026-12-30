import { describe, it, expect, beforeEach } from 'vitest';
import { finishRun, runOutcome, type RunResult } from '@/lib/string-it/run-log';
import { saveRate, takeRate } from '@/lib/string-it/estimate';

const run: RunResult = { startedAt: 1000, entries: [] };

describe('esito della corsa nel referto (AR-18)', () => {
  it('la fermata vince su errore e niente da scrivere', () => {
    expect(runOutcome({ stopped: true, failed: true, exhausted: true })).toBe('stopped');
    expect(runOutcome({ stopped: false, failed: true, exhausted: true })).toBe('error');
    expect(runOutcome({ stopped: false, failed: false, exhausted: true })).toBe('nothing');
    expect(runOutcome({ stopped: false, failed: false, exhausted: false })).toBe('written');
  });

  it('scrive esito, fine, metodo e velocità', () => {
    expect(finishRun(run, { outcome: 'written', method: 'renpy-tl', rate: 180 }, 5000))
      .toEqual({ ...run, outcome: 'written', finishedAt: 5000, method: 'renpy-tl', rate: 180 });
  });

  it('il metodo conta solo se ha scritto o si è rotto lui', () => {
    expect(finishRun(run, { outcome: 'nothing', method: 'renpy-tl' }, 5000).method).toBeUndefined();
    expect(finishRun(run, { outcome: 'error', method: 'renpy-tl' }, 5000).method).toBe('renpy-tl');
  });
});

describe('velocità della corsa', () => {
  beforeEach(() => { takeRate(); });

  it('si legge una volta sola', () => {
    saveRate('unreal', 100, 60_000);
    expect(takeRate()).toBe(100);
    expect(takeRate()).toBeUndefined();
  });

  it('una corsa troppo corta non ha velocità', () => {
    saveRate('unreal', 5, 1_000);
    expect(takeRate()).toBeUndefined();
  });
});
