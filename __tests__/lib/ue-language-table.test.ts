import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const lt = require('../../scripts/ue-language-table.js');

const i32 = (v: number) => { const b = Buffer.alloc(4); b.writeInt32LE(v); return b; };
const u16 = (v: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; };
const i64 = (v: number) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(v)); return b; };

/** FText con storia Base: flags, 0, namespace vuoto, chiave, testo. */
function ftext(key: string, src: string): Buffer {
  return Buffer.concat([i32(0), Buffer.from([0]), lt.fstring(''), lt.fstring(key), lt.fstring(src)]);
}

/**
 * Tabella come quella di DREAD FLATS, in piccolo: 3 campi per riga, il primo a
 * zero (omesso), poi cinese e inglese. Il .uasset porta solo i due campi che
 * dipendono dalla dimensione dei dati.
 */
function table(rows: [string, string][]) {
  const header = u16((3 << 9) | 0x100 | 0x80); // 3 valori, ultimo frammento, con zeri
  const body = rows.map(([zh, en], i) => Buffer.concat([
    i64(10 + i), header, Buffer.from([0b001]), ftext(`K${i}ZH`, zh), ftext(`K${i}EN`, en),
  ]));
  const uexp = Buffer.concat([u16((1 << 9) | 0x100), i32(-5), i32(0), i32(rows.length), ...body, Buffer.from([0xc1, 0x83, 0x2a, 0x9e])]);
  const uasset = Buffer.alloc(64, 0x11);
  i64(uexp.length - 4).copy(uasset, 10);
  i64(64).copy(uasset, 18);
  i64(64 + uexp.length - 4).copy(uasset, 40);
  return { uasset, uexp };
}

describe('ue-language-table', () => {
  const { uasset, uexp } = table([['开始游戏', 'Play'], ['亮度', 'Brightness']]);

  it('legge le righe e sa a quale campo appartiene ogni testo', () => {
    const t = lt.parseTable(uexp);
    expect(t.end).toBe(uexp.length - 4);
    expect(t.rows[0].cells.map((c: { schema: number; src: string }) => [c.schema, c.src])).toEqual([[1, '开始游戏'], [2, 'Play']]);
  });

  it('scrive il campo scelto: ASCII resta ANSI, gli accenti vanno in UTF-16', () => {
    const r = lt.writeField(uasset, uexp, 2, { Play: 'Gioca', Brightness: 'Luminosità' });
    expect(r.changed).toBe(2);
    const t = lt.parseTable(r.uexp);
    expect(t.rows.map((x: { cells: { src: string }[] }) => x.cells.map((c) => c.src))).toEqual([['开始游戏', 'Gioca'], ['亮度', 'Luminosità']]);
    expect(r.uexp.readInt32LE(t.rows[1].cells[1].srcAt)).toBeLessThan(0); // UTF-16
    expect(Number(r.uasset.readBigInt64LE(10))).toBe(r.uexp.length - 4);
    expect(Number(r.uasset.readBigInt64LE(40))).toBe(64 + r.uexp.length - 4);
  });

  it('lascia intatte le voci senza traduzione e le conta', () => {
    const r = lt.writeField(uasset, uexp, 2, { Play: 'Gioca' });
    expect(r.missing).toEqual(['Brightness']);
    expect(lt.parseTable(r.uexp).rows[1].cells[1].src).toBe('Brightness');
  });

  it('rifiuta un .uasset in cui non trova una sola export', () => {
    const bad = Buffer.from(uasset);
    bad.fill(0, 10, 26);
    expect(() => lt.writeField(bad, uexp, 2, { Play: 'Gioca' })).toThrow(/SerialSize/);
  });
});
