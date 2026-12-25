import { beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (args: Record<string, unknown>) => unknown;
const cmds = vi.hoisted(() => ({ map: {} as Record<string, Handler>, calls: [] as string[] }));
vi.mock('@/lib/tauri-api', () => ({
  invoke: async (cmd: string, args: Record<string, unknown>) => {
    cmds.calls.push(cmd);
    const h = cmds.map[cmd];
    if (!h) throw new Error(`comando non previsto: ${cmd}`);
    return h(args);
  },
}));
vi.mock('@/lib/renpy-translate', () => ({ loadGlossary: async () => [] }));

import { rpgmakerExecutor } from '@/lib/string-it/executors/rpgmaker';
import { unrealLocresExecutor, UE_ERR_NO_EFFECT, UE_ERR_NO_STRINGS } from '@/lib/string-it/executors/unreal-locres';
import { outcomeReason } from '@/lib/string-it/executors/types';

const ctx = { gamePath: 'C:/Games/X', targetLang: 'it', backend: 'ollama' as const, onProgress: () => {} };

beforeEach(() => { cmds.map = {}; cmds.calls = []; });

describe('rpgmakerExecutor', () => {
  const row = (original: string, file: string) => ({ id: original, original, translated: '', context: '', file });
  function game(strings: ReturnType<typeof row>[], failing: string[] = []) {
    cmds.map = {
      detect_rpgmaker_game: () => ({ version: 'MV', data_files: ['Map001.json', 'Items.json'].map(f => ({ filename: f, path: `C:/Games/X/data/${f}` })) }),
      extract_all_rpgmaker_strings: () => ({ success: true, message: '', strings, total_count: strings.length }),
      read_file_content: a => { if (String(a.filePath).includes('progress')) throw new Error('os error 2'); return '{}'; },
      write_text_file: () => null,
      save_file_with_backup: () => null,
      offline_translate_batch_context: a => (a.texts as string[]).map(x => ({ translated: x.replace('\\C[1]', '').concat(' (it)') })),
      apply_rpgmaker_translations: a => { if (failing.some(f => String(a.filePath).includes(f))) throw new Error('accesso negato'); return 1; },
    };
  }

  it('conta solo le righe entrate in un file scritto', async () => {
    game([row('Hello', 'Map001.json'), row('Potion', 'Items.json')], ['Items']);
    const out = await rpgmakerExecutor.run(ctx);
    expect(out).toMatchObject({ kind: 'written', extracted: 2, written: 1, model: 'ollama:gemma4:e4b', report: { translated: 2, applied: 1, files: 1, failedFiles: ['Items.json'] } });
  });

  it('se nessun file si scrive è un errore, non un successo', async () => {
    game([row('Hello', 'Map001.json')], ['Map001']);
    const out = await rpgmakerExecutor.run(ctx);
    expect(out.kind).toBe('error');
    expect(outcomeReason(out)).toBe('accesso negato');
  });

  it('dice perché una riga manca: codice di controllo perso', async () => {
    game([row('Hello', 'Map001.json'), row('\\C[1]Red', 'Map001.json')]);
    expect(await rpgmakerExecutor.run(ctx)).toMatchObject({ kind: 'written', extracted: 2, written: 1, byCause: { tags: 1 } });
  });

  it('senza testo passa al metodo successivo e non scrive niente', async () => {
    game([]);
    expect((await rpgmakerExecutor.run(ctx)).kind).toBe('nothing');
    expect(cmds.calls).not.toContain('apply_rpgmaker_translations');
  });
});

describe('unrealLocresExecutor', () => {
  const entry = (value: string, i: number) => ({ namespace: '', key: `k${i}`, source_hash: '0', value });
  const values = Array.from({ length: 17 }, (_, i) => `Text ${i}`);

  it('traduce a gruppi, scrive tutte le righe e conta le mancanti per causa', async () => {
    const write = vi.fn(() => ({ pak_path: 'C:/x_P.pak', message: 'ok' }));
    cmds.map = { extract_iostore_localization: () => ({ entries: [...values, ' '].map(entry) }), auto_translate_unreal: write };
    const translate = vi.fn(async (texts: string[]) => ({
      translations: texts.map(x => (x === 'Text 0' ? null : x === 'Text 1' || x === 'Text 2' ? x : `${x} it`)), provider: 'gemini',
      rejectedIndexes: texts[0] === 'Text 0' ? [2] : [],
    }));
    const out = await unrealLocresExecutor.run({ ...ctx, translate });
    expect(translate).toHaveBeenCalledTimes(2);
    expect(out).toMatchObject({ kind: 'written', extracted: 17, written: 14, model: 'cloud:gemini', byCause: { incomplete: 1, untranslated: 1, tags: 1 }, report: { pakPath: 'C:/x_P.pak' } });
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ targetLanguage: 'it', translations: expect.objectContaining({ length: 17 }) }));
  });

  it('ripiega sui file sciolti; senza testo non scrive', async () => {
    cmds.map = { extract_iostore_localization: () => { throw new Error('niente IoStore'); }, extract_unreal_localization: () => ({ entries: [] }) };
    const out = await unrealLocresExecutor.run({ ...ctx, translate: async t => ({ translations: t }) });
    expect(out).toEqual({ kind: 'nothing', reason: UE_ERR_NO_STRINGS });
    expect(cmds.calls).toEqual(['extract_iostore_localization', 'extract_unreal_localization']);
  });

  it('una voce di menu uguale in italiano vale come scritta, ma da sola non fa una patch', async () => {
    cmds.map = { extract_iostore_localization: () => ({ entries: ['Low', 'FPS', 'Hello'].map(entry) }), auto_translate_unreal: () => ({}) };
    const same = async (texts: string[]) => ({ translations: texts.map(x => (x === 'Low' ? 'Basso' : x)) });
    expect(await unrealLocresExecutor.run({ ...ctx, translate: same })).toMatchObject({ kind: 'written', extracted: 3, written: 2, unchanged: 1, byCause: { untranslated: 1 } });
    const none = await unrealLocresExecutor.run({ ...ctx, translate: async t => ({ translations: t }) });
    expect(outcomeReason(none)).toBe(UE_ERR_NO_EFFECT);
  });

  it('simboli, numeri e lettere singole non vanno al modello e restano uguali', async () => {
    const write = vi.fn((_: Record<string, unknown>) => ({}));
    const raw = ['/', '10', '100+', 'T', 'Hello', '門'];
    cmds.map = { extract_iostore_localization: () => ({ entries: raw.map(entry) }), auto_translate_unreal: write };
    const translate = vi.fn(async (texts: string[]) => ({ translations: texts.map(x => `${x} it`) }));
    const out = await unrealLocresExecutor.run({ ...ctx, translate });
    expect(translate.mock.calls.map(c => c[0])).toEqual([['Hello', '門']]);
    expect(out).toMatchObject({ kind: 'written', extracted: 6, written: 6, unchanged: 4 });
    expect((write.mock.calls[0][0].translations as { translated: string }[]).map(e => e.translated))
      .toEqual(['/', '10', '100+', 'T', 'Hello it', '門 it']);
  });

  it('nessuna riga cambiata: la patch non si crea', async () => {
    cmds.map = { extract_iostore_localization: () => ({ entries: values.map(entry) }) };
    const out = await unrealLocresExecutor.run({ ...ctx, translate: async () => { throw new Error('credito finito'); } });
    expect(outcomeReason(out)).toBe(UE_ERR_NO_EFFECT);
    expect(cmds.calls).not.toContain('auto_translate_unreal');
  });
});
