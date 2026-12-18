// La soglia «regge» di String it (accettata il 10/12/2026): un gioco regge se
// almeno il 95% delle stringhe che il metodo estrae entra nel gioco tradotto,
// se la traduzione si vede a schermo e se il ripristino lascia la cartella
// identica. Qui c'è solo la prima parte, l'unica che una corsa sa misurare da
// sola; le altre due restano al banco (docs/BANCO-STRING-IT.md).

import { MISS_CAUSES, type MissCause, type RunCounts } from '@/lib/string-it/run-log';

export const HOLDS_AT = 0.95;
export const TICKS = 20;

export interface ThresholdBar {
  /** Frazione scritta, 0–1. */
  ratio: number;
  /** Tacche piene su `TICKS`, arrotondate per difetto: 94,9% non riempie la 19ª. */
  filled: number;
  /** Indice (0-based) della tacca d'oro, quella che segna il 95%. */
  goldTick: number;
  holds: boolean;
  /** Delle tacche piene, quante sono stringhe rimaste uguali di proposito. */
  unchangedTicks: number;
  /** Le tacche vuote, una per una: la causa se il ramo l'ha detta, altrimenti null. */
  missTicks: (MissCause | null)[];
}

/** Divide `n` tacche secondo i pesi, col metodo dei resti più grandi. */
function apportion(n: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (n <= 0 || sum <= 0) return weights.map(() => 0);
  const exact = weights.map(w => (w / sum) * n);
  const out = exact.map(Math.floor);
  const order = exact.map((e, i) => [e - out[i], i] as const).sort((a, b) => b[0] - a[0]);
  for (let k = 0, left = n - out.reduce((a, b) => a + b, 0); k < left; k++) out[order[k][1]]++;
  return out;
}

/** `null` quando non c'è niente da misurare (zero estratte, o traduzione a runtime). */
export function thresholdBar(counts: RunCounts | undefined): ThresholdBar | null {
  if (!counts || !(counts.extracted > 0)) return null;
  const written = Math.max(0, Math.min(counts.written, counts.extracted));
  const ratio = written / counts.extracted;
  const filled = Math.floor(ratio * TICKS);
  const unchanged = Math.max(0, Math.min(counts.unchanged ?? 0, written));
  const unchangedTicks = written > 0 ? Math.min(filled, Math.round((unchanged / counts.extracted) * TICKS)) : 0;
  const causes = MISS_CAUSES.filter(c => (counts.byCause?.[c] ?? 0) > 0);
  const missTicks: (MissCause | null)[] = [];
  const shares = apportion(TICKS - filled, causes.map(c => counts.byCause![c]!));
  causes.forEach((c, i) => { for (let k = 0; k < shares[i]; k++) missTicks.push(c); });
  while (missTicks.length < TICKS - filled) missTicks.push(null);
  return {
    ratio,
    filled,
    goldTick: Math.round(HOLDS_AT * TICKS) - 1,
    holds: ratio >= HOLDS_AT,
    unchangedTicks,
    missTicks,
  };
}
