import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/i18n', () => ({
  useTranslation: () => ({ t: (k: string) => k, language: 'en' }),
}));

import { GenericCredentialsModal } from '@/components/modals/generic-credentials-modal';

// Per GOG, EA, Rockstar, Ubisoft, Battle.net, Amazon ed Epic il login non viene
// verificato da nessun server: la finestra chiede solo l'email.
describe('GenericCredentialsModal', () => {
  it('has no password field and explains why', () => {
    render(<GenericCredentialsModal isOpen onClose={vi.fn()} onSubmit={vi.fn()} provider="gog" />);

    expect(document.querySelector('input[type="password"]')).toBeNull();
    expect(screen.getByText('genericCredentialsModalComp.noPasswordNeeded')).toBeTruthy();
  });

  it('submits the email alone once it is filled in', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<GenericCredentialsModal isOpen onClose={vi.fn()} onSubmit={onSubmit} provider="origin" />);

    const connect = screen.getByRole('button', { name: /connect account/i });
    expect((connect as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByLabelText('genericCredentialsModalComp.email'), {
      target: { value: '  player@example.com  ' },
    });
    expect((connect as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(connect);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('player@example.com'));
    expect(onSubmit.mock.calls[0]).toHaveLength(1);
  });
});
