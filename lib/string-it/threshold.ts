// La soglia «regge» di String it (accettata il 10/12/2026): un gioco regge se
// almeno il 95% delle stringhe che il metodo estrae entra nel gioco tradotto,
// se la traduzione si vede a schermo e se il ripristino lascia la cartella
// identica. Qui c'è solo la prima parte, l'unica che una corsa sa misurare da
// sola; le altre due restano al banco (docs/BANCO-STRING-IT.md).

import type { RunCounts } from '@/lib/string-it/run-log';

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
}

/** `null` quando non c'è niente da misurare (zero estratte, o traduzione a runtime). */
export function thresholdBar(counts: RunCounts | undefined): ThresholdBar | null {
  if (!counts || !(counts.extracted > 0)) return null;
  const written = Math.max(0, Math.min(counts.written, counts.extracted));
  const ratio = written / counts.extracted;
  return {
    ratio,
    filled: Math.floor(ratio * TICKS),
    goldTick: Math.round(HOLDS_AT * TICKS) - 1,
    holds: ratio >= HOLDS_AT,
  };
}
