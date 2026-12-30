// Esito dell'ultima corsa di String it per un gioco, conservato tra le sessioni.
//
// Prima l'unica traccia di una corsa erano i toast: spariscono dopo pochi
// secondi e non dicono più cosa è stato tradotto, cosa no e come tornare
// indietro. Qui ogni messaggio della corsa viene anche registrato, e la scheda
// del gioco lo mostra in un pannello che resta.
//
// Il pannello vive in localStorage, ma ogni salvataggio va anche su disco
// (`run_report.rs`, %LOCALAPPDATA%/GameStringer/runs/): «Ripristina» non lo
// tocca e il referto resta leggibile anche fuori dall'app.

import { invoke, isTauri } from '@/lib/tauri-api';
import type { DisplayHint } from '@/lib/string-it/display-hint';
import type { MethodId, TranslationPlan } from '@/lib/string-it/plan';
import type { FolderSnapshot } from '@/lib/string-it/restore';
import type { SamplePair } from '@/lib/string-it/sample';

export type RunLogLevel = 'success' | 'error' | 'info' | 'warning';

export interface RunLogEntry {
  level: RunLogLevel;
  message: string;
  description?: string;
  /** Pagina da aprire per il passo successivo (es. l'OCR): il toast sparisce, il pannello no. */
  link?: { label: string; href: string };
  at: number;
}

/** Perché una stringa estratta non è entrata nel gioco. */
export type MissCause = 'incomplete' | 'tags' | 'untranslated' | 'tooLong';
export const MISS_CAUSES: MissCause[] = ['incomplete', 'tags', 'untranslated', 'tooLong'];

/**
 * Perché il filtro di un motore ha scartato una riga, con la stessa regola per
 * tutti: nessuna risposta (o `[ERRORE]`), la sorgente rimandata uguale,
 * altrimenti codici e tag che non combaciano.
 */
export function missCauseOf(original: string, raw: string | null | undefined): MissCause {
  const out = (raw ?? '').trim();
  if (!out || out.startsWith('[ERRORE]')) return 'incomplete';
  return out === original.trim() ? 'untranslated' : 'tags';
}

/**
 * Le risposte della catena AI. Una riga scaduta torna col testo di partenza:
 * qui diventa vuota, così conta come «senza risposta» e non come «non tradotta».
 */
export function chainAnswers(res: { translations: string[]; unansweredIndexes?: number[] }): string[] {
  const silent = new Set(res.unansweredIndexes ?? []);
  return res.translations.map((t, i) => (silent.has(i) ? '' : t));
}

/**
 * Somma per causa le righe rimaste senza traduzione: ognuna con l'ultima causa
 * vista, quelle mai tentate (Stop, freno, lotto di prova) come `incomplete`.
 * `undefined` se non ne manca nessuna.
 */
export function countMisses<K>(
  missing: Iterable<K>,
  lastMiss: Map<K, MissCause>,
): Partial<Record<MissCause, number>> | undefined {
  const byCause: Partial<Record<MissCause, number>> = {};
  let any = false;
  for (const k of missing) {
    const c = lastMiss.get(k) ?? 'incomplete';
    byCause[c] = (byCause[c] ?? 0) + 1;
    any = true;
  }
  return any ? byCause : undefined;
}

/** Quante stringhe la corsa ha estratto e quante sono entrate nel gioco. */
export interface RunCounts {
  extracted: number;
  written: number;
  /** Delle scritte, quante restano uguali di proposito (codici, nomi propri). */
  unchanged?: number;
  /**
   * Le mancanti divise per causa. Il ramo può contarle in un'altra unità
   * (righe uniche invece di messaggi): la barra usa solo le proporzioni.
   */
  byCause?: Partial<Record<MissCause, number>>;
}

/** Il piano con cui la corsa è partita: motore, fiducia e metodi in ordine. */
export interface RunPlanSummary {
  engine: string;
  confidence: number;
  /** Id dei metodi in ordine; quelli bloccati hanno ` (bloccato: motivo)`. */
  methods: string[];
}

export function summarizePlan(plan: TranslationPlan): RunPlanSummary {
  return {
    engine: plan.engine,
    confidence: plan.confidence,
    methods: plan.methods.map(m => (m.blocked_by ? `${m.id} (bloccato: ${m.blocked_by})` : m.id)),
  };
}

/** Com'è finita la corsa (AR-18). */
export type RunEnd = 'written' | 'nothing' | 'stopped' | 'error';

export interface RunResult {
  startedAt: number;
  /** Mancano se la corsa non è arrivata in fondo (app chiusa a metà). */
  outcome?: RunEnd;
  finishedAt?: number;
  /** Il metodo che ha scritto, o quello che si è fermato o rotto. */
  method?: MethodId;
  /** Righe al minuto, senza le riprese. */
  rate?: number;
  entries: RunLogEntry[];
  /** Piano letto all'avvio (AR-04): senza, il referto non dice perché ha scelto quel metodo. */
  plan?: RunPlanSummary;
  targetLang?: string;
  /** Cloud o locale, come scelto per il motore. Il nome esatto del modello lo decide ogni ramo. */
  backend?: 'cloud' | 'ollama';
  /** Chi ha tradotto davvero (es. "ollama:gemma4:e4b", "cloud:gemini"), dai rami passati agli esecutori (AR-01). */
  model?: string;
  /** Come vedere la traduzione nel gioco, se avviarlo non basta. */
  display?: DisplayHint;
  /** Assente nelle corse a runtime e in quelle che non misurano (vedi threshold.ts). */
  counts?: RunCounts;
  /** Foto della cartella del gioco presa all'avvio, per controllare il ripristino (AR-04). */
  snapshot?: FolderSnapshot;
  /** Una trentina di coppie scritte nel gioco, per vederle senza giocare (UI-05). */
  sample?: SamplePair[];
}

