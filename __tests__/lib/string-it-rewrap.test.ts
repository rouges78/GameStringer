import { describe, expect, it } from 'vitest';
import { rewrap } from '@/lib/string-it/rewrap';

const words = (n: number) => Array.from({ length: n }, () => 'abcd').join(' ');

describe('rewrap', () => {
  it('ribilancia le righe troppo lunghe tenendone lo stesso numero', () => {
    const out = rewrap(`${words(12)}\r\n${words(19)}`, `${words(12)}\r\n${words(25)}`);
    const lines = out.split('\r\n');
    expect(lines).toHaveLength(2);
    expect(Math.max(...lines.map(l => l.length))).toBeLessThanOrEqual(Math.floor(words(19).length * 1.05));
    expect(out.replace('\r\n', ' ')).toBe(words(37));
  });

  it('aggiunge righe se non ci sta, senza toccare gli altri paragrafi', () => {
    const out = rewrap('abcd abcd\n\nabcd abcd', `${words(2)}\n\n${words(6)}`);
    expect(out).toBe(`${words(2)}\n\n${words(2)}\n${words(2)}\n${words(2)}`);
  });

  it('senza a capo nell’originale, o se ci sta già, non cambia niente', () => {
    expect(rewrap('abcd', words(30))).toBe(words(30));
    expect(rewrap(`${words(5)}\n${words(5)}`, `${words(5)}\n${words(4)}`)).toBe(`${words(5)}\n${words(4)}`);
  });
});
