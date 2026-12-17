import { describe, it, expect, vi } from 'vitest';

import { runUnrealLanguageTable, type UeLangTableProbe, type UeLangTableReport } from '@/lib/string-it/unreal-language-table';
import type { UnityStaticDeps } from '@/lib/string-it/unity-static';

const PROBE: UeLangTableProbe = {
  tables: [{ path: 'project_A/Content/Lang.uasset', rows: 3, languages: 10, texts: 3 }],
  entries: [
    { key: 'project_A/Content/Lang.uasset#0', text: 'Quality' },
    { key: 'project_A/Content/Lang.uasset#1', text: 'Volume' },
    { key: 'project_A/Content/Notes.uasset#0', text: 'Quality' },
  ],
  source_language: 'en',
  select_language: 'English',
  packages_scanned: 2938,
};

const REPORT: UeLangTableReport = {
  strings_replaced: 2,
  tables_changed: 2,
  files: ['Lang', 'Notes'],
  select_language: 'English',
  ue_version: 'UE5_3',
};

function deps(probe: () => Promise<UeLangTableProbe>): UnityStaticDeps<UeLangTableProbe, UeLangTableReport> {
  return { probe: vi.fn(probe), apply: vi.fn(async () => REPORT) };
}

describe('runUnrealLanguageTable', () => {
  it('translates each text once and writes it under every key that has it', async () => {
    const d = deps(async () => PROBE);
    const translate = vi.fn(async (texts: string[]) => texts.map(t => (t === 'Quality' ? 'Qualità' : null)));
    const out = await runUnrealLanguageTable({ gamePath: 'G', targetLang: 'it', translate, deps: d });

    expect(translate).toHaveBeenCalledWith(['Quality', 'Volume'], 'en');
    expect(d.apply).toHaveBeenCalledWith('G', 'it', [
      { key: 'project_A/Content/Lang.uasset#0', text: 'Qualità' },
      { key: 'project_A/Content/Notes.uasset#0', text: 'Qualità' },
    ]);
    expect(out.status).toBe('done');
    if (out.status === 'done') expect(out.report.select_language).toBe('English');
  });

  it('is not applicable when the game has no language table', async () => {
    const d = deps(async () => { throw new Error('nessuna tabella delle lingue'); });
    const out = await runUnrealLanguageTable({ gamePath: 'G', targetLang: 'it', translate: vi.fn(), deps: d });
    expect(out).toEqual({ status: 'not-applicable', reason: 'Error: nessuna tabella delle lingue' });
    expect(d.apply).not.toHaveBeenCalled();
  });

  it('writes nothing when most texts come back untranslated', async () => {
    const d = deps(async () => PROBE);
    const out = await runUnrealLanguageTable({ gamePath: 'G', targetLang: 'it', translate: async t => t.map(() => null), deps: d });
    expect(out.status).toBe('failed');
    expect(d.apply).not.toHaveBeenCalled();
  });
});
