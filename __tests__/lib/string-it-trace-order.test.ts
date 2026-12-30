import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/tauri-api', () => ({ invoke: vi.fn() }));

import { invoke } from '@/lib/tauri-api';

import { runMethodLoop, methodsToTry } from '@/lib/string-it/method-loop';
import { nextMethod, type MethodId, type TranslationPlan } from '@/lib/string-it/plan';
import { applyTrace, clearTrace, loadTrace, saveTrace, syncTrace, traceVerdict } from '@/lib/string-it/trace-order';
import { traceableMethods } from '@/lib/string-it/trace-run';

const m = (id: MethodId, extra = {}) => ({ id, kind: 'static' as const, automatic: true, route: null, blocked_by: null, ...extra });
const plan = (...methods: ReturnType<typeof m>[]): TranslationPlan => ({
  engine: 'Unreal Engine', engine_source: 'files', confidence: 100, anti_cheat: null,
  unity_loc_tables: 0, unity_loc_languages: [], methods,
});
const unreal = plan(m('unreal-locres'), m('unreal-language-table'), m('runtime-hook'), m('ocr-overlay'));
const ids = (p: TranslationPlan) => p.methods.map(x => x.id);

beforeEach(() => localStorage.clear());

describe('applyTrace', () => {
  it('senza prove il piano resta com’è', () => {
    expect(applyTrace(unreal, {})).toEqual(unreal);
  });

  it('il metodo visto nel gioco passa in testa', () => {
    const p = applyTrace(unreal, { 'unreal-language-table': 'seen' });
    expect(ids(p)).toEqual(['unreal-language-table', 'unreal-locres', 'runtime-hook', 'ocr-overlay']);
    expect(methodsToTry(p, 'Unreal Engine')[0]).toBe('unreal-language-table');
  });

  it('il metodo non visto va in fondo e la corsa lo salta', async () => {
    const p = applyTrace(unreal, { 'unreal-locres': 'not-seen' });
    expect(ids(p)).toEqual(['unreal-language-table', 'runtime-hook', 'ocr-overlay', 'unreal-locres']);
    const table = vi.fn(async () => 'next' as const);
    const locres = vi.fn(async () => 'finished' as const);
    const skipped = vi.fn();
    const end = await runMethodLoop(p, methodsToTry(p, 'Unreal Engine'), { 'unreal-language-table': table, 'unreal-locres': locres }, skipped);
    expect(end).toBe('exhausted');
    expect(locres).not.toHaveBeenCalled();
    expect(skipped).toHaveBeenCalledWith('unreal-locres', 'trace-not-seen');
    expect(nextMethod(p, 'ocr-overlay')).toBeNull();
  });

  it('non tocca i metodi bloccati o già esclusi dalla sonda, né il piano di partenza', () => {
    const p = plan(m('unreal-language-table'), m('unreal-locres', { skip_reason: 'no-game-locres' }));
    const out = applyTrace(p, { 'unreal-locres': 'seen' });
    expect(out).toEqual(p);
    applyTrace(unreal, { 'unreal-locres': 'not-seen' });
    expect(unreal.methods[0].skip_reason).toBeUndefined();
  });

  it('un metodo non visto si può riprovare, ma dopo quelli mai provati', () => {
    expect(traceableMethods(applyTrace(unreal, { 'unreal-locres': 'not-seen' }))).toEqual(['unreal-language-table', 'unreal-locres']);
  });
});

describe('traceVerdict', () => {
  const hit = { method: 'unreal-locres' as const, text: 'Play' };
  it('visto con un codice, non visto solo se lo schermo si leggeva', () => {
    expect(traceVerdict({ status: 'read', hits: [hit], screens: 1 })).toBe('seen');
    expect(traceVerdict({ status: 'read', hits: [], screens: 3 })).toBe('not-seen');
    expect(traceVerdict({ status: 'read', hits: [], screens: 2 })).toBeNull();
    expect(traceVerdict({ status: 'error', hits: [], screens: 9 })).toBeNull();
  });
});

describe('esito salvato', () => {
  it('resta per gioco, si aggiorna e si azzera', () => {
    saveTrace('a', 'unreal-locres', 'not-seen');
    saveTrace('a', 'unreal-language-table', 'seen');
    saveTrace('a', 'unreal-locres', 'seen');
    expect(loadTrace('a')).toEqual({ 'unreal-locres': 'seen', 'unreal-language-table': 'seen' });
    expect(loadTrace('b')).toEqual({});
    clearTrace('a');
    expect(loadTrace('a')).toEqual({});
    localStorage.setItem('gs.stringit.trace.a', '{rotto');
    expect(loadTrace('a')).toEqual({});
  });
});

describe('esito su disco', () => {
  const disk: Record<string, unknown> = {};
  beforeEach(() => {
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      const { gameKey, verdicts } = args as { gameKey: string; verdicts?: unknown };
      if (cmd === 'save_trace_verdicts') disk[gameKey] = verdicts;
      return (disk[gameKey] ?? null) as never;
    });
  });

  it('torna anche se localStorage è andato perso', async () => {
    saveTrace('d', 'unreal-locres', 'seen');
    localStorage.clear();
    expect(await syncTrace('d')).toBe(true);
    expect(loadTrace('d')).toEqual({ 'unreal-locres': 'seen' });
    expect(await syncTrace('d')).toBe(false);
  });

  it('un esito azzerato non ritorna dal disco', async () => {
    saveTrace('e', 'unreal-locres', 'not-seen');
    clearTrace('e');
    expect(await syncTrace('e')).toBe(false);
    expect(loadTrace('e')).toEqual({});
  });

  it('senza file su disco resta la copia locale', async () => {
    localStorage.setItem('gs.stringit.trace.f', '{"unreal-locres":"seen"}');
    expect(await syncTrace('f')).toBe(false);
    expect(loadTrace('f')).toEqual({ 'unreal-locres': 'seen' });
  });
});
