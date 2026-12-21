import { describe, expect, it, vi } from 'vitest';

const godot = vi.hoisted(() => vi.fn());
const renpy = vi.hoisted(() => vi.fn());
vi.mock('@/lib/godot-translate', () => ({ runGodotTranslation: godot }));
vi.mock('@/lib/renpy-translate', () => ({ runRenpyTranslation: renpy, RENPY_ERR_NO_STRINGS: 'Nessuna stringa traducibile trovata (.rpy)' }));

import { godotExecutor } from '@/lib/string-it/executors/godot';
import { renpyExecutor } from '@/lib/string-it/executors/renpy';
import { outcomeReason } from '@/lib/string-it/executors/types';

const ctx = { gamePath: 'C:/Games/X', targetLang: 'it', backend: 'ollama' as const, onProgress: () => {} };

describe('godotExecutor', () => {
  it('reports counts and model', async () => {
    godot.mockImplementationOnce(async () => ({ applied: 90, total: 100, model: 'ollama:gemma4:e4b' }));
    await expect(godotExecutor.run(ctx)).resolves.toEqual({
      kind: 'written', extracted: 100, written: 90, model: 'ollama:gemma4:e4b',
    });
  });

  it('treats a missing en.translation as nothing to do, other errors as errors', async () => {
    godot.mockImplementationOnce(async () => { throw new Error('en.translation non trovato'); });
    const none = await godotExecutor.run(ctx);
    expect(none.kind).toBe('nothing');

    godot.mockImplementationOnce(async () => { throw new Error('gioco aperto'); });
    const err = await godotExecutor.run(ctx);
    expect(err.kind).toBe('error');
    expect(outcomeReason(err)).toBe('gioco aperto');
  });
});

describe('renpyExecutor', () => {
  it('passes the test-batch limit and returns the full report', async () => {
    const report = { translated: 149, total: 83489, model: 'cloud:gemini', files: 'tl/it', glossaryTerms: 0, voiceProfiles: 0, stopped: false, identical: 3, byCause: { incomplete: 83340 }, attempted: 150, accepted: 149 };
    renpy.mockImplementationOnce(async () => report);
    const out = await renpyExecutor.run({ ...ctx, backend: 'cloud', limit: 150 });
    expect(renpy).toHaveBeenLastCalledWith(expect.objectContaining({ backend: 'cloud', limit: 150, sourceLang: 'en' }));
    expect(out).toEqual({ kind: 'written', extracted: 83489, written: 149, unchanged: 3, byCause: { incomplete: 83340 }, model: 'cloud:gemini', report });
  });

  it('treats .rpy files with no strings as nothing to write, other failures as errors (AR-01)', async () => {
    renpy.mockImplementationOnce(async () => { throw new Error('Nessuna stringa traducibile trovata (.rpy)'); });
    expect((await renpyExecutor.run(ctx)).kind).toBe('nothing');

    renpy.mockImplementationOnce(async () => { throw new Error('Estrazione Ren\'Py fallita'); });
    expect((await renpyExecutor.run(ctx)).kind).toBe('error');
  });
});

const tyrano = vi.hoisted(() => vi.fn());
vi.mock('@/lib/tyrano-translate', () => ({ runTyranoTranslation: tyrano, TYRANO_ERR_NO_ASAR: 'TYRANO_NO_ASAR', TYRANO_ERR_NO_STRINGS: 'TYRANO_NO_STRINGS' }));

