import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: { id: 'u1' } as { id: string } | null,
  error: null as { message: string } | null,
  inserts: [] as Array<{ table: string; row: Record<string, unknown> }>,
  success: vi.fn(),
  failure: vi.fn(),
}));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: state.user }, error: null }),
      getSession: async () => ({ data: { session: state.user && { user: state.user } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    from: (table: string) => ({
      select: () => ({ eq: () => ({ single: async () => ({ data: state.user, error: null }) }) }),
      insert: async (row: Record<string, unknown>) => { state.inserts.push({ table, row }); return { error: state.error }; },
    }),
  }),
}));
vi.mock('sonner', () => ({ toast: { success: state.success, error: state.failure } }));
vi.mock('@/lib/i18n', () => ({ useTranslation: () => ({ t: (k: string) => k, language: 'it' }) }));

import { ReportDialog } from '@/components/community/report-dialog';

const onOpenChange = vi.fn();
function send(kind: 'pack' | 'thread') {
  render(<ReportDialog target={{ kind, id: 'x1' }} open onOpenChange={onOpenChange} />);
  const button = screen.getByText('reportDialog.send').closest('button')!;
  expect(button.disabled).toBe(true);
  fireEvent.change(screen.getByPlaceholderText('reportDialog.placeholder'), { target: { value: 'contiene il testo originale' } });
  fireEvent.click(button);
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  Object.assign(state, { user: { id: 'u1' }, error: null, inserts: [] });
});

describe('segnalazione', () => {
  it('una patch finisce in pack_reports col profilo di chi segnala', async () => {
    send('pack');
    await waitFor(() => expect(state.success).toHaveBeenCalledWith('reportDialog.sent'));
    expect(state.inserts).toEqual([{ table: 'pack_reports', row: { pack_id: 'x1', reporter_id: 'u1', reason: 'contiene il testo originale' } }]);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('una discussione finisce in feedback', async () => {
    send('thread');
    await waitFor(() => expect(state.success).toHaveBeenCalled());
    expect(state.inserts[0].table).toBe('feedback');
  });

  it('se il server rifiuta non dice «inviata»', async () => {
    state.error = { message: 'no' };
    send('thread');
    await waitFor(() => expect(state.failure).toHaveBeenCalledWith('reportDialog.failed'));
    expect(state.success).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('due segnalazioni ravvicinate: dice di aspettare', async () => {
    send('pack');
    await waitFor(() => expect(state.success).toHaveBeenCalled());
    cleanup();
    send('pack');
    await waitFor(() => expect(state.failure).toHaveBeenCalledWith('reportDialog.throttled'));
    expect(state.inserts).toHaveLength(1);
  });

  it('senza profilo non scrive e indica cosa fare', async () => {
    state.user = null;
    send('pack');
    await waitFor(() => expect(state.failure).toHaveBeenCalledWith('reportDialog.loginRequired'));
    expect(state.inserts).toEqual([]);
  });
});
