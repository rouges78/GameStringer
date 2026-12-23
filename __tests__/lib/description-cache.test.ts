import { describe, it, expect } from 'vitest';
import { loadDescription, saveDescription, pauseDescriptions, descriptionsPaused } from '@/lib/description-cache';

describe('descrizioni tradotte', () => {
  it('dopo un rifiuto aspetta dieci minuti', () => {
    pauseDescriptions(1_000_000);
    expect(descriptionsPaused(1_000_000 + 60_000)).toBe(true);
    expect(descriptionsPaused(1_000_000 + 11 * 60_000)).toBe(false);
  });

  it('ritrova solo lo stesso testo nella stessa lingua', () => {
    localStorage.clear();
    saveDescription('A story.', 'it', 'Una storia.');
    expect(loadDescription('A story.', 'it')).toBe('Una storia.');
    expect(loadDescription('A story.', 'fr')).toBeNull();
    expect(loadDescription('A story!', 'it')).toBeNull();
  });
});
