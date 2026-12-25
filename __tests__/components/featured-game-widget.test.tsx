import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const invoke = vi.fn();
const probe = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@/lib/string-it/restore', () => ({ probeStringItRestore: (path: string) => probe(path) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/i18n', () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t, language: 'it' }) };
});

import { FeaturedGameWidget } from '@/components/ui/featured-game-widget';

const GAMES = [
  { id: '1', title: 'Patched', install_path: 'D:/games/Patched', last_played: 2 },
  { id: '2', title: 'Untouched', install_path: 'D:/games/Untouched', last_played: 1 },
];

describe('FeaturedGameWidget', () => {
  beforeEach(() => {
    invoke.mockImplementation(async (cmd: string, args?: { appId?: number }) => {
      if (cmd === 'scan_steam_with_steamlocate') return GAMES;
      if (cmd === 'fetch_steam_game_details') {
        return { name: args?.appId === 1 ? 'Patched' : 'Untouched', supported_languages: 'English' };
      }
      if (cmd === 'get_all_cover_cache') return { '2': 'https://covers.example/untouched.jpg' };
      return [];
    });
    probe.mockImplementation(async (path: string) => ({
      restorable: path.endsWith('/Patched') ? [{ method: 'unreal-locres', detail: 'x_P.pak' }] : [],
      manual: [],
    }));
  });

  it('uses the cover already found by the Library', async () => {
    const { container } = render(<FeaturedGameWidget />);
    await screen.findByText('Untouched');
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://covers.example/untouched.jpg');
  });

  it('does not suggest a game that already has a GameStringer patch', async () => {
    render(<FeaturedGameWidget />);
    expect(await screen.findByText('Untouched')).toBeInTheDocument();
    expect(screen.queryByText('Patched')).not.toBeInTheDocument();
  });
});
