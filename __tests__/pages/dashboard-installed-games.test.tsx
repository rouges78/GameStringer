import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import Dashboard from '@/app/page';

const store = vi.hoisted(() => new Map<string, unknown>());

vi.mock('idb-keyval', () => ({
  get: vi.fn(async (key: string) => store.get(key)),
  set: vi.fn(async (key: string, value: unknown) => void store.set(key, value)),
}));

// Come il backend vero: get_games elenca i posseduti, tutti non installati
vi.mock('@/lib/tauri-wrapper', () => ({
  safeInvoke: vi.fn(async (command: string) =>
    command === 'get_games'
      ? [{ id: 'steam_1', title: 'Steam Game 1', platform: 'Steam', is_installed: false }]
      : command === 'get_all_cover_cache'
        ? { '4': 'https://example.test/cover-giusta.jpg' }
        : []
  ),
}));

vi.mock('@/lib/ai/ollama-http', () => ({
  ollamaFetch: vi.fn(async () => ({ ok: false })),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const installed = { id: 'steam_2', app_id: '2', title: 'Tracciante', platform: 'Steam', is_installed: true };
const owned = { id: 'steam_3', app_id: '3', title: 'Solo posseduto', platform: 'Steam', is_installed: false };

describe('Dashboard: giochi installati', () => {
  beforeEach(() => {
    store.clear();
    sessionStorage.clear();
  });

  it('mostra i giochi installati della cache libreria in IndexedDB', async () => {
    store.set('gs_library_games', [installed, owned]);
    render(<Dashboard />);
    expect(await screen.findByText('Tracciante')).toBeInTheDocument();
    expect(screen.queryByText('Solo posseduto')).not.toBeInTheDocument();
  });

  it('si aggiorna quando la scansione di avvio finisce dopo il primo render', async () => {
    render(<Dashboard />);
    expect(await screen.findByText('homeGames.connectStores')).toBeInTheDocument();
    store.set('gs_library_games', [installed]);
    act(() => void window.dispatchEvent(new CustomEvent('gs-library-updated')));
    expect(await screen.findByText('Tracciante')).toBeInTheDocument();
  });

  it('nasconde SteamVR anche quando Steam lo chiama appid_250820', async () => {
    const steamVr = { id: 'steam_250820', app_id: '250820', title: 'appid_250820', platform: 'Steam', is_installed: true, install_dir: 'C:\\Steam\\steamapps\\common\\SteamVR' };
    store.set('gs_library_games', [installed, steamVr]);
    render(<Dashboard />);
    expect(await screen.findByText('Tracciante')).toBeInTheDocument();
    expect(screen.queryByText('appid_250820')).not.toBeInTheDocument();
  });

  it('usa la copertina trovata dalla Libreria e, se non si carica, il segnaposto', async () => {
    store.set('gs_library_games', [{ ...installed, id: 'steam_4', app_id: '4', header_image: 'https://example.test/404.jpg' }]);
    const { container } = render(<Dashboard />);
    await screen.findByText('Tracciante');
    const img = container.querySelector('li img')!;
    expect(img).toHaveAttribute('src', 'https://example.test/cover-giusta.jpg');
    fireEvent.error(img);
    expect(container.querySelector('li img')).toBeNull();
    expect(container.querySelector('li svg.lucide-gamepad-2')).toBeInTheDocument();
  });
});
