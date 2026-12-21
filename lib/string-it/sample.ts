// Campione prima/dopo di una corsa di String it (UI-05).
//
// Difetti come l'eco del prompt o i segnaposto inventati (77 righe su DREAD
// FLATS) si scoprivano solo giocando. Il referto ora conserva una trentina di
// coppie originale/tradotto e la scheda del gioco le mostra con i difetti già
// segnati, senza aprire il gioco.

import { diffPlaceholders, extractPlaceholders, countLineBreaks } from '@/lib/ai/placeholder-guard';

export interface SamplePair {
  /** Chiave o posizione della riga nel gioco, se il motore ne ha una. */
  key?: string;
  source: string;
  target: string;
}

/** Testo più lungo di così viene tagliato: il referto va su disco a ogni messaggio. */
const MAX_CHARS = 400;
const RANDOM = 15;
const LONGEST = 10;
/** Le righe con segnaposto entrano tutte, fino a questo tetto. */
const MAX_WITH_PLACEHOLDERS = 30;

const clip = (s: string) => (s.length > MAX_CHARS ? s.slice(0, MAX_CHARS) + '…' : s);

/**
 * Sceglie le coppie da conservare: tutte quelle con segnaposto (fino a 30),
 * le 10 più lunghe e 15 a caso, senza ripetizioni. Solo righe davvero scritte:
 * chi chiama passa le coppie che entrano nel gioco.
 */
export function buildSample(pairs: Iterable<SamplePair>, rng: () => number = Math.random): SamplePair[] {
  const all = [...pairs].filter(p => p.source.trim() && p.target.trim());
  const picked = new Set<number>();
  const take = (i: number) => { picked.add(i); };

  all.forEach((p, i) => {
    if (picked.size < MAX_WITH_PLACEHOLDERS && extractPlaceholders(p.source).length + extractPlaceholders(p.target).length > 0) take(i);
  });
  all.map((p, i) => [p.source.length, i] as const)
    .sort((a, b) => b[0] - a[0])
    .slice(0, LONGEST)
    .forEach(([, i]) => take(i));
  const rest = all.map((_, i) => i).filter(i => !picked.has(i));
  for (let n = 0; n < RANDOM && rest.length > 0; n++) {
    const j = Math.floor(rng() * rest.length);
    take(rest[j]);
    rest.splice(j, 1);
  }
  return [...picked].sort((a, b) => a - b).map(i => {
    const p = all[i];
    return { ...(p.key !== undefined ? { key: clip(p.key) } : {}), source: clip(p.source), target: clip(p.target) };
  });
}

/** Coppie da una mappa originale → tradotto (Hendrix, Godot). */
export function pairsFromMap(map: Record<string, string>): SamplePair[] {
  return Object.entries(map).filter(([s, t]) => t && t !== s).map(([source, target]) => ({ source, target }));
}

export type SampleFlag = 'placeholders' | 'lineBreaks' | 'echo';

/** I difetti di una coppia che si vedono senza giocare. */
export function sampleFlags(pair: SamplePair): SampleFlag[] {
  const flags: SampleFlag[] = [];
  const d = diffPlaceholders(pair.source, pair.target);
  if (d.missing.length > 0 || d.extra.length > 0) flags.push('placeholders');
  if (countLineBreaks(pair.source) !== countLineBreaks(pair.target)) flags.push('lineBreaks');
  if (pair.source.trim() === pair.target.trim()) flags.push('echo');
  return flags;
}

/** Caratteri del testo che il font del gioco non ha: a schermo diventano □. */
export function missingGlyphs(text: string, hasGlyph: (codePoint: number) => boolean): string[] {
  const out = new Set<string>();
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp < 0x20 || /\s/.test(ch)) continue;
    if (!hasGlyph(cp)) out.add(ch);
  }
  return [...out];
}
