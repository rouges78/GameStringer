// Scatola nera degli scarti (FN-09): cosa ha risposto il modello sulle righe
// rimaste fuori. Il testo dei giochi resta nei dati dell'app.

import type { MissCause } from '@/lib/string-it/run-log';

export interface RejectLine {
  key: string;
  source: string;
  raw: string;
  rule: MissCause;
  /** Quante righe del gioco hanno questo testo. */
  rows: number;
  /** Lingua di destinazione della corsa: dice quale checkpoint correggere. */
  lang?: string;
}

/** Ripassa le risposte registrate nel filtro di oggi. */
export function replayRejects(lines: RejectLine[], accept: (source: string, raw: string) => string | null) {
  const saved = lines.filter(l => {
    const out = l.raw.trim();
    return out !== '' && !out.startsWith('[ERRORE]') && accept(l.source, out) !== null;
  });
  const count = (list: RejectLine[]) => list.reduce((n, l) => n + l.rows, 0);
  return { rejected: count(lines), saved: count(saved), lines: saved };
}
