import { describe, it, expect } from 'vitest';
import { acceptGodotTranslation } from '@/lib/godot-translate';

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
