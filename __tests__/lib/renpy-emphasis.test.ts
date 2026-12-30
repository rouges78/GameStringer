import { describe, it, expect, vi } from 'vitest';
import { foldEmphasis, recoverEmphasis, sameCodesButStyle } from '@/lib/renpy-translate';

describe('enfasi Ren\'Py persa dal modello', () => {
  it('riduce i codici attorno a una parola a una coppia sola, e li rimette', () => {
    const f = foldEmphasis("I don't {b}{i}like{/i}{/b} it.")!;
    expect(f.text).toBe("I don't <b>like</b> it.");
    expect(f.unfold('Non mi <b>piace</b>.')).toBe('Non mi {b}{i}piace{/i}{/b}.');
  });

  it('niente da ridurre: solo variabili, altri codici, o <b> già nel testo', () => {
    expect(foldEmphasis('Hi [name].')).toBeNull();
    expect(foldEmphasis('{color=#fff}Hi{/color} you.')).toBeNull();
    expect(foldEmphasis('A <b>{i}x{/i}</b> b.')).toBeNull();
  });

  it('coppie diverse: si rimettono solo se ci sono tutte', () => {
    const f = foldEmphasis('{b}One{/b} and {i}two{/i}.')!;
    expect(f.unfold('<b>Uno</b> e <b>due</b>.')).toBe('{b}Uno{/b} e {i}due{/i}.');
    expect(f.unfold('Uno e <b>due</b>.')).toBe('Uno e due.');
  });

  it('si può perdere solo lo stile, mai una variabile o un altro codice', () => {
    expect(sameCodesButStyle('What do {b}you{/b} think?', 'Cosa ne pensi?')).toBe(true);
    expect(sameCodesButStyle('{b}[name]{/b}, run!', 'Corri!')).toBe(false);
    expect(sameCodesButStyle('{size=9}{b}a{/b}{/size}', 'a')).toBe(false);
    expect(sameCodesButStyle('{b}{i}a{/i}{/b}', '{b}a')).toBe(false);
    expect(sameCodesButStyle('Run away.', '{b}Scappa.{/b}')).toBe(false);
  });

  it('riprova solo le righe scartate e tiene la versione con l\'enfasi se torna', async () => {
    const again = vi.fn(async (texts: string[]) => texts.map(t => (t.includes('hell') ? 'Che <b>diavolo</b>?' : 'Cosa ne pensi?')));
    const out = await recoverEmphasis(
      ['Hello.', 'What the {b}hell{/b}?', 'What do {b}you{/b} think?', '{b}[x]{/b} no.'],
      ['Ciao.', 'Che diavolo?', 'Cosa ne pensi?', '[ERRORE] giù'],
      again,
    );
    expect(again).toHaveBeenCalledWith(['What the <b>hell</b>?', 'What do <b>you</b> think?'], [1, 2]);
    expect(out).toEqual(['Ciao.', 'Che {b}diavolo{/b}?', 'Cosa ne pensi?', '[ERRORE] giù']);
  });
});
