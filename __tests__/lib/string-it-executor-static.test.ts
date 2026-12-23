import { describe, expect, it, vi } from 'vitest';

const unity = vi.hoisted(() => vi.fn());
const unreal = vi.hoisted(() => vi.fn());
vi.mock('@/lib/string-it/unity-static', () => ({ runUnityStaticTranslation: unity }));
vi.mock('@/lib/string-it/unreal-language-table', () => ({ runUnrealLanguageTable: unreal }));

import { unityStaticExecutor, unrealLanguageTableExecutor } from '@/lib/string-it/executors/static-tables';
import { outcomeReason } from '@/lib/string-it/executors/types';

const base = { gamePath: 'C:/Games/X', targetLang: 'it', backend: 'cloud' as const, onProgress: () => {} };

describe('static table executors', () => {
  it('passes the page translation through and reports the provider as the model', async () => {
    unity.mockImplementation(async (opts: { translate: (t: string[], s: string) => Promise<(string | null)[]> }) => {
      const out = await opts.translate(['Hello'], 'en');
      expect(out).toEqual(['Ciao']);
      return { status: 'done', probe: {}, report: { select_language: 'English' }, translated: 1, total: 2 };
    });
    const translate = vi.fn(async () => ({ translations: ['Ciao'], provider: 'gemini' }));
    const out = await unityStaticExecutor.run({ ...base, translate });
    expect(out).toEqual({
      kind: 'written', extracted: 2, written: 1, model: 'cloud:gemini', report: { select_language: 'English' },
      sample: [{ source: 'Hello', target: 'Ciao' }],
    });
    expect(translate).toHaveBeenCalledWith(['Hello'], 'en');
  });

  it('counts why texts came back untranslated, guard rejections as tags (UI-01)', async () => {
    unity.mockImplementationOnce(async (opts: { translate: (t: string[], s: string) => Promise<(string | null)[]> }) => {
      await opts.translate(['A', 'B', 'C', 'D'], 'en');
      await opts.translate(['E'], 'en');
      return { status: 'done', probe: {}, report: {}, translated: 1, total: 5 };
    });
    let call = 0;
    const translate = async () => (call++ === 0
      ? { translations: ['Ok', null, 'C', 'D'], rejectedIndexes: [3] }
      : { translations: [''] });
    const out = await unityStaticExecutor.run({ ...base, translate });
    expect(out).toMatchObject({ kind: 'written', byCause: { incomplete: 2, untranslated: 1, tags: 1 } });
  });

  it('counts a menu term that stays the same as written, not as missing', async () => {
    unreal.mockImplementationOnce(async (opts: { translate: (t: string[], s: string) => Promise<(string | null)[]> }) => {
      await opts.translate(['Low', 'FPS', 'Volume', 'Hello'], 'en');
      return { status: 'done', probe: {}, report: {}, translated: 1, total: 4 };
    });
    const translate = async () => ({ translations: ['Basso', 'FPS', 'Volume', 'Hello'] });
    const out = await unrealLanguageTableExecutor.run({ ...base, translate });
    expect(out).toMatchObject({ kind: 'written', extracted: 4, written: 3, unchanged: 2, byCause: { untranslated: 1 } });
  });

  it('maps not-applicable to nothing and failed to error, with the reason', async () => {
    unreal.mockImplementationOnce(async () => ({ status: 'not-applicable', reason: 'nessuna tabella' }));
    const translate = async () => ({ translations: [] });
    const none = await unrealLanguageTableExecutor.run({ ...base, translate });
    expect(none.kind).toBe('nothing');
    expect(outcomeReason(none)).toBe('nessuna tabella');

    unreal.mockImplementationOnce(async () => ({ status: 'failed', reason: 'scrittura rifiutata' }));
    const failed = await unrealLanguageTableExecutor.run({ ...base, translate });
    expect(failed.kind).toBe('error');
    expect(outcomeReason(failed)).toBe('scrittura rifiutata');
  });

  it('refuses to run without a translation function', async () => {
    const out = await unityStaticExecutor.run(base);
    expect(out.kind).toBe('error');
  });

  it('forwards the writing phase as progress', async () => {
    unity.mockImplementationOnce(async (opts: { onPhase: (p: string) => void }) => {
      opts.onPhase('writing');
      return { status: 'not-applicable', reason: 'x' };
    });
    const onProgress = vi.fn();
    await unityStaticExecutor.run({ ...base, onProgress, translate: async () => ({ translations: [] }) });
    expect(onProgress).toHaveBeenCalledWith({ phase: 'writing', done: 0, total: 0 });
  });
});
