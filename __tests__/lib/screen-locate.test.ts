import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const loc = require('../../scripts/screen-locate.js');

/** FString come la scrive Unreal: lunghezza (con NUL), testo; UTF-16 = lunghezza negativa. */
function fstr(text: string, utf16 = false): Buffer {
  if (utf16) {
    const body = Buffer.from(text + '\0', 'utf16le');
    const head = Buffer.alloc(4);
    head.writeInt32LE(-(text.length + 1));
    return Buffer.concat([head, body]);
  }
  const body = Buffer.from(text + '\0', 'utf8');
  const head = Buffer.alloc(4);
  head.writeInt32LE(body.length);
  return Buffer.concat([head, body]);
}
const noise = (n: number) => Buffer.alloc(n, 0x7f);

describe('extractFStrings', () => {
  it('legge UTF-8 e UTF-16 in mezzo al rumore', () => {
    const buf = Buffer.concat([noise(7), fstr('New Game'), noise(3), fstr('新しいゲームを始める', true), noise(5)]);
    const got = loc.extractFStrings(buf).map((s: { enc: string; text: string }) => [s.enc, s.text]);
    expect(got).toContainEqual(['utf8', 'New Game']);
    expect(got).toContainEqual(['utf16', '新しいゲームを始める']);
  });

  it('scarta lunghezze che non chiudono con NUL e testo senza lettere', () => {
    const bad = Buffer.concat([fstr('1234 5678'), Buffer.from([4, 0, 0, 0, 0x61, 0x62, 0x63, 0x64])]);
    expect(loc.extractFStrings(bad)).toEqual([]);
  });
});

describe('locateOne', () => {
  const entries = [
    { file: 'a.bin', offset: 0, enc: 'utf8', text: 'A new apartment was built in the town, and strange things were dug' },
    { file: 'a.bin', offset: 90, enc: 'utf8', text: 'Continue' },
    { file: 'b.bin', offset: 4, enc: 'utf8', text: 'Quit Game' },
  ].map((e) => ({ ...e, key: loc.norm(e.text) }));

  it('trova una riga identica anche se l\'OCR cambia maiuscole e punteggiatura', () => {
    const r = loc.locateOne('QUIT  GAME!', entries);
    expect(r.kind).toBe('exact');
    expect(r.hits[0].file).toBe('b.bin');
  });

  it('trova una riga che è un pezzo di una stringa più lunga', () => {
    const r = loc.locateOne('strange things were dug', entries);
    expect(r.kind).toBe('contains');
    expect(r.hits[0].file).toBe('a.bin');
  });

  it('regge una lettera sbagliata dell\'OCR', () => {
    const r = loc.locateOne('Continuc', entries);
    expect(r.kind).toBe('fuzzy');
    expect(r.hits[0].text).toBe('Continue');
  });

  it('dice «nessuna» quando il testo non è nei file (es. disegnato in una texture)', () => {
    expect(loc.locateOne('Sleeping pills', entries).kind).toBe('none');
  });

  it('non fa corrispondere righe troppo corte', () => {
    expect(loc.locateOne('ok', entries).kind).toBe('none');
  });
});

describe('summarize / parseRetocList', () => {
  it('conta le righe trovate e raggruppa per asset', () => {
    const s = loc.summarize([
      { needle: 'x', kind: 'exact', hits: [{ file: 'a.bin' }] },
      { needle: 'y', kind: 'fuzzy', hits: [{ file: 'a.bin' }] },
      { needle: 'z', kind: 'none', hits: [] },
    ]);
    expect(s.found).toBe(2);
    expect(Math.round(s.share * 100)).toBe(67);
    expect(s.assets).toEqual([{ file: 'a.bin', lines: 2 }]);
  });

  it('legge l\'elenco di retoc', () => {
    const m = loc.parseRetocList(
      'project_A-Windows              43576e1e64fb2dd900000001 ExportBundleData        113741 ../../../project_A/Content/主文件夹/蓝图/图鉴/DT_noteDetails.uasset',
    );
    expect(m['43576e1e64fb2dd900000001']).toContain('DT_noteDetails.uasset');
  });
});
