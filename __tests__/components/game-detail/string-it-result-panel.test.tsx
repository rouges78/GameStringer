import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/i18n', () => ({
  useTranslation: () => ({
    t: (k: string) =>
      k === 'stringItResult.thresholdShort' ? 'short {written}/{extracted} {pct}%'
        : k === 'stringItResult.thresholdHolds' ? 'holds {written}/{extracted} {pct}%'
          : k,
    language: 'it',
  }),
}));
vi.mock('@/lib/string-it/restore', () => ({
  probeStringItRestore: () => Promise.resolve({ restorable: [], manual: [] }),
  restoreStringIt: vi.fn(),
  steamAppState: () => Promise.resolve(null),
  steamValidation: vi.fn(),
}));

import { StringItResultPanel } from '@/components/game-detail/string-it-result-panel';
import type { RunCounts } from '@/lib/string-it/run-log';

const run = (counts?: RunCounts) => ({
  startedAt: 1, entries: [{ level: 'info' as const, message: 'x', at: 1 }], ...(counts ? { counts } : {}),
});

describe('StringItResultPanel: barra della soglia', () => {
  it('sotto il 95% dice quanto manca, con la tacca d\'oro', () => {
    render(<StringItResultPanel lastRun={run({ extracted: 6121, written: 2946 })} gamePath="g" busy={false} onEntry={() => {}} />);
    const meter = screen.getByRole('meter');
    expect(meter.getAttribute('aria-valuenow')).toBe('48');
    expect(screen.getByText(/^short /).textContent).toMatch(/2.?946\/6.?121 48%/);
    expect(meter.querySelectorAll('.ring-gold')).toHaveLength(1);
  });

  it('al 95% regge', () => {
    render(<StringItResultPanel lastRun={run({ extracted: 1000, written: 960 })} gamePath="g" busy={false} onEntry={() => {}} />);
    expect(screen.getByText(/^holds /)).toBeTruthy();
  });

  it('senza conteggi niente barra', () => {
    render(<StringItResultPanel lastRun={run()} gamePath="g" busy={false} onEntry={() => {}} />);
    expect(screen.queryByRole('meter')).toBeNull();
  });

  it('mostra le invariate e colora le mancanti per causa', () => {
    render(<StringItResultPanel lastRun={run({ extracted: 1000, written: 800, unchanged: 100, byCause: { tags: 30, incomplete: 10 } })} gamePath="g" busy={false} onEntry={() => {}} />);
    const meter = screen.getByRole('meter');
    expect(meter.querySelectorAll('[data-tick="tags"]')).toHaveLength(3);
    expect(meter.querySelectorAll('[data-tick="incomplete"]')).toHaveLength(1);
    expect(screen.getByText('stringItResult.unchanged')).toBeTruthy();
    expect(screen.getByText('stringItResult.cause.tags')).toBeTruthy();
  });
});
