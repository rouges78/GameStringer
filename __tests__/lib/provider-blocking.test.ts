import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { blockProvider, isProviderBlocked, clearProviderFailures, resetProviderBlocks } from '@/lib/translation/provider-blocking';

const MIN = 60_000;

describe('pause dei provider', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetProviderBlocks();
  });
  afterEach(() => vi.useRealTimers());

  it('fallimenti di fila: la pausa sale da 5 a 15 minuti', () => {
    blockProvider('ollama', false);
    vi.advanceTimersByTime(5 * MIN + 1);
    expect(isProviderBlocked('ollama')).toBe(false);

    blockProvider('ollama', false);
    vi.advanceTimersByTime(5 * MIN + 1);
    expect(isProviderBlocked('ollama')).toBe(true);
  });

  it('una traduzione riuscita in mezzo riporta la pausa a 5 minuti', () => {
    blockProvider('ollama', false);
    vi.advanceTimersByTime(5 * MIN + 1);
    expect(isProviderBlocked('ollama')).toBe(false);
    clearProviderFailures('ollama');

    blockProvider('ollama', false);
    vi.advanceTimersByTime(5 * MIN + 1);
    expect(isProviderBlocked('ollama')).toBe(false);
  });
});
