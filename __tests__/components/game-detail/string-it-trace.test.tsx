import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const { runTrace } = vi.hoisted(() => ({ runTrace: vi.fn() }));
vi.mock('@/lib/tauri-api', () => ({ invoke: vi.fn() }));
vi.mock('@/lib/confirm-dialog', () => ({ confirmDialog: async () => true }));
vi.mock('@/lib/string-it/trace-run', async original => ({ ...(await original<object>()), runTrace }));
vi.mock('@/lib/i18n', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));

import { StringItTrace } from '@/components/game-detail/string-it-trace';
import { applyTrace, loadTrace } from '@/lib/string-it/trace-order';
import type { TranslationPlan } from '@/lib/string-it/plan';

const plan = {
  engine: 'Unreal Engine', engine_source: 'files', confidence: 100, anti_cheat: null, unity_loc_tables: 0, unity_loc_languages: [],
  methods: [{ id: 'unreal-locres', kind: 'static', automatic: true, route: null, blocked_by: null }],
} as TranslationPlan;
const show = (p: TranslationPlan, onVerdict = vi.fn()) => {
  render(<StringItTrace plan={p} gamePath="g" gameKey="k" appId={1} targetLang="it" busy={false}
    onActive={() => {}} onEntry={() => {}} onVerdict={onVerdict} />);
  return onVerdict;
};

beforeEach(() => localStorage.clear());

it('salva l’esito della prova e chiede di riordinare il piano', async () => {
  runTrace.mockResolvedValue({ status: 'read', method: 'unreal-locres', hits: [], screens: 5 });
  const onVerdict = show(plan);
  expect(screen.queryByText('stringItTrace.ignore')).toBeNull();
  fireEvent.click(screen.getByText('stringItTrace.button'));
  await waitFor(() => expect(onVerdict).toHaveBeenCalledTimes(1));
  expect(loadTrace('k')).toEqual({ 'unreal-locres': 'not-seen' });
});

it('con lo schermo illeggibile non cambia niente', async () => {
  runTrace.mockResolvedValue({ status: 'read', method: 'unreal-locres', hits: [], screens: 0 });
  const onVerdict = show(plan);
  fireEvent.click(screen.getByText('stringItTrace.button'));
  await waitFor(() => expect(screen.getByText('stringItTrace.button')).not.toBeDisabled());
  expect(onVerdict).not.toHaveBeenCalled();
  expect(loadTrace('k')).toEqual({});
});

it('l’esito si può ignorare', () => {
  localStorage.setItem('gs.stringit.trace.k', '{"unreal-locres":"not-seen"}');
  const onVerdict = show(applyTrace(plan, loadTrace('k')));
  fireEvent.click(screen.getByText('stringItTrace.ignore'));
  expect(loadTrace('k')).toEqual({});
  expect(onVerdict).toHaveBeenCalledTimes(1);
});
