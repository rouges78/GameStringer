#!/usr/bin/env node
/**
 * Screen-to-files locator for String it (docs/METODI-DI-TRADUZIONE.md,
 * "Dallo schermo ai file"): given lines read off the screen by OCR, find where
 * the game keeps them on disk.
 *
 *   node scripts/screen-locate.js <chunkDir> <needles.txt> [--list <retoc-list.txt>] [--json]
 *
 * chunkDir   a folder of raw asset files (for Unreal IoStore, what
 *            `retoc get <utoc> <chunk-id> <out>` writes; any other folder of
 *            extracted game files works the same).
 * needles    one OCR line per line.
 * --list     `retoc list --path --size <utoc>` output, to print asset paths
 *            instead of chunk ids.
 *
 * Why: when the engine's own method finds nothing (DREAD FLATS: the text is in
 * a DataTable, not in `.locres`), the OCR overlay is not the only way out. The
 * text the game DRAWS is usually somewhere in its files. Seeing it tells us
 * which asset holds it, in which encoding, and whether the other languages
 * sit next to it — a static route that had no name until now.
 *
 * It reads Unreal FStrings (int32 length, then chars; negative length means
 * UTF-16) because that is what an Unreal asset stores. Text that exists only
 * as pixels (a texture with the words painted on) is NOT found, and that is an
 * answer too: the report says how many needles came back empty.
 */
const fs = require('fs');
const path = require('path');

const MAX_LEN = 4096;
const MIN_LEN = 3;

const isControl = (c) => c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d;
const HAS_LETTER = /\p{L}/u;

/** FStrings in a buffer: {offset, enc, text}. Length counts the trailing NUL. */
function extractFStrings(buf) {
  const out = [];
  const end = buf.length - 4;
  for (let i = 0; i < end; i++) {
    const n = buf.readInt32LE(i);
    if (n >= MIN_LEN + 1 && n <= MAX_LEN) {
      const last = i + 4 + n - 1;
      if (last >= buf.length || buf[last] !== 0) continue;
      let ok = true;
      for (let j = i + 4; j < last; j++) {
        const b = buf[j];
        if (b === 0 || isControl(b)) { ok = false; break; }
      }
      if (!ok) continue;
      let text;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(i + 4, last)); } catch { continue; }
      if (HAS_LETTER.test(text)) { out.push({ offset: i, enc: 'utf8', text }); i = last; }
    } else if (n <= -(MIN_LEN + 1) && n >= -MAX_LEN) {
      const chars = -n;
      const bytes = chars * 2;
      const lastChar = i + 4 + bytes - 2;
      if (lastChar + 2 > buf.length || buf[lastChar] !== 0 || buf[lastChar + 1] !== 0) continue;
      let ok = true;
      for (let j = i + 4; j < lastChar; j += 2) {
        const c = buf[j] | (buf[j + 1] << 8);
        if (c === 0 || isControl(c) || (c >= 0xd800 && c <= 0xdfff) || (c >= 0xe000 && c <= 0xf8ff)) { ok = false; break; }
      }
      if (!ok) continue;
      const text = buf.toString('utf16le', i + 4, lastChar);
      if (HAS_LETTER.test(text)) { out.push({ offset: i, enc: 'utf16', text }); i = lastChar + 1; }
    }
  }
  return out;
}

