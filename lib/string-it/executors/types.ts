// Esecutori dei metodi di String it (AR-01).
//
// Ogni metodo del piano diventa un esecutore con la stessa forma: riceve un
// contesto, fa il suo lavoro e restituisce un esito con i conteggi e il modello
// usato. La pagina del gioco resta l'unica a parlare con l'utente (toast,
// tracker, pannello), così lo stesso esecutore si prova con Vitest senza React.
//
// Si sposta un ramo di `startAutoTranslate` alla volta: il primo è Hendrix.

import type { MethodId } from '@/lib/string-it/plan';
import type { TranslationBackend } from '@/lib/translation-backend';
import type { RunCounts } from '@/lib/string-it/run-log';
import type { SamplePair } from '@/lib/string-it/sample';

export interface ExecutorProgress {
  phase: string;
  done: number;
  total: number;
}

export interface ExecutorContext {
  gamePath: string;
  gameId?: string;
  /** Codice minuscolo, es. "it". */
  targetLang: string;
  backend: TranslationBackend;
  onProgress: (p: ExecutorProgress) => void;
  /**
   * Traduzione fornita dalla pagina, per i metodi che non hanno una catena
   * propria (i metodi statici). `null` dove la traduzione non è arrivata;
   * `provider` è chi ha tradotto, per il referto; `rejectedIndexes` sono le righe
   * che il controllo finale ha rimandato all'originale (causa «tags»).
   */
  translate?: (texts: string[], source: string) => Promise<{ translations: (string | null)[]; provider?: string; rejectedIndexes?: number[] }>;
  /** Tetto alle stringhe nuove di questa passata (lotto di prova), dove il metodo lo supporta. */
  limit?: number;
}

export type MethodOutcome<R = undefined> =
  /**
   * Il metodo ha scritto nel gioco. `model` è chi ha tradotto (es. "ollama:gemma4:e4b");
   * `report` è il resoconto proprio del metodo, per i messaggi della pagina.
   */
  | ({ kind: 'written'; extracted: number; written: number; model?: string; report?: R; sample?: SamplePair[] } & Pick<RunCounts, 'unchanged' | 'byCause'>)
  /** Il metodo ha girato ma non c'era niente da scrivere. */
  | { kind: 'nothing'; reason: string }
  | { kind: 'error'; error: unknown };

export interface MethodExecutor<R = undefined> {
  id: MethodId;
  run(ctx: ExecutorContext): Promise<MethodOutcome<R>>;
}

/** Perché un metodo non ha scritto, in una riga per i log e i messaggi. */
export function outcomeReason(outcome: MethodOutcome<unknown>): string {
  if (outcome.kind === 'nothing') return outcome.reason;
  if (outcome.kind === 'error') return outcome.error instanceof Error ? outcome.error.message : String(outcome.error);
  return '';
}
