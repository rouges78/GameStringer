#!/usr/bin/env node
/**
 * Unreal "language table" DataTable: read it, and write one language field.
 * Found on DREAD FLATS (docs/METODI-DI-TRADUZIONE.md, «Dallo schermo ai
 * file»): the game keeps its UI text in a DataTable whose row struct has one
 * FText per language, not in `.locres`. Writing Italian into the field the
 * game shows (English) puts Italian on screen.
 *
 *   node scripts/ue-language-table.js dump  <asset.uasset>
 *   node scripts/ue-language-table.js write <asset.uasset> <field> <map.json> <outDir>
 *
 * Works on the LEGACY pair (`retoc to-legacy --filter <name>` gives
 * .uasset + .uexp); `retoc to-zen --version UE5_x` turns the output back into a
 * `_P` container. Layout supported, and checked before writing: one export,
 * unversioned properties, every non-zero row field an FText (Base or None
 * history). Anything else is refused, never guessed.
 */
const fs = require('fs');
const path = require('path');

// ─── reading ────────────────────────────────────────────────────────

function readFString(b, p) {
  const n = b.readInt32LE(p);
  if (n === 0) return { text: '', end: p + 4 };
  if (n > 0) return { text: b.toString('latin1', p + 4, p + 4 + n - 1), end: p + 4 + n };
  return { text: b.toString('utf16le', p + 4, p + 4 + (-n - 1) * 2), end: p + 4 + -n * 2 };
}

function readFText(b, p) {
  const start = p;
  p += 4; // flags
  const hist = b.readInt8(p); p += 1;
  if (hist === 0) {
    const ns = readFString(b, p); p = ns.end;
    const key = readFString(b, p); p = key.end;
    const srcAt = p;
    const src = readFString(b, p); p = src.end;
    return { start, end: p, hist, key: key.text, src: src.text, srcAt, srcEnd: p };
  }
  if (hist === -1) {
    const has = b.readUInt32LE(p); p += 4;
    if (has) p = readFString(b, p).end;
    return { start, end: p, hist };
  }
  throw new Error(`FText history ${hist} at ${start}: layout not supported`);
}

/** Unversioned property header: which schema fields follow, and which are zero. */
function readHeader(b, p) {
  const frags = [];
  for (;;) {
    const v = b.readUInt16LE(p); p += 2;
    frags.push({ skip: v & 0x7f, zeroes: !!(v & 0x80), num: v >> 9 });
    if (v & 0x100) break;
  }
  const total = frags.reduce((a, f) => a + f.num, 0);
  let mask = 0n;
  if (frags.some((f) => f.zeroes)) {
    if (total <= 8) { mask = BigInt(b.readUInt8(p)); p += 1; }
    else if (total <= 16) { mask = BigInt(b.readUInt16LE(p)); p += 2; }
    else {
      for (let w = 0; w < Math.ceil(total / 32); w++) { mask |= BigInt(b.readUInt32LE(p)) << BigInt(32 * w); p += 4; }
    }
  }
  const fields = [];
  let schema = 0, bit = 0;
  for (const f of frags) {
    schema += f.skip;
    for (let k = 0; k < f.num; k++) fields.push({ schema: schema++, zero: !!((mask >> BigInt(bit++)) & 1n) });
  }
  return { end: p, fields };
}

/** Rows of the table: [{ cells: [{schema, hist, key, src, srcAt, srcEnd}] }]. */
function parseTable(uexp) {
  let p = readHeader(uexp, 0).end; // DataTable's own properties (RowStruct)
  p += 4;                          // RowStruct object reference
  p += 4;                          // end of object properties
  const numRows = uexp.readInt32LE(p); p += 4;
  if (numRows < 0 || numRows > 100000) throw new Error(`row count ${numRows}: not a DataTable`);
  const rows = [];
  for (let r = 0; r < numRows; r++) {
    p += 8; // row name (FName)
    const h = readHeader(uexp, p); p = h.end;
    const cells = [];
    for (const f of h.fields) {
      if (f.zero) continue;
      const t = readFText(uexp, p); p = t.end;
      cells.push({ schema: f.schema, ...t });
    }
    rows.push({ cells });
  }
  return { rows, end: p };
}

/**
 * The two header fields that depend on the data size, found by value rather
 * than by a fixed offset: SerialSize (followed by SerialOffset == header size)
 * and BulkDataStartOffset (== total size − 4). Exactly one of each, or refuse.
 */
