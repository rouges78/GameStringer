import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@/lib/tauri-api', () => ({ invoke }));
vi.mock('@/lib/i18n', () => ({ useTranslation: () => ({ t: (k: string) => k, language: 'it' }) }));

import { StringItRejectsTable } from '@/components/game-detail/string-it-rejects-table';

const line = (key: string, source: string) => ({ key, source, raw: source, rule: 'untranslated' as const, rows: 2, lang: 'it' });

describe('StringItRejectsTable (UI-11)', () => {
  it('edits the selected line from the keyboard, keeping the checkpoint, and retries with R', async () => {
    const saved: Record<string, unknown>[] = [];
    invoke.mockImplementation(async (cmd: string, args: { strings?: Record<string, unknown>[] }) => {
      if (cmd === 'load_hendrix_translations') return [{ id: '1', original: 'Hi', translated: 'Ciao', context: '' }];
      if (cmd === 'save_hendrix_translations') saved.push(...args.strings!);
    });
    const onRetry = vi.fn();
    render(<StringItRejectsTable lines={[line('5', 'Open the door'), line('9', 'Close the door')]}
      title="x" gamePath="C:/g" onClose={() => {}} onRetry={onRetry} />);

    const table = screen.getByRole('table');
    fireEvent.keyDown(table, { key: 'j' });
    fireEvent.keyDown(table, { key: 'e' });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Chiudi la porta' } });
    fireEvent.click(screen.getByText('stringItRejects.save'));

    await waitFor(() => expect(screen.getByText('Chiudi la porta')).toBeTruthy());
    expect(saved.map(r => r.id)).toEqual(['1', 'edit:9']);
    expect(saved[1]).toMatchObject({ original: 'Close the door', translated: 'Chiudi la porta' });

    fireEvent.keyDown(table, { key: 'r' });
    expect(onRetry).toHaveBeenCalled();
  });
});
