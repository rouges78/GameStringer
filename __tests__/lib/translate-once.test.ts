/** AR-15: ogni testo va al modello una volta sola e le righe gemelle concordano. */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const state = vi.hoisted(() => ({
  sent: [] as string[],
  strings: [] as unknown[],
  patched: [] as { original: string; translated: string }[],
  files: {} as Record<string, string>,
}));

vi.mock('@/lib/tauri-api', () => ({
  invoke: vi.fn(async (cmd: string, args: any) => {
    if (cmd === 'detect_tyrano_game') return { has_asar: true, total_strings: state.strings.length };
    if (cmd === 'extract_tyrano_strings' || cmd === 'extract_danganronpa_wad_text') return { strings: state.strings };
    if (cmd === 'offline_translate_batch') {
      state.sent.push(...args.texts);
      return args.texts.map((t: string) => ({ translated: `IT ${t}` }));
    }
    if (cmd === 'apply_tyrano_patch') { state.patched = args.strings; return { strings_replaced: args.strings.length }; }
    return {};
  }),
}));
vi.mock('idb-keyval', () => ({ get: async () => undefined, set: async () => {}, del: async () => {} }));
vi.mock('@tauri-apps/plugin-fs', () => ({
  exists: async () => false,
  mkdir: async () => {},
  writeTextFile: async (p: string, c: string) => { state.files[p] = c; },
  readTextFile: async () => '[]',
}));

import { runTyranoTranslation } from '@/lib/tyrano-translate';
import { runDanganronpaTranslation } from '@/lib/danganronpa-translate';

beforeEach(() => { state.sent = []; state.files = {}; state.patched = []; });

/** Quante volte ogni testo è andato al modello, prova a secco compresa. */
const times = () => state.sent.reduce((m, t) => m.set(t, (m.get(t) ?? 0) + 1), new Map<string, number>());

describe('ogni testo una volta sola', () => {
  it('TyranoScript', async () => {
    state.strings = Array.from({ length: 300 }, (_, i) => ({ id: String(i), original: `Line ${i % 100}`, file: 'a.ks', line_number: i, string_type: 'text' }));
    const r = await runTyranoTranslation({ gamePath: 'g', backend: 'ollama' });
    expect(state.sent).toHaveLength(100);
    expect([...times().values()].every(n => n === 1)).toBe(true);
    expect(state.patched).toHaveLength(300);
    expect(state.patched.every(s => s.translated === `IT ${s.original}`)).toBe(true);
    expect(r.translated).toBe(300);
  });

  it('Danganronpa', async () => {
    state.strings = Array.from({ length: 1200 }, (_, i) => ({ file: 'a.lin', index: i, original: `Line ${i % 100}` }));
    const r = await runDanganronpaTranslation({ gamePath: 'g', backend: 'ollama' });
    expect(state.sent).toHaveLength(100);
    expect(r.totalTranslated).toBe(1200);
    const rows = JSON.parse(Object.values(state.files)[0]) as { original: string; translated: string }[];
    expect(rows.every(s => s.translated === `IT ${s.original}`)).toBe(true);
  });
});
