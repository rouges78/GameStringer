import { describe, it, expect } from 'vitest';
import { loadDescription, saveDescription } from '@/lib/description-cache';

describe('descrizioni tradotte', () => {
  it('ritrova solo lo stesso testo nella stessa lingua', () => {
    localStorage.clear();
    saveDescription('A story.', 'it', 'Una storia.');
    expect(loadDescription('A story.', 'it')).toBe('Una storia.');
    expect(loadDescription('A story.', 'fr')).toBeNull();
    expect(loadDescription('A story!', 'it')).toBeNull();
  });
});
