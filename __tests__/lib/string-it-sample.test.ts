import { describe, it, expect } from 'vitest';
import { buildSample, pairsFromMap, sampleFlags, missingGlyphs } from '@/lib/string-it/sample';

const pair = (i: number, extra = '') => ({ key: `k${i}`, source: `Line ${i}${extra}`, target: `Riga ${i}${extra}` });

describe('buildSample (UI-05)', () => {
  it('tiene tutte le righe con segnaposto, le più lunghe e alcune a caso', () => {
    const pairs = Array.from({ length: 200 }, (_, i) => pair(i));
    pairs[50] = { key: 'k50', source: 'Hi {0}', target: 'Ci {0}' };
    pairs[120] = { key: 'k120', source: 'x'.repeat(300), target: 'y'.repeat(300) };
    const s = buildSample(pairs, () => 0);
    expect(s.some(p => p.key === 'k50')).toBe(true);
    expect(s.some(p => p.key === 'k120')).toBe(true);
    expect(s.length).toBe(1 + 10 + 15);
    expect(new Set(s.map(p => p.key)).size).toBe(s.length);
  });

  it('con poche righe le tiene tutte, senza ripetizioni', () => {
    expect(buildSample([pair(1), pair(2)])).toHaveLength(2);
  });

  it('taglia i testi lunghi per non gonfiare il referto', () => {
    const [p] = buildSample([{ source: 'a'.repeat(1000), target: 'b'.repeat(1000) }]);
    expect(p.source.length).toBeLessThan(410);
  });

  it('pairsFromMap lascia fuori le righe rimaste uguali', () => {
    expect(pairsFromMap({ Hello: 'Ciao', OK: 'OK' })).toEqual([{ source: 'Hello', target: 'Ciao' }]);
  });
});

describe('sampleFlags', () => {
  it('segna i segnaposto persi o inventati (DREAD FLATS)', () => {
    expect(sampleFlags({ source: 'Hi {0}', target: 'Ciao' })).toContain('placeholders');
    expect(sampleFlags({ source: 'Hi', target: 'Ciao %s' })).toContain('placeholders');
    expect(sampleFlags({ source: 'Hi {0}', target: 'Ciao {0}' })).toEqual([]);
  });

  it('segna gli a capo cambiati e l\'eco', () => {
    expect(sampleFlags({ source: 'a\nb', target: 'a b' })).toContain('lineBreaks');
    expect(sampleFlags({ source: 'Same', target: 'Same' })).toContain('echo');
  });
});

describe('missingGlyphs', () => {
  it('trova i caratteri che il font non ha, una volta sola', () => {
    const ascii = (cp: number) => cp < 128;
    expect(missingGlyphs('Perché è così è', ascii)).toEqual(['é', 'è', 'ì']);
    expect(missingGlyphs('Ciao a tutti', ascii)).toEqual([]);
  });
});
