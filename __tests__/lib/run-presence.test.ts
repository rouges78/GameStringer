import { describe, it, expect, vi, beforeEach } from 'vitest';

const invoke = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

import { withRunPresence, reportRunProgress, showRunFailed } from '@/lib/run-presence';

const flush = () => new Promise(r => setTimeout(r, 50));

describe('run presence', () => {
  beforeEach(() => invoke.mockClear());

  it('rilascia anche se la corsa fallisce', async () => {
    await expect(withRunPresence(() => Promise.reject(new Error('x')))).rejects.toThrow('x');
    await flush();
    expect(invoke).toHaveBeenLastCalledWith('run_presence', { active: false, percent: null });
  });

  it('passa la percentuale e rilascia solo dopo l\'ultima corsa', async () => {
    let end!: () => void;
    const first = withRunPresence(() => new Promise<void>(r => { end = r; }));
    await withRunPresence(async () => { reportRunProgress('50/200'); });
    await flush();
    expect(invoke).toHaveBeenCalledWith('run_presence', { active: true, percent: 25 });
    expect(invoke).not.toHaveBeenCalledWith('run_presence', { active: false, percent: null });
    end();
    await first;
    await flush();
    expect(invoke).toHaveBeenLastCalledWith('run_presence', { active: false, percent: null });
  });

  it('dopo un errore la barra è rossa finché non si torna alla finestra', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    showRunFailed();
    await flush();
    expect(invoke).toHaveBeenLastCalledWith('run_presence', { active: false, percent: null, failed: true });
    window.dispatchEvent(new Event('focus'));
    await flush();
    expect(invoke).toHaveBeenLastCalledWith('run_presence', { active: false, percent: null });
    invoke.mockClear();
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    showRunFailed();
    await flush();
    expect(invoke).not.toHaveBeenCalled();
  });
});
