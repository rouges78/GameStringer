import { describe, it, expect } from 'vitest';

import {
  judgePreflight,
  pickPreflightSample,
  runPreflight,
  PreflightError,
} from '@/lib/string-it/preflight';

const codes = (s: string) => (s.match(/\\[A-Z]\[\d+\]/g) ?? []).join();
const sameCodes = (src: string, out: string) => (codes(src) === codes(out) ? out : null);
const any = (_src: string, out: string) => out;

describe('prova a secco', () => {
  it('prende il campione lungo tutta la lista', () => {
    const items = Array.from({ length: 100 }, (_, i) => i);
    const s = pickPreflightSample(items, 4);
    expect(s).toEqual([0, 25, 50, 75]);
    expect(pickPreflightSample([1, 2], 20)).toEqual([1, 2]);
  });

  it('passa con metà delle righe tradotte e accettate', () => {
    const v = judgePreflight(['a', 'b', 'c', 'd'], ['A', 'B', '', 'd'], any);
    expect(v).toMatchObject({ ok: true, accepted: 2, failed: 1, unchanged: 1 });
  });

  it('traduttore spento: nessuna risposta', () => {
    const v = judgePreflight(['a', 'b'], [], any, 'connection refused');
    expect(v).toMatchObject({ ok: false, reason: 'translator-failed', error: 'connection refused' });
  });

  it('testo restituito com\'era', () => {
    const v = judgePreflight(['a', 'b', 'c'], ['a', 'b', 'C'], any);
    expect(v).toMatchObject({ ok: false, reason: 'unchanged' });
  });

  it('codici rotti', () => {
    const v = judgePreflight(['\\C[1]ciao', '\\V[2]x', 'y'], ['hi', 'x2', 'Y'], sameCodes);
    expect(v).toMatchObject({ ok: false, reason: 'rejected', rejected: 2 });
  });

  it('runPreflight lancia prima di scrivere e tiene le righe buone quando passa', async () => {
    await expect(runPreflight(['a', 'b'], async () => { throw new Error('ollama off'); }, any))
      .rejects.toBeInstanceOf(PreflightError);
    const { translated } = await runPreflight(['a', 'b', 'a'], async (t) => t.map(x => x.toUpperCase()), any);
    expect([...translated]).toEqual([['a', 'A'], ['b', 'B']]);
  });

  it('in una ripresa pesca anche dalle righe già fatte e tiene solo quelle da fare', async () => {
    // Rimaste: solo nomi che il traduttore lascia uguali. Fatte: frasi vere.
    const pending = ['Goblin', 'Xaria', 'Laurent'];
    const done = Array.from({ length: 57 }, (_, i) => `sentence ${i}`);
    const translate = async (texts: string[]) => texts.map(t => (t.startsWith('sentence') ? `frase ${t.slice(9)}` : t));
    const accept = (src: string, out: string) => (out !== src ? out : null);
    await expect(runPreflight(pending, translate, accept)).rejects.toThrow();
    const ok = await runPreflight(pending, translate, accept, done);
    expect(ok.verdict.ok).toBe(true);
    expect([...ok.translated.keys()].every(k => pending.includes(k))).toBe(true);
  });
});