function findSizeFields(uasset, uexpLen) {
  const total = uasset.length + uexpLen;
  const serial = [];
  const bulk = [];
  for (let i = 0; i + 16 <= uasset.length; i++) {
    if (Number(uasset.readBigInt64LE(i)) === uexpLen - 4 && Number(uasset.readBigInt64LE(i + 8)) === uasset.length) serial.push(i);
  }
  for (let i = 0; i + 8 <= uasset.length; i++) {
    if (Number(uasset.readBigInt64LE(i)) === total - 4) bulk.push(i);
  }
  if (serial.length !== 1) throw new Error(`SerialSize/SerialOffset found ${serial.length} times: expected one export`);
  if (bulk.length !== 1) throw new Error(`BulkDataStartOffset found ${bulk.length} times`);
  return { serialAt: serial[0], bulkAt: bulk[0] };
}

// ─── writing ────────────────────────────────────────────────────────

/** Unreal FString: ANSI with positive length if pure ASCII, else UTF-16 with negative length. */
function fstring(text) {
  const head = Buffer.alloc(4);
  if (/^[\x00-\x7f]*$/.test(text)) {
    const body = Buffer.from(text + '\0', 'latin1');
    head.writeInt32LE(body.length);
    return Buffer.concat([head, body]);
  }
  const body = Buffer.from(text + '\0', 'utf16le');
  head.writeInt32LE(-(text.length + 1));
  return Buffer.concat([head, body]);
}

/**
 * Replaces the source text of `field` in every row with map[source]. Returns
 * the new pair and counts; throws if the result does not re-parse to exactly
 * the new SerialSize with every other field unchanged.
 */
function writeField(uasset, uexp, field, map) {
  const t = parseTable(uexp);
  if (t.end !== uexp.length - 4) throw new Error(`table parses to ${t.end}, data is ${uexp.length - 4}: layout not supported`);
  const { serialAt, bulkAt } = findSizeFields(uasset, uexp.length);

  const parts = [];
  let cursor = 0, changed = 0;
  const missing = [];
  for (const r of t.rows) {
    const c = r.cells.find((x) => x.schema === field);
    if (!c || c.hist !== 0) continue;
    const tr = map[c.src];
    if (tr === undefined) { missing.push(c.src); continue; }
    parts.push(uexp.subarray(cursor, c.srcAt), fstring(tr));
    cursor = c.srcEnd;
    if (tr !== c.src) changed++;
  }
  parts.push(uexp.subarray(cursor));
  const outE = Buffer.concat(parts);
  const delta = outE.length - uexp.length;
  const outA = Buffer.from(uasset);
  outA.writeBigInt64LE(uasset.readBigInt64LE(serialAt) + BigInt(delta), serialAt);
  outA.writeBigInt64LE(uasset.readBigInt64LE(bulkAt) + BigInt(delta), bulkAt);

  const t2 = parseTable(outE);
  if (t2.end !== outE.length - 4) throw new Error('written table does not re-parse to its size');
  t.rows.forEach((r, i) => r.cells.forEach((c) => {
    const c2 = t2.rows[i].cells.find((x) => x.schema === c.schema);
    const want = c.schema === field && c.hist === 0 && map[c.src] !== undefined ? map[c.src] : c.src;
    if (!c2 || c2.src !== want || c2.key !== c.key) throw new Error(`row ${i} field ${c.schema} differs after writing`);
  }));
  return { uasset: outA, uexp: outE, rows: t.rows.length, changed, missing, delta };
}

function main() {
  const [cmd, ua, ...rest] = process.argv.slice(2);
  if (!cmd || !ua) {
    console.error('usage: dump <asset.uasset> | write <asset.uasset> <field> <map.json> <outDir>');
    process.exit(2);
  }
  const ue = ua.replace(/\.uasset$/, '.uexp');
  const uasset = fs.readFileSync(ua);
  const uexp = fs.readFileSync(ue);
  if (cmd === 'dump') {
    const t = parseTable(uexp);
    const by = {};
    for (const r of t.rows) for (const c of r.cells) (by[c.schema] = by[c.schema] || []).push(c.hist === 0 ? c.src : '<none>');
    console.log(`rows ${t.rows.length}, parsed to ${t.end} of ${uexp.length - 4}`);
    for (const [s, v] of Object.entries(by)) console.log(`field ${s}: ${JSON.stringify(v.slice(0, 4))}`);
    return;
  }
  if (cmd === 'write') {
    const [field, mapFile, outDir] = rest;
    const map = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
    const r = writeField(uasset, uexp, Number(field), map);
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, path.basename(ua)), r.uasset);
    fs.writeFileSync(path.join(outDir, path.basename(ue)), r.uexp);
    console.log(`rows ${r.rows}, changed ${r.changed}, missing ${r.missing.length}, delta ${r.delta} bytes; re-parse OK`);
    if (r.missing.length) console.log(`missing: ${JSON.stringify(r.missing)}`);
    return;
  }
  console.error(`unknown command ${cmd}`);
  process.exit(2);
}

if (require.main === module) main();

module.exports = { parseTable, writeField, findSizeFields, fstring, readHeader };
