import { describe, expect, it } from 'vitest';
import { countMisses, missCauseOf, type MissCause } from '@/lib/string-it/run-log';

describe('missCauseOf (UI-01)', () => {
  it('distingue risposta mancante, sorgente rimandata e codici persi', () => {
    expect(missCauseOf('Hello', '')).toBe('incomplete');
    expect(missCauseOf('Hello', null)).toBe('incomplete');
    expect(missCauseOf('Hello', '[ERRORE] timeout')).toBe('incomplete');
    expect(missCauseOf('Hello', '  Hello ')).toBe('untranslated');
    expect(missCauseOf('Hi {name}', 'Ciao {nome}')).toBe('tags');
  });
});

describe('countMisses', () => {
  it("conta l'ultima causa e mette le righe mai tentate in incomplete", () => {
    const last = new Map<string, MissCause>([['a', 'tags'], ['b', 'untranslated']]);
    expect(countMisses(['a', 'b', 'c'], last)).toEqual({ tags: 1, untranslated: 1, incomplete: 1 });
  });
  it('restituisce undefined se non manca niente', () => {
    expect(countMisses([], new Map())).toBeUndefined();
  });
});
