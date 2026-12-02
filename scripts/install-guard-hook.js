#!/usr/bin/env node
/**
 * Installa un pre-commit minimo che lancia SOLO scripts/check-game-assets.js.
 * Gira da "prepare", cioè a ogni `npm install`.
 *
 * Perché non `setup-hooks.js`: quello attiva tutta .githooks/, compreso
 * l'incremento automatico della build a ogni commit. È una scelta a parte; la
 * guardia contro file di gioco e segreti invece deve esserci sempre.
 *
 * - Se core.hooksPath è impostato (setup-hooks già eseguito) non fa niente:
 *   .githooks/pre-commit lancia già la guardia.
 * - Non sovrascrive mai un pre-commit scritto da altri: avvisa e basta.
 * - Fuori da un repo git (tarball, CI senza .git) esce senza errori.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const MARKER = '# gamestringer-guard-hook';
const HOOK = `#!/bin/sh
${MARKER}
# Installato da scripts/install-guard-hook.js (npm install). Blocca il commit se
# entrano file di gioco, segreti, log o binari non dichiarati.
# La cartella degli hook è condivisa da tutti i rami: su un ramo nato prima
# della guardia lo script non c'è, e allora non c'è niente da controllare.
[ -f scripts/check-game-assets.js ] || exit 0
exec node scripts/check-game-assets.js
`;

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

try {
  const root = git(['rev-parse', '--show-toplevel']);
  let hooksPath = '';
  try {
    hooksPath = git(['config', '--get', 'core.hooksPath']);
  } catch {
    // non impostato
  }
  if (hooksPath) {
    console.log(`[guard-hook] core.hooksPath=${hooksPath}: la guardia è già in .githooks/pre-commit`);
    process.exit(0);
  }
  const hooksDir = path.resolve(root, git(['rev-parse', '--git-path', 'hooks']));
  const target = path.join(hooksDir, 'pre-commit');
  if (fs.existsSync(target) && !fs.readFileSync(target, 'utf8').includes(MARKER)) {
    console.warn(`[guard-hook] ${target} esiste già e non è nostro: non lo tocco.`);
    console.warn('[guard-hook] Aggiungi a mano: node scripts/check-game-assets.js || exit 1');
    process.exit(0);
  }
  fs.mkdirSync(hooksDir, { recursive: true });
  fs.writeFileSync(target, HOOK, { mode: 0o755 });
  console.log(`[guard-hook] pre-commit installato: ${target}`);
} catch {
  // Non è un repo git (o git non c'è): niente da installare.
  process.exit(0);
}
