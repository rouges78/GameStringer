import { describe, it, expect } from 'vitest';
import { mergeGameLanguages, hasTargetLanguage, parseStoreLanguages, resolveLanguagePresence } from '@/components/game-detail/target-language';

/**
 * La regola dietro l'etichetta «Italiano: già presente» della scheda gioco.
 * Dal 16/11/2026 la usa anche String it!, per avvisare prima di partire:
 * etichetta e avviso devono rispondere allo stesso modo, quindi la regola
 * sta in un posto solo.
 */
describe('mergeGameLanguages', () => {
  it('unisce file e store senza ripetere la stessa lingua', () => {
    expect(mergeGameLanguages(['English', 'Italian'], ['english', 'French'])).toEqual(['English', 'Italian', 'French']);
  });

  it('senza lingue dà una lista vuota', () => {
    expect(mergeGameLanguages([], [])).toEqual([]);
  });
});

describe('hasTargetLanguage', () => {
  it('trova la lingua di destinazione tra quelle del gioco', () => {
    expect(hasTargetLanguage(['English', 'Italian'], 'it')).toBe(true);
  });

  it('non la trova se il gioco non ce l\'ha', () => {
    expect(hasTargetLanguage(['English', 'Japanese'], 'it')).toBe(false);
  });

  it('non scambia lo spagnolo latinoamericano per italiano', () => {
    // Il caso M.O.L.E dell'11/08/2026: bandiere simili, lingue diverse.
    expect(hasTargetLanguage(['English', 'Spanish - Latin America'], 'it')).toBe(false);
  });

  it('conta le tabelle di localizzazione Unity, che la scansione dei file non vede', () => {
    expect(hasTargetLanguage(['English'], 'it', ['en', 'it'])).toBe(true);
    expect(hasTargetLanguage(['English'], 'it-IT', ['it'])).toBe(true);
    expect(hasTargetLanguage(['English'], 'it', ['en', 'fr'])).toBe(false);
  });
});

describe('parseStoreLanguages', () => {
  it('legge il testo di Steam senza tag né asterischi', () => {
    expect(parseStoreLanguages('English<strong>*</strong>, French, Italian')).toEqual(['English', 'French', 'Italian']);
  });

  it('dà null se lo store non elenca lingue', () => {
    expect(parseStoreLanguages(undefined)).toBeNull();
    expect(parseStoreLanguages('')).toBeNull();
  });
});

describe('resolveLanguagePresence (UI-04)', () => {
  it('Lost Host Demo: lo store dice no, i file dicono sì, e la risposta dice entrambe', () => {
    const files = ['English', 'French', 'German', 'Italian', 'Japanese', 'Korean', 'Polish', 'Portuguese', 'Russian', 'Spanish', 'Turkish', 'Ukrainian', 'Chinese', 'Czech'];
    expect(resolveLanguagePresence('it', { store: ['English'], files })).toEqual({
      present: true, store: false, files: true, fileLanguages: 14,
    });
  });

  it('senza file letti la fonte file è sconosciuta, non «no»', () => {
    expect(resolveLanguagePresence('it', { store: ['English', 'French'] })).toEqual({
      present: false, store: false, files: null, fileLanguages: 0,
    });
  });

  it('senza lingue nello store la fonte store è sconosciuta', () => {
    expect(resolveLanguagePresence('it', { store: [], files: ['Italian'] })).toMatchObject({ present: true, store: null, files: true });
  });

  it('le tabelle Unity contano come file, senza contare due volte la stessa lingua', () => {
    expect(resolveLanguagePresence('it', { store: null, files: ['English'], unityLocLanguages: ['en', 'it'] })).toEqual({
      present: true, store: null, files: true, fileLanguages: 2,
    });
  });
});
