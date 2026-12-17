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
}

export type MethodOutcome =
  /** Il metodo ha scritto nel gioco. `model` è chi ha tradotto (es. "ollama:gemma4:e4b"). */
  | { kind: 'written'; extracted: number; written: number; model?: string }
  /** Il metodo ha girato ma non c'era niente da scrivere. */
  | { kind: 'nothing'; reason: string }
  | { kind: 'error'; error: unknown };

export interface MethodExecutor {
  id: MethodId;
  run(ctx: ExecutorContext): Promise<MethodOutcome>;
}
