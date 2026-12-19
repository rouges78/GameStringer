/**
 * Traduzioni da non scrivere nel gioco (DREAD FLATS, 10/12/2026): eco del
 * prompt, parole brevi diventate paragrafi, segnaposto inventati.
 */
import { describe, it, expect } from 'vitest';
import { isBrokenTranslation, rejectBrokenTranslations } from '@/lib/ai/placeholder-guard';

describe('isBrokenTranslation', () => {
  it('rifiuta l\'eco del prompt', () => {
    expect(isBrokenTranslation('Output', 'Regole:  \n– Questo testo proviene da un videogioco (menù).')).toBe(true);
    expect(isBrokenTranslation('Export as JSON', '```json\n{ "Rules": {} }\n```')).toBe(true);
    expect(isBrokenTranslation('@@ is deprecated', '```@@ è obsoleto```')).toBe(true);
  });

  it('rifiuta una parola breve diventata paragrafo', () => {
    expect(isBrokenTranslation('Translation', 'x'.repeat(200))).toBe(true);
  });

  it('rifiuta segnaposto che il sorgente non ha', () => {
    expect(isBrokenTranslation("'{Message}' failed", "'{Messaggio}' non riuscito {Message}")).toBe(true);
  });

  it('accetta traduzioni normali, anche con segnaposto riordinati', () => {
    expect(isBrokenTranslation('Use CTRL + L + Mouse to move the sun', 'Usa CTRL + L + mouse per spostare il sole')).toBe(false);
    expect(isBrokenTranslation('{0} of {1}', '{1}: {0}')).toBe(false);
    expect(isBrokenTranslation('Rules: no running', 'Regole: vietato correre')).toBe(false);
  });
});

describe('rejectBrokenTranslations', () => {
  it('rimette l\'originale solo dove la traduzione è rotta', () => {
    const r = rejectBrokenTranslations(['Kill', 'Output'], ['Uccidi', 'Regole: traduci solo il testo']);
    expect(r.translations).toEqual(['Uccidi', 'Output']);
    expect(r.rejected).toBe(1);
    expect(r.rejectedIndexes).toEqual([1]);
  });
});
