import { beforeEach, describe, expect, it, vi } from 'vitest';

const { invoke, idb } = vi.hoisted(() => ({ invoke: vi.fn(), idb: new Map<string, unknown>() }));
vi.mock('@/lib/tauri-api', () => ({ invoke }));
vi.mock('idb-keyval', () => ({
  get: async (k: string) => idb.get(k), set: async (k: string, v: unknown) => { idb.set(k, v); },
  del: async (k: string) => { idb.delete(k); }, keys: async () => Array.from(idb.keys()),
}));

import { forgetVisionaireCheckpoint, hasVisText, runVisionaireTranslation } from '@/lib/visionaire-translate';

const TEXTS = ['Open the door.<pa>', 'Harun', '5015', 'Open the door.<pa>', '{_pause_800ms_}<pa>', 'Skip me.<pa>'];
const IT: Record<string, string> = { 'Open the door.': 'Apri la porta.', 'Skip me.': 'Saltami.' };

describe('runVisionaireTranslation', () => {
  let batches: string[][];
  let patched: Record<number, string>;
  beforeEach(() => {
    idb.clear(); batches = []; patched = {};
    invoke.mockImplementation(async (cmd: string, args: any) => {
      if (cmd === 'scan_vis_strings') return { total_strings: TEXTS.length };
      if (cmd === 'extract_vis_strings') return TEXTS.map((text, index) => ({ index, text, offset_in_veb: 0, language_id: 1 }));
      if (cmd === 'load_hendrix_translations') throw new Error('nessun file');
      if (cmd === 'patch_vis_strings') { patched = args.translations; return { patched: Object.keys(patched).length }; }
      if (cmd === 'offline_translate_batch') {
        batches.push(args.texts);
        // Nel lotto il modello salta «Skip me.»; da sola la traduce.
        return args.texts.map((t: string) => ({ translated: t === 'Skip me.' && args.texts.length > 1 ? '' : IT[t] ?? t }));
      }
      return undefined;
    });
  });

  it('traduce ogni testo una volta, ritenta gli scarti e conta a parte ciò che resta uguale', async () => {
    // La prova a secco vuole metà righe buone: qui 1 su 3, quindi si allarga il campione.
    IT['Harun'] = 'Harun';
    TEXTS.push('Run.<pa>', 'Stop.<pa>'); IT['Run.'] = 'Corri.'; IT['Stop.'] = 'Fermati.';
    const r = await runVisionaireTranslation({ gamePath: 'C:/G', targetLang: 'it' });
    expect(patched).toEqual({ 0: 'Apri la porta.<pa>', 3: 'Apri la porta.<pa>', 5: 'Saltami.<pa>', 6: 'Corri.<pa>', 7: 'Fermati.<pa>' });
    expect(batches.flat()).not.toContain('5015');
    expect(batches[0].filter(t => t === 'Open the door.')).toHaveLength(1);
    expect(r).toMatchObject({ total: 8, translated: 8, unchanged: 3 });
    expect(r.byCause).toBeUndefined();
  });

  it('dopo il ripristino la cache del gioco sparisce, quella degli altri no', async () => {
    idb.set('gs_vis_ckpt_c:/g_it', {}); idb.set('gs_vis_ckpt_c:/altro_it', {});
    await forgetVisionaireCheckpoint('C:\\G\\');
    expect(Array.from(idb.keys())).toEqual(['gs_vis_ckpt_c:/altro_it']);
  });

  it('riconosce le righe senza testo', () => {
    expect(['5015', '???', '{_pause_1000ms_}<pa>', '<vs=display_roomnr_text>'].some(hasVisText)).toBe(false);
    expect(hasVisText('No.<pa>')).toBe(true);
  });
});
