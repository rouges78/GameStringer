/**
 * Rigioco degli scarti: `npm run accept:replay -- <file.rejects.jsonl>`.
 * I file stanno in %LOCALAPPDATA%/GameStringer/runs/<gioco>/.
 */
import { readFileSync } from 'node:fs';
import { replayRejects, type RejectLine } from '../lib/string-it/rejects';
import { acceptVisionaire } from '../lib/string-it/visionaire-accept';

const file = process.argv[2];
if (!file) {
  console.error('Uso: npm run accept:replay -- <file.rejects.jsonl>');
  process.exit(1);
}
const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as RejectLine);
const r = replayRejects(lines, acceptVisionaire);
console.log(`Righe scartate: ${r.rejected}. Con il filtro di oggi se ne salverebbero ${r.saved}.`);
for (const l of r.lines.slice(0, 40)) console.log(`  [${l.rule}] ${l.source} -> ${l.raw}`);
