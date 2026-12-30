import { describe, it, expect, vi } from 'vitest';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@/lib/tauri-api', () => ({ invoke }));

import { runGodotTranslation } from '@/lib/godot-translate';
import { requestStop, clearStop } from '@/lib/string-it/stop';

const gamePath = 'C:/Games/Stop';

describe('runGodotTranslation stop (UI-10)', () => {
  // Un gioco già tradotto torna in inglese appena parte la corsa: lì si riscrive.
  it.each([[false, 0], [true, 4]])('stops after the second batch, saving; game already translated: %s', async (patched, applied) => {
    clearStop(gamePath);
    const calls: Record<string, Record<string, unknown>[]> = {};
    let batches = 0;
    invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
      (calls[cmd] ??= []).push(args);
      if (cmd === 'extract_godot_translation_strings') {
        return { strings: ['Open the door', 'Close the door', 'Take the key', 'Read the note', 'Go back', 'Look around'], messages: 6 };
      }
      if (cmd === 'restore_godot_pck') return patched;
      if (cmd === 'load_hendrix_translations') throw new Error('none');
      if (cmd === 'offline_translate_batch') {
        if (++batches === 2) requestStop(gamePath);
        return (args.texts as string[]).map(t => ({ translated: `IT ${t}` }));
      }
      if (cmd === 'apply_godot_translation') return { translated: Object.keys(args.translations as object).length, total: 6 };
      return undefined;
    });

    const r = await runGodotTranslation({ gamePath, targetLang: 'it', backend: 'ollama', chunkSize: 2 });

    expect(batches).toBe(2);
    expect(r.applied).toBe(applied);
    expect(calls.apply_godot_translation?.length ?? 0).toBe(patched ? 1 : 0);
    const saved = calls.save_hendrix_translations.at(-1)!.strings as { translated: string }[];
    expect(saved.filter(s => s.translated)).toHaveLength(4);
    clearStop(gamePath);
  });
});
