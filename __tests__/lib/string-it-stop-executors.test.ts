import { describe, it, expect, vi, beforeEach } from 'vitest';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@/lib/tauri-api', () => ({ invoke }));

import { unrealLocresExecutor } from '@/lib/string-it/executors/unreal-locres';
import { requestStop, clearStop } from '@/lib/string-it/stop';

const gamePath = 'C:/Games/Ue';

describe('unreal-locres stop (UI-10)', () => {
  beforeEach(() => clearStop(gamePath));

  it('writes no patch after a stop', async () => {
    invoke.mockImplementation(async (cmd: string) => cmd === 'extract_iostore_localization'
      ? { entries: [{ namespace: 'n', key: 'k', source_hash: 1, value: 'Open the door' }] }
      : undefined);
    const out = await unrealLocresExecutor.run({
      gamePath, targetLang: 'it', backend: 'cloud', onProgress: () => {},
      translate: async (texts) => { requestStop(gamePath); return { translations: texts.map(t => `IT ${t}`) }; },
    });
    expect(out.kind).toBe('nothing');
    expect(invoke).not.toHaveBeenCalledWith('auto_translate_unreal', expect.anything());
    clearStop(gamePath);
  });
});
