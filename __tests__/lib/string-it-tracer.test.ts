import { describe, it, expect, vi } from 'vitest';

const state = vi.hoisted(() => ({ written: [] as { key: string; text: string }[] }));
vi.mock('@/lib/tauri-api', () => ({
  invoke: vi.fn(async (cmd: string, args: any) => {
    if (cmd === 'unreal_language_table_probe') return { source_language: 'en', entries: [{ key: 'a', text: 'Play' }, { key: 'b', text: 'Quit' }, { key: 'c', text: 'Play' }] };
    if (cmd === 'unreal_language_table_apply') { state.written = args.translations; return { strings_replaced: 3 }; }
    throw new Error(cmd);
  }),
}));

import { createTracer, findTraceCodes, traceCode } from '@/lib/string-it/tracer';
import { unrealLanguageTableExecutor } from '@/lib/string-it/executors/static-tables';

describe('Tracciante', () => {
  it('codici tutti diversi e ritrovati anche con spazi, minuscole e testo intorno', () => {
    const codes = Array.from({ length: 6000 }, (_, i) => traceCode(i));
    expect(new Set(codes).size).toBe(6000);
    expect(codes.every(c => findTraceCodes(c)[0] === c)).toBe(true);
    const c = codes[4321];
    expect(findTraceCodes(`> ${c.slice(0, 3)} ${c.slice(3).toLowerCase()} 12`)).toContain(c);
    expect(findTraceCodes('The three doors: that light, THE THRONE')).toEqual([]);
    expect(() => traceCode(15 ** 4)).toThrow();
  });
  it('un carattere letto male non diventa mai un altro codice', () => {
    const c = traceCode(4321);
    for (let i = 2; i < c.length; i++) for (const ch of 'CDFHJLMNPRTY347') {
      if (ch !== c[i]) expect(findTraceCodes(c.slice(0, i) + ch + c.slice(i + 1))).toEqual([]);
    }
  });
  it('attraversa un esecutore vero e dice quale metodo si vede', async () => {
    const tracer = createTracer();
    const out = await unrealLanguageTableExecutor.run({
      gamePath: 'g', targetLang: 'it', backend: 'cloud', translate: tracer.translateFor('unreal-language-table'), onProgress: () => {},
    } as any);
    expect(out.kind).toBe('written');
    expect(state.written).toHaveLength(3);
    expect(state.written[0].text).toBe(state.written[2].text);
    await tracer.translateFor('unreal-locres')(['Altro']);
    expect(tracer.ranking()).toEqual([]);
    expect(tracer.read(['FPS 60', state.written[1].text])).toEqual([{ method: 'unreal-language-table', text: 'Quit' }]);
    expect(tracer.read([state.written[1].text])).toEqual([]);
    expect(tracer.ranking()).toEqual([{ method: 'unreal-language-table', seen: 1 }]);
  });
});
