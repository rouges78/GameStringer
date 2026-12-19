import { describe, expect, it, vi } from 'vitest';

const run = vi.hoisted(() => vi.fn());
vi.mock('@/lib/hendrix-translate', () => ({ runHendrixTranslation: run }));

import { hendrixExecutor, hendrixLanguageName } from '@/lib/string-it/executors/hendrix';

const ctx = { gamePath: 'C:/Games/LookOutside', targetLang: 'it', backend: 'ollama' as const, onProgress: () => {} };

describe('hendrixExecutor', () => {

  it('reports counts and the model that translated', async () => {
    run.mockResolvedValue({ applied: 24013, translated: 21000, total: 21081, model: 'ollama:gemma4:e4b' });
    await expect(hendrixExecutor.run(ctx)).resolves.toEqual({
      kind: 'written', extracted: 21081, written: 21000, model: 'ollama:gemma4:e4b',
    });
    expect(run).toHaveBeenCalledWith(expect.objectContaining({
      gamePath: 'C:/Games/LookOutside', targetLang: 'it', targetName: 'Italiano', backend: 'ollama',
    }));
  });

  it('passes the miss causes on (UI-01)', async () => {
    run.mockResolvedValue({ applied: 10, translated: 8, total: 10, model: 'ollama:x', byCause: { tags: 1, untranslated: 1 } });
    await expect(hendrixExecutor.run(ctx)).resolves.toEqual({
      kind: 'written', extracted: 10, written: 8, model: 'ollama:x', byCause: { tags: 1, untranslated: 1 },
    });
  });

  it('says nothing was there when the CSV has no strings', async () => {
    run.mockResolvedValue({ applied: 0, translated: 0, total: 0, model: 'ollama:x' });
    const out = await hendrixExecutor.run(ctx);
    expect(out.kind).toBe('nothing');
  });

  it('returns the error instead of throwing', async () => {
    run.mockImplementation(() => { throw new Error('Ollama spento'); });
    const out = await hendrixExecutor.run(ctx);
    expect(out.kind).toBe('error');
    expect(out.kind === 'error' && String(out.error)).toBe('Error: Ollama spento');
  });

  it('names the language as the game menu shows it', () => {
    expect(hendrixLanguageName('it')).toBe('Italiano');
    expect(hendrixLanguageName('ko')).toBe('KO');
  });
});
