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

describe('rewrap con la larghezza del riquadro', () => {
  const orig = 'What?\r\nNo.';

  it('non spezza in troppe righe un originale corto', () => {
    expect(rewrap(orig, 'Che cosa hai detto? Assolutamente no.', 62)).toBe('Che cosa hai detto? Assolutamente no.');
  });

  it('va a capo entro il riquadro, con gli a capo dell\'originale', () => {
    const long = 'uno due tre quattro cinque sei sette otto nove dieci undici dodici tredici quattordici';
    const out = rewrap(orig, long, 62);
    expect(out.split('\r\n').length).toBe(2);
    expect(out.split('\r\n').every(l => l.length <= 62)).toBe(true);
    expect(rewrap(orig, out, 62)).toBe(out);
  });

  it('i codici di controllo non occupano spazio', () => {
    const t = '\\C[3]' + 'a'.repeat(60) + '\\C[0]';
    expect(rewrap(orig, `${t} b`, 62)).toBe(`${t} b`);
    expect(rewrap(orig, `${t} bb`, 62)).toBe(`${t}\r\nbb`);
  });
});