describe('tyranoExecutor', () => {
  it('writes the applied count and keeps the full report', async () => {
    const { tyranoExecutor } = await import('@/lib/string-it/executors/tyrano');
    const report = { applied: 880, total: 900, translated: 890, backend: 'cloud' as const, sourceLang: 'ja', model: 'cloud:gemini' };
    tyrano.mockImplementationOnce(async () => report);
    const out = await tyranoExecutor.run({ ...ctx, backend: 'cloud' });
    expect(out).toEqual({ kind: 'written', extracted: 900, written: 880, model: 'cloud:gemini', report });
  });

  it('treats a missing app.asar or no .ks strings as nothing to write, keeping the code (AR-01)', async () => {
    const { tyranoExecutor } = await import('@/lib/string-it/executors/tyrano');
    tyrano.mockImplementationOnce(async () => { throw new Error('TYRANO_NO_ASAR'); });
    const noAsar = await tyranoExecutor.run(ctx);
    expect(noAsar.kind).toBe('nothing');
    expect(outcomeReason(noAsar)).toBe('TYRANO_NO_ASAR');

    tyrano.mockImplementationOnce(async () => { throw new Error('TYRANO_NO_STRINGS'); });
    expect((await tyranoExecutor.run(ctx)).kind).toBe('nothing');

    tyrano.mockImplementationOnce(async () => { throw new Error('Ollama non risponde'); });
    expect((await tyranoExecutor.run(ctx)).kind).toBe('error');
  });
});

const vis = vi.hoisted(() => vi.fn());
vi.mock('@/lib/visionaire-translate', () => ({ runVisionaireTranslation: vis }));

describe('visionaireExecutor', () => {
  it('passes the game meta and reports counts, model and a user stop', async () => {
    const { visionaireExecutor } = await import('@/lib/string-it/executors/visionaire');
    const report = { applied: 10, total: 100, translated: 40, backend: 'ollama' as const, stopped: true, model: 'ollama' };
    vis.mockImplementationOnce(async () => report);
    const out = await visionaireExecutor({ gameName: 'Foolish Mortals' }).run({ ...ctx, gameId: 'g1' });
    expect(vis).toHaveBeenLastCalledWith(expect.objectContaining({ gameId: 'g1', gameName: 'Foolish Mortals' }));
    expect(out).toEqual({ kind: 'written', extracted: 100, written: 40, model: 'ollama', report });
  });
});

const dr = vi.hoisted(() => vi.fn());
vi.mock('@/lib/danganronpa-translate', () => ({ runDanganronpaTranslation: dr }));

describe('danganronpaExecutor', () => {
  it('reports total translated (checkpoint included) and keeps the report', async () => {
    const { danganronpaExecutor } = await import('@/lib/string-it/executors/danganronpa');
    const report = { translatedNow: 50, totalTranslated: 900, total: 1000, stopped: false, frenato: false, rebuild: null, model: 'ollama:gemma4:e4b' };
    dr.mockImplementationOnce(async () => report);
    const out = await danganronpaExecutor.run({ ...ctx, gameId: '413410' });
    expect(dr).toHaveBeenLastCalledWith(expect.objectContaining({ gameId: '413410', backend: 'ollama' }));
    expect(out).toEqual({ kind: 'written', extracted: 1000, written: 900, model: 'ollama:gemma4:e4b', report });
  });
});

const xu = vi.hoisted(() => vi.fn());
vi.mock('@/lib/string-it/xunity-ai', () => ({ runXUnityAiTranslation: xu }));

describe('xunityExecutor', () => {
  const extras = { lang: 'it', gameName: 'Blake Manor', translate: async (t: string[]) => ({ translations: t.map(() => 'x'), provider: 'gemini' }) };

  it('maps the three outcomes and names the provider that translated', async () => {
    const { xunityExecutor } = await import('@/lib/string-it/executors/xunity');
    const done = { status: 'done', changed: 90, failed: 10, total: 100, path: 'p', stopped: false };
    xu.mockImplementationOnce(async (o: { translate: (t: string[]) => Promise<unknown> }) => { await o.translate(['a']); return done; });
    expect(await xunityExecutor(extras).run(ctx)).toEqual({ kind: 'written', extracted: 100, written: 90, model: 'cloud:gemini', report: done, sample: [{ source: 'a', target: 'x' }] });

    xu.mockImplementationOnce(async () => ({ status: 'no-captures' }));
    expect((await xunityExecutor(extras).run(ctx)).kind).toBe('nothing');

    xu.mockImplementationOnce(async () => ({ status: 'failed', reason: 'scrittura fallita' }));
    const err = await xunityExecutor(extras).run(ctx);
    expect(outcomeReason(err)).toBe('scrittura fallita');
  });
});
