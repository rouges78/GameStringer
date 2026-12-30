import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { ProgressProvider, useProgress } from '@/components/progress/progress-provider';

vi.mock('@/lib/progress-persistence', () => ({
  progressPersistence: { loadOperations: () => new Map(), saveOperations: vi.fn(), saveEvent: vi.fn(), cleanupEvents: vi.fn() },
}));

describe('tempo rimanente', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const start = () => {
    const { result } = renderHook(() => useProgress(), { wrapper: ProgressProvider });
    act(() => result.current.startOperation('op', { title: 'x' }));
    return {
      update: (p: number) => act(() => result.current.updateProgress('op', p)),
      minutes: () => {
        const end = result.current.getOperation('op')?.estimatedEndTime;
        return end && (end.getTime() - Date.now()) / 60_000;
      },
    };
  };

  it('una corsa ripresa non conta il lavoro già salvato (Scarlet Hollow, 30/12/2026)', () => {
    const op = start();
    vi.advanceTimersByTime(8_000);
    op.update((59_751 / 83_534) * 100);
    expect(op.minutes()).toBeUndefined();
    vi.advanceTimersByTime(60_000);
    op.update((60_302 / 83_534) * 100);
    expect(op.minutes()).toBeCloseTo((83_534 - 60_302) / 551, 1);
  });

  it('una corsa da zero stima dal ritmo misurato', () => {
    const op = start();
    op.update(0);
    vi.advanceTimersByTime(30_000);
    op.update(10);
    vi.advanceTimersByTime(60_000);
    op.update(20);
    expect(op.minutes()).toBeCloseTo(8, 1);
  });
});
