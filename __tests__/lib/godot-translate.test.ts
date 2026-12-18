import { describe, it, expect } from 'vitest';
import { acceptGodotTranslation, hasWordsToTranslate, isLikelyName, maskTags, unmaskTags } from '@/lib/godot-translate';

describe('acceptGodotTranslation', () => {
  it('keeps BBCode tags, printf placeholders and {variables}', () => {
    expect(acceptGodotTranslation('Hello [b]%s[/b]', 'Ciao [b]%s[/b]')).toBe('Ciao [b]%s[/b]');
    expect(acceptGodotTranslation('You have {count} keys', 'Hai {count} chiavi')).toBe('Hai {count} chiavi');
  });
  it('rejects a translation that loses or changes them', () => {
    expect(acceptGodotTranslation('Hello [b]%s[/b]', 'Ciao %s')).toBeNull();
    expect(acceptGodotTranslation('Person %s', 'Persona')).toBeNull();
    expect(acceptGodotTranslation('Open [color=red]door[/color]', 'Apri [colore=rosso]porta[/colore]')).toBeNull();
  });
  it('rejects empty output', () => {
    expect(acceptGodotTranslation('Hello', '')).toBeNull();
  });
});

describe('Galley House helpers', () => {
  it('finds nothing to translate in codes and counters', () => {
    expect(hasWordsToTranslate('KI')).toBe(false);
    expect(hasWordsToTranslate('[leaves]7[/leaves]')).toBe(false);
    expect(hasWordsToTranslate('[i]Badger[/i], one of the photos')).toBe(true);
  });
  it('recognises short proper names, not sentences', () => {
    expect(isLikelyName('Pippa Smith')).toBe(true);
    expect(isLikelyName("Rupert O'Hara")).toBe(true);
    expect(isLikelyName('Martha?')).toBe(true);
    expect(isLikelyName('Eddie!')).toBe(true);
    expect(isLikelyName('@Reya_Beckon [Standard User]')).toBe(true);
    expect(isLikelyName('Open the door')).toBe(false);
    expect(isLikelyName('where are you?')).toBe(false);
    expect(isLikelyName('The Notes Are Here Today')).toBe(false);
  });
  it('masks tags and puts them back, refusing lost or duplicated markers', () => {
    const { masked, tags } = maskTags('[indent]Death by gunshot.[/indent] %s');
    expect(masked).toBe('<0>Death by gunshot.<1> <2>');
    expect(unmaskTags('<0>Morte da arma da fuoco.<1> <2>', tags)).toBe('[indent]Morte da arma da fuoco.[/indent] %s');
    expect(unmaskTags('<0>Morte.<1>', tags)).toBeNull();
    expect(unmaskTags('<0>Morte.<0> <2>', tags)).toBeNull();
  });
});
