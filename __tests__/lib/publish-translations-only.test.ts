import { beforeEach, describe, expect, it, vi } from 'vitest';

const inserted = vi.hoisted(() => ({ tables: [] as string[] }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: 'u1' } }, error: null }),
      getSession: async () => ({ data: { session: { user: { id: 'u1' } } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    from: (table: string) => ({
      select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'u1' }, error: null }) }) }),
      insert: () => { inserted.tables.push(table); return { select: () => ({ single: async () => ({ data: null, error: { message: 'fermato dal test' } }) }) }; },
    }),
  }),
}));

import { REDISTRIBUTION_BLOCKED, translationsOnly } from '@/lib/redistribution-guard';
import { publishPack } from '@/lib/social/community-hub-backend';

// jsdom non ha File.text(), il webview sì.
const file = Object.assign(new File(['{}'], 'strings_it.json'), { text: async () => '{}' });

beforeEach(() => { inserted.tables = []; });

describe('pubblicazione: solo traduzioni', () => {
  it('una riga rimasta uguale esce vuota, non col testo del gioco', () => {
    expect(translationsOnly([
      { key: 'a', source: 'Open the door', target: 'Apri la porta' },
      { key: 'b', source: 'Close the door', target: ' close  the door' },
      { key: 'c', source: 'Run', target: '' },
    ])).toEqual({ a: 'Apri la porta', b: '', c: '' });
  });

  it('ferma un pack quasi tutto originale prima di scrivere sul server', async () => {
    await expect(publishPack({ totalStrings: 1000, translatedStrings: 20 }, [file])).rejects.toThrow(REDISTRIBUTION_BLOCKED);
    expect(inserted.tables).toEqual([]);
  });

  it('lascia passare un pack tradotto', async () => {
    await expect(publishPack({ totalStrings: 1000, translatedStrings: 950 }, [file])).rejects.toThrow('fermato dal test');
    expect(inserted.tables).toEqual(['translation_packs']);
  });
});
