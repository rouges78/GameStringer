import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const bench = require('../../scripts/bench-snapshot.js');

describe('bench-snapshot row', () => {
  const report = { startedAt: Date.UTC(2026, 11, 16, 10), entries: [], counts: { extracted: 6121, written: 2946 } };

  it('Completo viene dai conteggi contro il 95%', () => {
    expect(bench.completeCell(report.counts)).toBe('no (48%)');
    expect(bench.completeCell({ extracted: 1000, written: 950 })).toBe('sì (95%)');
    expect(bench.completeCell(undefined)).toBe('—');
  });

  it('la riga ha le nove colonne del banco e A schermo resta vuoto se nessuno ha guardato', () => {
    const row = bench.benchRow({ game: 'DELTARUNE (demo)', report, engine: 'GameMaker', method: 'generic-workflow',
      diff: { added: [], removed: [], changed: [] } });
    expect(row).toBe('| DELTARUNE (demo) | GameMaker | `generic-workflow` | 2026-12-16 | 2.946 / 6.121 | — | no (48%) | sì (identica alla foto con hash) |  |');
  });

  it('un ripristino con file diversi non è sì', () => {
    expect(bench.restoreCell({ added: ['a'], removed: [], changed: ['b'] })).toBe('no: 2 file diversi');
    expect(bench.restoreCell(undefined)).toBe('—');
  });
});

describe('bench-snapshot status', () => {
  const md = [
    '| Gioco | Motore | Metodo | Data | Testi tradotti / scritti | A schermo | Completo | Ripristino | Note |',
    '|---|---|---|---|---|---|---|---|---|',
    '| A | Unity | x | d | 1 | sì, menu | sì (97%) | sì | |',
    '| B | Unity | x | d | 1 | sì, menu | sì (99%) | **sì** (dopo) | |',
    '| C | Unreal | x | d | 1 | no | sì | sì | |',
    '| D | Ren\'Py | x | d | 1 | sì | no (48%) | sì | |',
    '',
    'testo dopo',
  ].join('\n');

  it('regge solo chi ha le tre colonne a sì, e i motori si contano una volta', () => {
    const s = bench.benchStatus(bench.parseBench(md));
    expect(s.games).toBe(4);
    expect(s.holding).toEqual(['A', 'B']);
    expect(s.engines).toEqual(['Unity']);
    expect(s.holds).toBe(false);
  });
});
