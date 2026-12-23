import { describe, it, expect } from 'vitest';
import { replayRejects } from '@/lib/string-it/rejects';
import { acceptVisionaire } from '@/lib/string-it/visionaire-accept';

describe('rigioco degli scarti', () => {
  it('conta le righe che il filtro di oggi salverebbe', () => {
    const r = replayRejects([
      { key: '1', source: 'Open<pa>', raw: 'Apri<pa>', rule: 'tags', rows: 3 },
      { key: '2', source: 'Run<pa>', raw: 'Corri', rule: 'tags', rows: 1 },
      { key: '3', source: 'Path', raw: '', rule: 'incomplete', rows: 2 },
    ], acceptVisionaire);
    expect(r.rejected).toBe(6);
    expect(r.saved).toBe(3);
  });
});
