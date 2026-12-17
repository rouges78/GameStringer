import { beforeEach, describe, expect, it, vi } from 'vitest';

const tauri = vi.hoisted(() => ({ isTauri: vi.fn(() => false), invoke: vi.fn() }));
vi.mock('@/lib/tauri-api', () => tauri);

import { appendEntry, linkAction, loadLatestRunResult, loadRunResult, recordingToast, saveRunResult, summarizePlan, type RunLogEntry } from '@/lib/string-it/run-log';
import type { TranslationPlan } from '@/lib/string-it/plan';

function fakeToast() {
  const base = Object.assign(vi.fn(() => 'plain'), {
    success: vi.fn(() => 's'),
    error: vi.fn(() => 'e'),
    info: vi.fn(() => 'i'),
    warning: vi.fn(() => 'w'),
    loading: vi.fn(() => 'l'),
    dismiss: vi.fn(),
  });
  return base;
}

describe('recordingToast', () => {
  it('mostra il toast e registra gli esiti, non i loading', () => {
    const base = fakeToast();
    const seen: RunLogEntry[] = [];
    const t = recordingToast(base, e => seen.push(e));

    expect(t.success('Fatto', { description: '291 testi' })).toBe('s');
    t.error('Fallito');
    t.loading('Sto lavorando');
    t('Messaggio neutro');

    expect(base.success).toHaveBeenCalledWith('Fatto', { description: '291 testi' });
    expect(base.loading).toHaveBeenCalled();
    expect(base).toHaveBeenCalledWith('Messaggio neutro', undefined);
    expect(seen.map(e => [e.level, e.message, e.description])).toEqual([
      ['success', 'Fatto', '291 testi'],
      ['error', 'Fallito', undefined],
      ['info', 'Messaggio neutro', undefined],
    ]);
  });

  it('ignora i messaggi che non sono testo', () => {
    const seen: RunLogEntry[] = [];
    const t = recordingToast(fakeToast(), e => seen.push(e));
    t.info({ jsx: true } as unknown as string);
    expect(seen).toHaveLength(0);
  });
});

describe('persistenza esito', () => {
  beforeEach(() => localStorage.clear());

  it('salva e rilegge per gioco, tenendo al massimo 40 voci', () => {
    let run = { startedAt: 1, entries: [] as RunLogEntry[] };
    for (let i = 0; i < 45; i++) run = appendEntry(run, { level: 'info', message: `m${i}`, at: i });
    saveRunResult('game-1', run);

    const back = loadRunResult('game-1');
    expect(back?.entries).toHaveLength(40);
    expect(back?.entries[0].message).toBe('m5');
    expect(loadRunResult('game-2')).toBeNull();
  });

  it('un valore rovinato in localStorage non rompe la scheda', () => {
    localStorage.setItem('gs.stringit.lastRun.x', '{non json');
    expect(loadRunResult('x')).toBeNull();
  });
});

describe('linkAction', () => {
  it('navigates on click and leaves the link in the run entry', () => {
    const seen: RunLogEntry[] = [];
    const t = recordingToast(fakeToast(), e => seen.push(e));
    const go = vi.fn();
    const action = linkAction('Apri OCR', '/ocr-translator?src=en', go);
    t.info('Metodo successivo: OCR a schermo', { action });
    action.onClick();
    expect(go).toHaveBeenCalledWith('/ocr-translator?src=en');
    expect(seen[0].link).toEqual({ label: 'Apri OCR', href: '/ocr-translator?src=en' });
  });

  it('records no link for a plain onClick action', () => {
    const seen: RunLogEntry[] = [];
    const t = recordingToast(fakeToast(), e => seen.push(e));
    t.error('x', { action: { label: 'Riprova', onClick: () => {} } });
    expect(seen[0].link).toBeUndefined();
  });
});

describe('referto su disco', () => {
  beforeEach(() => {
    localStorage.clear();
    tauri.isTauri.mockReturnValue(true);
    tauri.invoke.mockReset();
  });

  it('ogni salvataggio va anche su disco', () => {
    tauri.invoke.mockResolvedValue('path');
    const run = { startedAt: 5, entries: [] };
    saveRunResult('g', run);
    expect(tauri.invoke).toHaveBeenCalledWith('save_run_report', { gameKey: 'g', report: run });
    expect(loadRunResult('g')).toEqual(run);
  });

  it('il disco vince se localStorage è vuoto o più vecchio', async () => {
    const disk = { startedAt: 10, entries: [{ level: 'info', message: 'dal disco', at: 10 }] };
    tauri.invoke.mockResolvedValue(disk);
    expect(await loadLatestRunResult('g')).toEqual(disk);

    localStorage.setItem('gs.stringit.lastRun.g', JSON.stringify({ startedAt: 20, entries: [] }));
    expect((await loadLatestRunResult('g'))?.startedAt).toBe(20);
  });

  it('senza comando o fuori da Tauri vale la copia locale', async () => {
    localStorage.setItem('gs.stringit.lastRun.g', JSON.stringify({ startedAt: 1, entries: [] }));
    tauri.invoke.mockRejectedValue(new Error('no'));
    expect((await loadLatestRunResult('g'))?.startedAt).toBe(1);

    tauri.isTauri.mockReturnValue(false);
    expect((await loadLatestRunResult('g'))?.startedAt).toBe(1);
    expect(tauri.invoke).toHaveBeenCalledTimes(1);
  });
});

describe('summarizePlan', () => {
  it('keeps engine, confidence and method order, marking blocked ones', () => {
    const plan = {
      engine: 'Unreal', engine_source: 'files', confidence: 90, anti_cheat: null,
      unity_loc_tables: 0, unity_loc_languages: [],
      methods: [
        { id: 'unreal-language-table', kind: 'file', automatic: true, route: null, blocked_by: null },
        { id: 'runtime-hook', kind: 'runtime', automatic: true, route: null, blocked_by: 'anti-cheat:EasyAntiCheat' },
      ],
    } as unknown as TranslationPlan;
    expect(summarizePlan(plan)).toEqual({
      engine: 'Unreal',
      confidence: 90,
      methods: ['unreal-language-table', 'runtime-hook (bloccato: anti-cheat:EasyAntiCheat)'],
    });
  });
});
