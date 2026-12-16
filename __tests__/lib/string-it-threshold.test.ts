import { describe, it, expect } from 'vitest';
import { thresholdBar, TICKS } from '@/lib/string-it/threshold';

describe('thresholdBar', () => {
  it('niente barra senza stringhe estratte', () => {
    expect(thresholdBar(undefined)).toBeNull();
    expect(thresholdBar({ extracted: 0, written: 0 })).toBeNull();
  });

  it('DELTARUNE 16/11: 2.946 su 6.121 non regge', () => {
    const b = thresholdBar({ extracted: 6121, written: 2946 })!;
    expect(b.holds).toBe(false);
    expect(b.filled).toBe(9);
    expect(b.goldTick).toBe(18);
  });

  it('94,9% non riempie la tacca d\'oro, 95% sì', () => {
    expect(thresholdBar({ extracted: 1000, written: 949 })!).toMatchObject({ holds: false, filled: 18 });
    expect(thresholdBar({ extracted: 1000, written: 950 })!).toMatchObject({ holds: true, filled: 19 });
  });

  it('scritte oltre le estratte non superano la barra', () => {
    expect(thresholdBar({ extracted: 10, written: 12 })!).toMatchObject({ ratio: 1, filled: TICKS, holds: true });
  });
});
