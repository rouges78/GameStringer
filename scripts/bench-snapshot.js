#!/usr/bin/env node
/**
 * Bench helper for String it (docs/BANCO-STRING-IT.md): makes the "Ripristino"
 * column measurable instead of eyeballed.
 *
 *   node scripts/bench-snapshot.js snap <gameDir> <snapshot.json> [--hash]
 *   node scripts/bench-snapshot.js diff <gameDir> <snapshot.json> [--hash] [--expect-clean]
 *
 * snap  records every file (relative path, size, and with --hash a sha1).
 * diff  compares the folder to a snapshot and lists added / removed / changed
 *       files. With --expect-clean it exits 1 on any difference, which is the
 *       test to run after "Ripristina file originali": the game folder must be
 *       identical to the one photographed BEFORE String it ran.
 *
 * Without --hash only path and size are compared (fast, but a same-size edit
 * goes unseen, and translated files often keep the original size). Use --hash
 * for the real restore check.
 *
 *   node scripts/bench-snapshot.js row <game> --report <run.json>
 *        [--engine E] [--method M] [--screen "menu, prologo"]
 *        [--dir <gameDir> --before <snapshot.json>] [--ignore a,b] [--note "..."]
 *   node scripts/bench-snapshot.js status [docs/BANCO-STRING-IT.md]
 *
 * row     prints the Markdown row for docs/BANCO-STRING-IT.md from a String it
 *         run report (%LOCALAPPDATA%/GameStringer/runs/<game>/<start>.json):
 *         "Completo" comes from report.counts against the 95% threshold,
 *         "Ripristino" from comparing --dir with --before (hashes). "A schermo"
 *         is only what a person saw, so it comes from --screen or stays "—".
 *         --ignore (also on diff) leaves out exact relative paths that are
 *         not the game's, such as String it's resume checkpoint or the game's
 *         own debug.log; row writes them in Note, so the exception is visible.
 * status  counts the rows that hold up (all three columns "sì") and the
 *         distinct engines among them, against 20 of 25 games and 8 engines.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function walk(root, dir, out, withHash) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(root, full, out, withHash);
    } else if (entry.isFile()) {
      const rel = path.relative(root, full).split(path.sep).join('/');
      const rec = { size: fs.statSync(full).size };
      if (withHash) rec.sha1 = hashFile(full);
      out[rel] = rec;
    }
  }
}

function hashFile(file) {
  const h = crypto.createHash('sha1');
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.allocUnsafe(1 << 20);
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  return h.digest('hex');
}

function takeSnapshot(dir, withHash) {
  const files = {};
  walk(dir, dir, files, withHash);
  return { dir, hashed: withHash, taken: new Date().toISOString(), files };
}

function compare(before, after, useHash, ignore = []) {
  const added = [], removed = [], changed = [];
  const skip = new Set(ignore);
  for (const [p, rec] of Object.entries(after)) {
    if (skip.has(p)) continue;
    const old = before[p];
    if (!old) added.push(p);
    else if (old.size !== rec.size || (useHash && old.sha1 !== rec.sha1)) changed.push(p);
  }
  for (const p of Object.keys(before)) if (!after[p] && !skip.has(p)) removed.push(p);
  return { added, removed, changed };
}

const HOLDS_AT = 0.95;
const GOAL_GAMES = 20;
const GOAL_ENGINES = 8;

/** Value after `--name` in an argv list, or undefined. */
function opt(args, name) {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : undefined;
}

/** "Completo" cell from a run report's counts. */
function completeCell(counts) {
  if (!counts || !(counts.extracted > 0)) return '—';
  const written = Math.min(counts.written, counts.extracted);
  const pct = Math.floor((100 * written) / counts.extracted);
  return written / counts.extracted >= HOLDS_AT ? `sì (${pct}%)` : `no (${pct}%)`;
}

/** "Ripristino" cell from a hashed comparison, or "—" when it was not run. */
function restoreCell(diff) {
  if (!diff) return '—';
  const n = diff.added.length + diff.removed.length + diff.changed.length;
  return n === 0 ? 'sì (identica alla foto con hash)' : `no: ${n} file diversi`;
}

function cell(text) {
  return String(text).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

/** The Markdown row for the bench table. */
function benchRow({ game, report, engine, method, screen, diff, note, ignored = [] }) {
  const date = report && report.startedAt ? new Date(report.startedAt).toISOString().slice(0, 10) : '—';
  const counts = report && report.counts;
  // Separatore delle migliaia a mano: toLocaleString dipende dall'ICU di Node.
  const n = (x) => String(x).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const texts = counts ? `${n(counts.written)} / ${n(counts.extracted)}` : '—';
  const cells = [game, engine || '—', method ? `\`${method}\`` : '—', date, texts, screen || '—',
    completeCell(counts), restoreCell(diff),
    [note, ignored.length ? `esclusi dal confronto: ${ignored.join(', ')}` : ''].filter(Boolean).join('; ')];
  return `| ${cells.map(cell).join(' | ')} |`;
}

/** Rows of the "Esiti" table as objects keyed by header. */
function parseBench(markdown) {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((l) => /^\|\s*Gioco\s*\|/.test(l));
  if (start < 0) return [];
  const split = (l) => l.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim());
  const header = split(lines[start]);
  const rows = [];
  for (const line of lines.slice(start + 2)) {
    if (!line.trim().startsWith('|')) break;
    const cells = split(line);
    rows.push(Object.fromEntries(header.map((h, i) => [h, cells[i] ?? ''])));
  }
  return rows;
}

