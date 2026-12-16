import { describe, expect, it } from 'vitest';

import { hintLanguage, slotLanguageLabel } from '@/lib/string-it/display-hint';

describe('display hint', () => {
  it('names a GameMaker slot in English and in its own script', () => {
    expect(slotLanguageLabel('ja')).toBe('Japanese / 日本語');
    expect(hintLanguage({ kind: 'language-slot', slot: 'ja' })).toBe('Japanese / 日本語');
  });

  it('keeps the Unity language as the game shows it', () => {
    expect(hintLanguage({ kind: 'select-language', language: 'Nederlands' })).toBe('Nederlands');
  });

  it('does not repeat a name that reads the same in both', () => {
    expect(slotLanguageLabel('en')).toBe('English');
  });

  it('falls back to the code when the browser cannot name it', () => {
    expect(slotLanguageLabel('not a code')).toBe('not a code');
  });
});