const KEY_PREFIX = 'gs.stringit.lastRun.';
const MAX_ENTRIES = 40;

export function loadRunResult(gameKey: string): RunResult | null {
  try {
    const raw = localStorage.getItem(KEY_PREFIX + gameKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RunResult;
    return Array.isArray(parsed?.entries) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveRunResult(gameKey: string, result: RunResult): void {
  try {
    localStorage.setItem(KEY_PREFIX + gameKey, JSON.stringify(result));
  } catch {
    // localStorage pieno o non disponibile: il pannello resta solo in memoria.
  }
  if (isTauri()) {
    invoke('save_run_report', { gameKey, report: result }).catch(() => {
      // Disco non scrivibile: resta la copia in localStorage.
    });
  }
}

/**
 * L'ultima corsa: il referto su disco se è almeno recente quanto la copia in
 * localStorage (che può mancare, es. dati del browser cancellati), altrimenti
 * la copia locale.
 */
export async function loadLatestRunResult(gameKey: string): Promise<RunResult | null> {
  const local = loadRunResult(gameKey);
  if (!isTauri()) return local;
  try {
    const disk = await invoke<RunResult | null>('load_last_run_report', { gameKey });
    if (disk && Array.isArray(disk.entries) && (!local || disk.startedAt >= local.startedAt)) return disk;
  } catch {
    // Comando non disponibile o file illeggibile: vale la copia locale.
  }
  return local;
}

export function runOutcome(end: { stopped: boolean; failed: boolean; exhausted: boolean }): RunEnd {
  if (end.stopped) return 'stopped';
  if (end.failed) return 'error';
  return end.exhausted ? 'nothing' : 'written';
}

export function finishRun(
  result: RunResult,
  end: { outcome: RunEnd; method?: MethodId; rate?: number },
  now = Date.now(),
): RunResult {
  return {
    ...result,
    outcome: end.outcome,
    finishedAt: now,
    ...(end.method && end.outcome !== 'nothing' ? { method: end.method } : {}),
    ...(end.rate ? { rate: end.rate } : {}),
  };
}

export function appendEntry(result: RunResult, entry: RunLogEntry): RunResult {
  return { ...result, entries: [...result.entries, entry].slice(-MAX_ENTRIES) };
}

function toText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return '';
}

/**
 * Azione di toast che porta a una pagina e che il pannello sa ripetere: oltre a
 * `label`/`onClick` (quello che sonner legge) porta con sé `href`, che
 * `recordingToast` salva nella riga della corsa.
 */
export function linkAction(label: string, href: string, navigate: (href: string) => void): { label: string; onClick: () => void } {
  return Object.assign({ label, onClick: () => navigate(href) }, { href });
}

function toLink(action: unknown): RunLogEntry['link'] {
  if (!action || typeof action !== 'object') return undefined;
  const { label, href } = action as { label?: unknown; href?: unknown };
  return typeof label === 'string' && typeof href === 'string' ? { label, href } : undefined;
}

type ToastFn = (message: unknown, options?: { description?: unknown; [k: string]: unknown }) => unknown;

interface ToastLike {
  (message: unknown, options?: { description?: unknown; [k: string]: unknown }): unknown;
  success: ToastFn;
  error: ToastFn;
  info: ToastFn;
  warning: ToastFn;
  loading: ToastFn;
  dismiss: (id?: string | number) => unknown;
}

/**
 * Un toast che, oltre a mostrarsi, passa a `record` i messaggi con un esito
 * (successo, errore, avviso, info). I `loading` restano solo a schermo.
 */
export function recordingToast<T extends object>(baseToast: T, record: (entry: RunLogEntry) => void): T {
  // Le firme di sonner sono più strette di ToastLike (messaggio ReactNode): qui
  // interessa solo inoltrare gli argomenti così come arrivano.
  const base = baseToast as unknown as ToastLike;
  const note = (level: RunLogLevel, message: unknown, options?: { description?: unknown; action?: unknown }) => {
    const text = toText(message);
    if (!text) return;
    const description = toText(options?.description);
    const link = toLink(options?.action);
    record({ level, message: text, ...(description ? { description } : {}), ...(link ? { link } : {}), at: Date.now() });
  };
  const wrap = (level: RunLogLevel): ToastFn => (message, options) => {
    note(level, message, options);
    return base[level](message, options);
  };
  // Il toast di sonner è anche una funzione: toast('…') = messaggio neutro.
  const plain: ToastFn = (message, options) => {
    note('info', message, options);
    return base(message, options);
  };
  return Object.assign(plain, base, {
    success: wrap('success'),
    error: wrap('error'),
    info: wrap('info'),
    warning: wrap('warning'),
  }) as unknown as T;
}