/** Comparable form: OCR drops punctuation, changes case and collapses spaces. */
function norm(s) {
  return s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function bigrams(s) {
  const m = new Map();
  const t = s.replace(/ /g, '');
  for (let i = 0; i < t.length - 1; i++) {
    const g = t.slice(i, i + 2);
    m.set(g, (m.get(g) || 0) + 1);
  }
  return m;
}

/** Sørensen–Dice on character bigrams: tolerant of the odd OCR slip, cheap. */
function dice(a, b) {
  if (a === b) return 1;
  const ga = bigrams(a);
  const gb = bigrams(b);
  let inter = 0;
  let total = 0;
  for (const v of ga.values()) total += v;
  for (const v of gb.values()) total += v;
  if (!total) return 0;
  for (const [g, v] of ga) inter += Math.min(v, gb.get(g) || 0);
  return (2 * inter) / total;
}

/** Every FString of every file in a folder, with its normalized key. */
function buildIndex(dir) {
  const entries = [];
  for (const f of fs.readdirSync(dir)) {
    const full = path.join(dir, f);
    if (!fs.statSync(full).isFile()) continue;
    for (const s of extractFStrings(fs.readFileSync(full))) {
      const key = norm(s.text);
      if (key.length >= MIN_LEN) entries.push({ file: f, offset: s.offset, enc: s.enc, text: s.text, key });
    }
  }
  return entries;
}

const FUZZY_MIN = 0.85;
const CONTAINS_MIN_LEN = 8;

/** Where one OCR line lives. kind: exact | contains | fuzzy | none. */
function locateOne(needle, entries) {
  const key = norm(needle);
  if (key.length < MIN_LEN) return { needle, kind: 'none', hits: [] };

  const exact = entries.filter((e) => e.key === key);
  if (exact.length) return { needle, kind: 'exact', hits: exact.slice(0, 5) };

  // A long OCR line is usually a whole string or a piece of a longer one.
  if (key.length >= CONTAINS_MIN_LEN) {
    const inside = entries.filter((e) => e.key.length > key.length && e.key.includes(key));
    if (inside.length) return { needle, kind: 'contains', hits: inside.slice(0, 5) };
  }

  const fuzzy = [];
  for (const e of entries) {
    const r = e.key.length / key.length;
    if (r < 0.7 || r > 1.4) continue;
    const score = dice(key, e.key);
    if (score >= FUZZY_MIN) fuzzy.push({ ...e, score });
  }
  fuzzy.sort((a, b) => b.score - a.score);
  if (fuzzy.length) return { needle, kind: 'fuzzy', hits: fuzzy.slice(0, 5) };
  return { needle, kind: 'none', hits: [] };
}

/** Counts per kind and the assets that hold the found lines. */
function summarize(results) {
  const kinds = { exact: 0, contains: 0, fuzzy: 0, none: 0 };
  const assets = new Map();
  for (const r of results) {
    kinds[r.kind]++;
    if (r.hits[0]) assets.set(r.hits[0].file, (assets.get(r.hits[0].file) || 0) + 1);
  }
  const total = results.length;
  const found = total - kinds.none;
  return {
    total,
    found,
    kinds,
    share: total ? found / total : 0,
    assets: [...assets.entries()].sort((a, b) => b[1] - a[1]).map(([file, lines]) => ({ file, lines })),
  };
}

/** retoc list --path output → {chunkId: assetPath}. */
function parseRetocList(text) {
  const map = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\S+\s+([0-9a-f]{24})\s+.*?\s(\.\.\/\S.*)$/);
    if (m) map[m[1]] = m[2];
  }
  return map;
}

function main() {
  const args = process.argv.slice(2);
  const flag = (n) => args.includes(n);
  const val = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
  const pos = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--list');
  if (pos.length < 2) {
    console.error('usage: node scripts/screen-locate.js <chunkDir> <needles.txt> [--list <retoc-list.txt>] [--json]');
    process.exit(2);
  }
  const [dir, needlesFile] = pos;
  const names = val('--list') ? parseRetocList(fs.readFileSync(val('--list'), 'utf8')) : {};
  const needles = fs.readFileSync(needlesFile, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);

  const entries = buildIndex(dir);
  const results = needles.map((n) => locateOne(n, entries));
  const sum = summarize(results);
  const nameOf = (f) => names[f.replace(/\.bin$/, '')] || f;

  if (flag('--json')) {
    console.log(JSON.stringify({ indexed: entries.length, ...sum, results }, null, 2));
    return;
  }
  console.log(`indexed ${entries.length} strings from ${dir}`);
  for (const r of results) {
    const h = r.hits[0];
    const where = h ? `${nameOf(h.file)} @${h.offset} (${h.enc})${r.kind === 'fuzzy' ? ` ~${h.score.toFixed(2)}` : ''}` : '—';
    console.log(`${r.kind.padEnd(8)} ${JSON.stringify(r.needle)}  →  ${where}`);
  }
  console.log(`\nfound ${sum.found}/${sum.total} (${Math.round(sum.share * 100)}%): exact ${sum.kinds.exact}, contains ${sum.kinds.contains}, fuzzy ${sum.kinds.fuzzy}, none ${sum.kinds.none}`);
  for (const a of sum.assets.slice(0, 10)) console.log(`  ${a.lines} line(s) in ${nameOf(a.file)}`);
}

if (require.main === module) main();

module.exports = { extractFStrings, norm, dice, buildIndex, locateOne, summarize, parseRetocList };
