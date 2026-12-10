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

function compare(before, after, useHash) {
  const added = [], removed = [], changed = [];
  for (const [p, rec] of Object.entries(after)) {
    const old = before[p];
    if (!old) added.push(p);
    else if (old.size !== rec.size || (useHash && old.sha1 !== rec.sha1)) changed.push(p);
  }
  for (const p of Object.keys(before)) if (!after[p]) removed.push(p);
  return { added, removed, changed };
}

function main() {
  const [cmd, dir, snapFile, ...flags] = process.argv.slice(2);
  const withHash = flags.includes('--hash');
  if (!['snap', 'diff'].includes(cmd) || !dir || !snapFile) {
    console.error('usage: bench-snapshot.js snap|diff <gameDir> <snapshot.json> [--hash] [--expect-clean]');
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
  const d = compare(before.files, after.files, useHash);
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

main();
