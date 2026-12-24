// Cosa dire quando una corsa di String it finisce e nessuno sta guardando (IN-08).

import type { RunResult } from '@/lib/string-it/run-log';
import { thresholdBar } from '@/lib/string-it/threshold';

export interface RunEndNotice {
  failed: boolean;
  title: string;
  body: string;
}

/**
 * L'ultimo messaggio della corsa è il suo esito: errore, o scritto nel gioco.
 * `null` quando non c'è niente da annunciare (stop dell'utente, nessun metodo).
 */
export function runEndNotice(run: RunResult | null, gameName: string, t: (key: string) => string): RunEndNotice | null {
  const last = run?.entries.at(-1);
  if (!run || !last || last.level === 'info') return null;
  const failed = last.level === 'error';
  const bar = failed ? null : thresholdBar(run.counts);
  const detail = bar
    ? t(bar.holds ? 'stringItResult.thresholdHolds' : 'stringItResult.thresholdShort')
      .replace('{written}', run.counts!.written.toLocaleString())
      .replace('{extracted}', run.counts!.extracted.toLocaleString())
      .replace('{pct}', String(Math.floor(bar.ratio * 100)))
    : last.description ?? '';
  return { failed, title: gameName, body: [last.message, detail].filter(Boolean).join('\n').slice(0, 240) };
}