const yes = (c) => /^\**sì(?!\p{L})/iu.test(c || '');

/** How far the bench is from "String it holds up". */
// A game can have several rows (one per attempt): games and successes are
// counted once per game, not per row.
function benchStatus(rows) {
  const holdingRows = rows.filter((r) => yes(r['A schermo']) && yes(r['Completo']) && yes(r['Ripristino']));
  const holding = [...new Set(holdingRows.map((r) => r['Gioco']))];
  const engines = [...new Set(holdingRows.map((r) => r['Motore']))];
  return {
    games: new Set(rows.map((r) => r['Gioco'])).size,
    rows: rows.length,
    holding,
    engines,
    holds: holding.length >= GOAL_GAMES && engines.length >= GOAL_ENGINES,
  };
}

function ignoreList(args) {
  return (opt(args, 'ignore') || '').split(',').map((p) => p.trim()).filter(Boolean);
}

function rowCommand(args) {
  const game = args[0];
  const reportFile = opt(args, 'report');
  if (!game || !reportFile) {
    console.error('usage: bench-snapshot.js row <game> --report <run.json> [--engine E] [--method M] [--screen S] [--dir D --before snap.json] [--note N]');
    process.exit(2);
  }
  const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
  let diff;
  const dir = opt(args, 'dir');
  const beforeFile = opt(args, 'before');
  if (dir && beforeFile) {
    const before = JSON.parse(fs.readFileSync(beforeFile, 'utf8'));
    if (!before.hashed) console.error('warning: snapshot has no hashes, comparing sizes only');
    diff = compare(before.files, takeSnapshot(dir, before.hashed).files, before.hashed, ignoreList(args));
  }
  console.log(benchRow({
    game, report, diff,
    engine: opt(args, 'engine'), method: opt(args, 'method'), screen: opt(args, 'screen'), note: opt(args, 'note'),
    ignored: diff ? ignoreList(args) : [],
  }));
}

function statusCommand(args) {
  const file = args[0] || path.join(__dirname, '..', 'docs', 'BANCO-STRING-IT.md');
  const s = benchStatus(parseBench(fs.readFileSync(file, 'utf8')));
  console.log(`giochi nel banco: ${s.games} (${s.rows} righe)`);
  console.log(`reggono: ${s.holding.length}/${GOAL_GAMES} (${s.holding.join(', ') || 'nessuno'})`);
  console.log(`motori fra quelli che reggono: ${s.engines.length}/${GOAL_ENGINES} (${s.engines.join(', ') || 'nessuno'})`);
  console.log(s.holds ? 'String it REGGE' : 'String it non regge ancora');
}

function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'row') return rowCommand(rest);
  if (cmd === 'status') return statusCommand(rest);
  const [dir, snapFile, ...flags] = rest;
  const withHash = flags.includes('--hash');
  if (!['snap', 'diff'].includes(cmd) || !dir || !snapFile) {
    console.error('usage: bench-snapshot.js snap|diff <gameDir> <snapshot.json> [--hash] [--expect-clean] | row ... | status');
    process.exit(2);
  }
  if (cmd === 'snap') {
    const snap = takeSnapshot(dir, withHash);
    fs.writeFileSync(snapFile, JSON.stringify(snap));
    console.log(`${Object.keys(snap.files).length} files recorded${withHash ? ' (sha1)' : ''} -> ${snapFile}`);
    return;
  }
  const before = JSON.parse(fs.readFileSync(snapFile, 'utf8'));
  const useHash = withHash && before.hashed;
  if (withHash && !before.hashed) console.error('warning: snapshot has no hashes, comparing sizes only');
  const after = takeSnapshot(dir, useHash);
  const ignored = ignoreList(flags);
  if (ignored.length) console.log(`ignored: ${ignored.join(', ')}`);
  const d = compare(before.files, after.files, useHash, ignored);
  const show = (label, list) => {
    console.log(`${label}: ${list.length}`);
    list.slice(0, 40).forEach((p) => console.log(`  ${p}`));
    if (list.length > 40) console.log(`  ... +${list.length - 40}`);
  };
  show('added', d.added);
  show('removed', d.removed);
  show('changed', d.changed);
  const clean = !d.added.length && !d.removed.length && !d.changed.length;
  console.log(clean ? 'IDENTICAL to snapshot' : 'DIFFERS from snapshot');
  if (flags.includes('--expect-clean') && !clean) process.exit(1);
}

if (require.main === module) main();

module.exports = { benchRow, parseBench, benchStatus, completeCell, restoreCell, compare };
