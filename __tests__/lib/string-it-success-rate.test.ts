import { describe, it, expect } from 'vitest';
import { titleSuccessRate } from '@/lib/string-it/run-state';

const resumed = { translated: 82989, total: 83534, attempted: 473, accepted: 118 };

describe('titleSuccessRate', () => {
  it('measures the whole script when the run tried everything left', () => {
    expect(titleSuccessRate(resumed, false)).toBe(99);
  });

  it('measures only the tried lines for a test batch or a stopped run', () => {
    expect(titleSuccessRate(resumed, true)).toBe(25);
    expect(titleSuccessRate({ translated: 149, total: 83489, attempted: 149, accepted: 149 }, true)).toBe(100);
    expect(titleSuccessRate({ translated: 0, total: 0, attempted: 0, accepted: 0 }, true)).toBe(0);
  });
});
