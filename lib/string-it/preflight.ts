/**
 * Prova a secco di String it: prima di tradurre tutto e scrivere nei file del
 * gioco, si traducono 20 righe vere col traduttore scelto e si guarda l'esito.
 *
 * Esiste perché un traduttore che non va lo si scopriva dopo aver scritto:
 * Hendrix, Visionaire e Ren'Py applicano a blocchi durante la traduzione, e
 * RPG Maker dopo tre blocchi vuoti applicava comunque quel che aveva. Con la
 * prova il giro si ferma prima di toccare un file e dice perché. Le righe
 * della prova accettate non vanno perse: il chiamante le tiene come tradotte.
 */

export const PREFLIGHT_SIZE = 20;

export type PreflightReason =
  /** Nessuna risposta utile: traduttore spento, senza credito, errore. */
  | 'translator-failed'
  /** Il traduttore restituisce il testo com'era: lingua di partenza sbagliata o già tradotto. */
  | 'unchanged'
  /** Risposte rifiutate dai controlli del motore (codici o segnaposto rotti). */
  | 'rejected';

export interface PreflightVerdict {
  ok: boolean;
  reason: PreflightReason | null;
  tried: number;
  /** Tradotte, diverse dall'originale e accettate dai controlli del motore. */
  accepted: number;
  failed: number;
  unchanged: number;
  rejected: number;
  /** Primo errore del traduttore, se c'è stato. */
  error?: string;
}

export class PreflightError extends Error {
  constructor(public verdict: PreflightVerdict) {
    super(`Prova a secco fallita (${verdict.reason}): ${verdict.accepted}/${verdict.tried} righe accettate`
      + (verdict.error ? ` — ${verdict.error}` : ''));
    this.name = 'PreflightError';
  }
}

/** Fino a `n` voci distribuite lungo la lista, non solo le prime. */
export function pickPreflightSample<T>(items: T[], n: number = PREFLIGHT_SIZE): T[] {
  if (items.length <= n) return items.slice();
  const picked: T[] = [];
  for (let i = 0; i < n; i++) picked.push(items[Math.floor((i * items.length) / n)]);
  return picked;
}

function isFailure(out: string | null | undefined): boolean {
  const s = (out ?? '').trim();
  return !s || s.startsWith('[ERRORE]');
}

/**
 * Il verdetto: va bene se almeno metà delle righe è tradotta e accettata.
 * Sotto, il motivo è quello che pesa di più.
 */
/**
 * `accept` è la validazione del motore: restituisce il testo da tenere
 * (eventualmente sistemato) o `null` se la riga va rifiutata.
 */
export type PreflightAccept = (src: string, out: string) => string | null;

export function judgePreflight(
  sources: string[],
  outs: (string | null | undefined)[],
  accept: PreflightAccept,
  error?: string,
): PreflightVerdict {
  let accepted = 0, failed = 0, unchanged = 0, rejected = 0;
  sources.forEach((src, i) => {
    const out = outs[i];
    if (isFailure(out)) failed++;
    else if (out!.trim() === src.trim()) unchanged++;
    else if (accept(src, out!.trim()) !== null) accepted++;
    else rejected++;
  });
  const tried = sources.length;
  const ok = tried === 0 || accepted * 2 >= tried;
  let reason: PreflightReason | null = null;
  if (!ok) {
    if (failed === tried) reason = 'translator-failed';
    else if (unchanged >= rejected && unchanged >= failed) reason = 'unchanged';
    else if (rejected >= failed) reason = 'rejected';
    else reason = 'translator-failed';
  }
  return { ok, reason, tried, accepted, failed, unchanged, rejected, ...(error ? { error } : {}) };
}

/**
 * Traduce il campione con la stessa funzione del giro vero e lo giudica.
 * Lancia `PreflightError` se non va; altrimenti restituisce le coppie
 * originale→tradotto accettate delle righe ancora da fare, da tenere come fatte.
 *
 * `done` sono le righe già tradotte da una corsa precedente (checkpoint). In
 * una ripresa le righe rimaste sono quelle che il traduttore ha già mancato:
 * nomi propri che restano uguali, righe piene di codici. Un campione preso
 * solo da lì boccia un traduttore che funziona (Look Outside, 16/12/2026:
 * 1.629 righe rimaste su 21.081, 1 tradotta su 20, corsa fermata). La prova
 * deve dire se il traduttore va, quindi pesca da tutte le righe del gioco.
 */
export async function runPreflight(
  pending: string[],
  translate: (texts: string[]) => Promise<(string | null | undefined)[]>,
  accept: PreflightAccept,
  done: string[] = [],
  n: number = PREFLIGHT_SIZE,
): Promise<{ verdict: PreflightVerdict; translated: Map<string, string> }> {
  const todo = new Set(pending);
  const sample = pickPreflightSample(Array.from(new Set([...pending, ...done])), n);
  let outs: (string | null | undefined)[] = [];
  let error: string | undefined;
  try {
    outs = await translate(sample);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const verdict = judgePreflight(sample, outs, accept, error);
  if (!verdict.ok) throw new PreflightError(verdict);
  const translated = new Map<string, string>();
  sample.forEach((src, i) => {
    const out = (outs[i] ?? '').trim();
    const kept = isFailure(out) ? null : accept(src, out);
    if (kept !== null && todo.has(src)) translated.set(src, kept);
  });
  return { verdict, translated };
}
