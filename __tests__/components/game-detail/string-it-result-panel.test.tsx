import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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
const restore = vi.hoisted(() => ({
  probe: vi.fn(() => Promise.resolve({ restorable: [] as { method: string; detail: string }[], manual: [] })),
  restore: vi.fn(),
  compare: vi.fn(),
}));
vi.mock('@/lib/string-it/restore', () => ({
  probeStringItRestore: restore.probe,
  restoreStringIt: restore.restore,
  compareGameFolder: restore.compare,
  steamAppState: () => Promise.resolve(null),
  steamValidation: vi.fn(),
}));
vi.mock('@/lib/confirm-dialog', () => ({ confirmDialog: () => Promise.resolve(true) }));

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

describe('StringItResultPanel: ripristino e foto della cartella (AR-04)', () => {
  const restoreOnce = async (diff: unknown) => {
    restore.probe.mockResolvedValueOnce({ restorable: [{ method: 'unreal', detail: 'pak' }], manual: [] });
    restore.restore.mockResolvedValueOnce({ restored: [{ method: 'unreal', detail: 'pak' }], skipped: [], errors: [] });
    restore.compare.mockResolvedValueOnce(diff);
    const onEntry = vi.fn();
    render(<StringItResultPanel lastRun={run()} gamePath="g" gameKey="steam_1" busy={false} onEntry={onEntry} />);
    fireEvent.click(await screen.findByText('stringItResult.restore'));
    await waitFor(() => expect(restore.compare).toHaveBeenCalledWith('steam_1', 'g'));
    return onEntry;
  };

  it('dice che la cartella è tornata come nella foto', async () => {
    const onEntry = await restoreOnce({ takenAt: 1, files: 3, added: 0, removed: 0, changed: 0, examples: [] });
    await waitFor(() => expect(onEntry).toHaveBeenCalledWith(expect.objectContaining({ level: 'success', message: 'stringItResult.folderSame' })));
  });

  it('avvisa se la cartella è diversa, con i percorsi', async () => {
    const onEntry = await restoreOnce({ takenAt: 1, files: 3, added: 1, removed: 0, changed: 0, examples: ['+ a_P.pak'] });
    await waitFor(() => expect(onEntry).toHaveBeenCalledWith(expect.objectContaining({ level: 'warning', description: '+ a_P.pak' })));
  });
});

describe('StringItResultPanel: campione prima/dopo (UI-05)', () => {
  it('apre la tabella e segna in rosso la riga con il segnaposto perso', async () => {
    const lastRun = { ...run(), sample: [
      { key: 'a', source: 'Hello {0}', target: 'Ciao' },
      { key: 'b', source: 'Door', target: 'Porta' },
    ] };
    render(<StringItResultPanel lastRun={lastRun} busy={false} onEntry={() => {}} />);
    fireEvent.click(screen.getByText('stringItSample.open'));
    await waitFor(() => expect(screen.getByText('stringItSample.flag.placeholders')).toBeTruthy());
    expect(screen.getByText('Porta')).toBeTruthy();
    expect(screen.getAllByText('stringItSample.flag.placeholders')).toHaveLength(1);
  });

  it('senza campione niente pulsante', () => {
    render(<StringItResultPanel lastRun={run()} gamePath="g" busy={false} onEntry={() => {}} />);
    expect(screen.queryByText('stringItSample.open')).toBeNull();
  });
});

describe('StringItResultPanel: richiesta di un contributo', () => {
  const inGame = () => restore.probe.mockResolvedValueOnce({ restorable: [{ method: 'unreal', detail: 'pak' }], manual: [] });
  const show = (written: number) =>
    render(<StringItResultPanel lastRun={run({ extracted: 1000, written })} gamePath="g" busy={false} onEntry={() => {}} />);

  it('chiede una volta sola, dopo un successo, e «Non ora» la toglie', async () => {
    localStorage.clear();
    inGame();
    const first = show(960);
    fireEvent.click(await screen.findByText('stringItResult.supportLater'));
    expect(screen.queryByText('stringItResult.supportButton')).toBeNull();
    first.unmount();
    inGame();
    show(960);
    await screen.findByText('stringItResult.restore');
    expect(screen.queryByText('stringItResult.supportButton')).toBeNull();
  });

  it('sotto soglia non chiede', async () => {
    localStorage.clear();
    inGame();
    show(500);
    await screen.findByText('stringItResult.restore');
    expect(screen.queryByText('stringItResult.supportButton')).toBeNull();
  });
});
