/**
 * Pubblicare mentre il server community non risponde: prima diceva «Accedi al
 * Community Hub» a chi aveva già l'accesso.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const m = vi.hoisted(() => ({ sync: vi.fn(), down: vi.fn(), user: vi.fn(), publish: vi.fn() }));
vi.mock('@/lib/social/auth-bridge', () => ({ autoSyncGSToSupabase: m.sync, isCommunityBackendDown: m.down }));
vi.mock('@/lib/social/community-hub-backend', () => ({
  isBackendEnabled: () => true, getCurrentUser: m.user, publishPack: m.publish,
}));

import { communityHubService } from '@/lib/social/community-hub-service';
import { STATUS_CLS, STATUS_KEY } from '@/components/community/pack-card';
import it_ from '@/lib/i18n/locales/it.json';

const draft = (name = 'n') => communityHubService.createPack({
  name, gameId: 'g', gameName: 'g', sourceLanguage: 'en', targetLanguage: 'it', description: '', tags: [], files: [],
  author: { id: 'a', username: 'a', reputation: 0, totalContributions: 0, verifiedTranslator: false },
});

beforeEach(() => { Object.values(m).forEach(f => f.mockReset()); localStorage.clear(); });

describe('publishPack', () => {
  it.each([
    ['server muto', null, true, 'community-hub:backend-unreachable'],
    ['accesso riuscito ma profilo illeggibile', 'uid', false, 'community-hub:backend-unreachable'],
    ['nessun accesso', null, false, 'community-hub:online-login-required'],
  ])('%s', async (_n, uid, down, message) => {
    m.sync.mockResolvedValue(uid); m.down.mockReturnValue(down); m.user.mockResolvedValue(null);
    await expect(communityHubService.publishPack((await draft()).id)).rejects.toThrow(message);
    expect(m.sync).toHaveBeenCalledWith({ force: true });
  });

  it('conserva lo stato deciso dal server', async () => {
    m.sync.mockResolvedValue('uid'); m.user.mockResolvedValue({ id: 'uid' });
    m.publish.mockResolvedValue({ id: 'r', status: 'pending' });
    const pack = await draft();
    await communityHubService.publishPack(pack.id);
    expect(pack.status).toBe('pending');
  });
});

it('riprovare sostituisce la bozza, senza toccare le altre né i pack pubblicati', async () => {
  m.sync.mockResolvedValue('uid'); m.user.mockResolvedValue({ id: 'uid' });
  m.publish.mockResolvedValue({ id: 'r', status: 'published' });
  const published = await draft('x');
  await communityHubService.publishPack(published.id);
  const other = await draft('altro');
  const first = await draft('x');
  // Stesso nome e stesso autore, ma importata da file: può essere l'unica copia.
  const imported = await communityHubService.importPack({ text: async () => JSON.stringify(first) } as File);
  const retry = await draft('x');

  const ids = (JSON.parse(localStorage.getItem('gamestringer_community_hub') ?? 'null') ?? []).map((p: { id: string }) => p.id);
  expect(ids).toEqual(expect.arrayContaining([published.id, other.id, imported.id, retry.id]));
  expect(ids).not.toContain(first.id);
});

// Gli stati ammessi dal CHECK di translation_packs.
it.each(['draft', 'pending', 'published', 'verified', 'featured', 'rejected'] as const)("lo stato %s ha un'etichetta vera", status => {
  expect(STATUS_CLS[status]).toBeTruthy();
  expect((it_.patchHubPage as Record<string, string>)[STATUS_KEY[status]]).toBeTruthy();
});
