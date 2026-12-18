import { describe, expect, it, vi } from 'vitest';

const godot = vi.hoisted(() => vi.fn());
const renpy = vi.hoisted(() => vi.fn());
vi.mock('@/lib/godot-translate', () => ({ runGodotTranslation: godot }));
vi.mock('@/lib/renpy-translate', () => ({ runRenpyTranslation: renpy }));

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
    const report = { translated: 149, total: 83489, model: 'cloud:gemini', files: 'tl/it', glossaryTerms: 0, voiceProfiles: 0, stopped: false, identical: 3, attempted: 150, accepted: 149 };
    renpy.mockImplementationOnce(async () => report);
    const out = await renpyExecutor.run({ ...ctx, backend: 'cloud', limit: 150 });
    expect(renpy).toHaveBeenLastCalledWith(expect.objectContaining({ backend: 'cloud', limit: 150, sourceLang: 'en' }));
    expect(out).toEqual({ kind: 'written', extracted: 83489, written: 149, model: 'cloud:gemini', report });
  });
});
