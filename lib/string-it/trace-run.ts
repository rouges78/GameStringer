// Il giro del Tracciante (SG-01): codici nel gioco al posto dei testi, gioco
// avviato, schermo letto finché l'utente non lo chiude, file originali rimessi.
//
// Il ripristino annulla TUTTO quello che GameStringer ha scritto nel gioco:
// per questo si parte solo se il gioco è pulito, o si perderebbe una traduzione.

import { invoke } from '@/lib/tauri-api';
import type { MethodId, TranslationPlan } from '@/lib/string-it/plan';
import type { MethodExecutor } from '@/lib/string-it/executors/types';
import { outcomeReason } from '@/lib/string-it/executors/types';
import { unityStaticExecutor, unrealLanguageTableExecutor } from '@/lib/string-it/executors/static-tables';
import { unrealLocresExecutor } from '@/lib/string-it/executors/unreal-locres';
import { NOT_SEEN } from '@/lib/string-it/trace-order';
import { compareGameFolder, probeStringItRestore, restoreStringIt, snapshotGameFolder, type FolderDiff } from '@/lib/string-it/restore';
import { createTracer, type TraceHit } from '@/lib/string-it/tracer';

const EXECUTORS: Partial<Record<MethodId, MethodExecutor<unknown>>> = {
  'unity-loc-tables': unityStaticExecutor as MethodExecutor<unknown>,
  'unreal-language-table': unrealLanguageTableExecutor as MethodExecutor<unknown>,
  'unreal-locres': unrealLocresExecutor as MethodExecutor<unknown>,
};

/**
 * I metodi che si possono tracciare, nell'ordine del piano: quelli già provati e
 * non visti sono in fondo, ma si possono riprovare. Mai con un anti-cheat.
 */
export function traceableMethods(plan: TranslationPlan | null | undefined): MethodId[] {
  if (!plan || plan.anti_cheat) return [];
  return plan.methods
    .filter(m => !m.blocked_by && (!m.skip_reason || m.skip_reason === NOT_SEEN) && EXECUTORS[m.id])
    .map(m => m.id);
}

export interface GameWindow { hwnd: number; title: string; class_name: string; exe?: string | null }

const winPath = (p: string) => p.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();

/**
 * La finestra di QUESTO gioco: classe di un motore e programma dentro la sua
 * cartella. La classe da sola non basta, Unreal Editor usa la stessa.
 */
const gameWindowOf = (gamePath: string) => {
  const dir = winPath(gamePath) + '\\';
  return (w: GameWindow) => /^(UnrealWindow|UnityWndClass)$/i.test(w.class_name) && winPath(w.exe ?? '').startsWith(dir);
};

const tauriDeps = {
  windows: () => invoke<GameWindow[]>('list_capture_windows'),
  running: (gamePath: string) => invoke<boolean>('is_game_running', { gamePath }),
  readWindow: (hwnd: number) => invoke<string[]>('read_window_text', { hwnd, language: 'en' }),
  launch: async (appId: string) => {
    const r = await invoke<{ success: boolean; message: string }>('launch_steam_game', { appId });
    if (!r.success) throw new Error(r.message);
  },
  sleep: (ms: number) => new Promise<void>(r => setTimeout(r, ms)),
};
export type TraceDeps = typeof tauriDeps;

export type TracePhase = 'writing' | 'waiting' | 'reading' | 'restoring';

export interface TraceResult {
  /** `not-clean` e `game-open`: niente è stato scritto. */
  status: 'read' | 'nothing' | 'no-window' | 'not-clean' | 'game-open' | 'error';
  method?: MethodId;
  hits: TraceHit[];
  /** Schermate in cui l'OCR ha letto qualcosa: con zero, «nessun codice» non dice niente. */
  screens?: number;
  reason?: string;
  /** Presente se si è scritto: errore del ripristino, o confronto con la foto. */
  restore?: { error?: string; diff: FolderDiff | null };
}

const POLL_MS = 1500;
const WINDOW_TRIES = 120;
const RESTORE_TRIES = 6;

/** Il gioco appena chiuso può tenere i file occupati per qualche secondo. */
async function putBack(gameKey: string, gamePath: string, deps: TraceDeps): Promise<TraceResult['restore']> {
  let error = '';
  for (let i = 0; i < RESTORE_TRIES; i++) {
    if (i > 0) await deps.sleep(3000);
    try {
      const report = await restoreStringIt(gamePath);
      const left = (await probeStringItRestore(gamePath)).restorable;
      if (left.length === 0) return { diff: await compareGameFolder(gameKey, gamePath).catch(() => null) };
      error = report.errors.map(e => e.error).join(' · ') || left.map(l => l.detail).join(' · ');
    } catch (e: unknown) {
      error = String(e);
    }
  }
  return { error, diff: null };
}

export async function runTrace(opts: {
  gamePath: string;
  gameKey: string;
  appId: string;
  targetLang: string;
  methods: MethodId[];
  onPhase: (phase: TracePhase, seen: number) => void;
  deps?: TraceDeps;
}): Promise<TraceResult> {
  const { gamePath, gameKey, onPhase } = opts;
  const deps = opts.deps ?? tauriDeps;
  const hits: TraceHit[] = [];
  const isGameWindow = gameWindowOf(gamePath);

  if (await deps.running(gamePath)) return { status: 'game-open', hits };
  if ((await probeStringItRestore(gamePath)).restorable.length > 0) return { status: 'not-clean', hits };
  if (!(await snapshotGameFolder(gameKey, gamePath))) return { status: 'not-clean', hits };

  const tracer = createTracer();
  let result: TraceResult = { status: 'nothing', hits };
  try {
    onPhase('writing', 0);
    // Un metodo per volta: due scritture insieme possono coprirsi a vicenda.
    for (const id of opts.methods) {
      const outcome = await EXECUTORS[id]!.run({
        gamePath, targetLang: opts.targetLang, backend: 'cloud', translate: tracer.translateFor(id), onProgress: () => {},
      });
      if (outcome.kind === 'nothing') { result = { status: 'nothing', method: id, reason: outcomeReason(outcome), hits }; continue; }
      if (outcome.kind === 'error') { result = { status: 'error', method: id, reason: outcomeReason(outcome), hits }; break; }

      onPhase('waiting', 0);
      await deps.launch(opts.appId);
      let win: GameWindow | undefined;
      for (let i = 0; i < WINDOW_TRIES && !win; i++) {
        await deps.sleep(POLL_MS);
        win = (await deps.windows()).find(isGameWindow);
      }
      if (!win) { result = { status: 'no-window', method: id, hits }; break; }

      // Si legge finché il gioco gira: l'utente va per i menu. Chiuso vuol dire
      // nessun programma del gioco due volte di fila; ridotto a icona la finestra
      // sparisce dall'elenco, ma il gioco è aperto e tiene i file.
      onPhase('reading', 0);
      let screens = 0;
      for (let gone = 0; gone < 2;) {
        if (await deps.running(gamePath)) {
          gone = 0;
          const now = (await deps.windows()).find(isGameWindow);
          // Una cattura mancata (schermo nero, finestra assente) non ferma il giro.
          const lines = now ? await deps.readWindow(now.hwnd).catch(() => []) : [];
          if (lines.some(l => l.trim())) screens++;
          const fresh = tracer.read(lines);
          if (fresh.length > 0) { hits.push(...fresh); onPhase('reading', hits.length); }
        } else {
          gone++;
        }
        await deps.sleep(POLL_MS);
      }
      result = { status: 'read', method: id, hits, screens };
      break;
    }
  } catch (e: unknown) {
    result = { status: 'error', method: result.method, reason: e instanceof Error ? e.message : String(e), hits };
  }

  // Si guarda sempre: anche un metodo fallito può aver lasciato qualcosa.
  onPhase('restoring', hits.length);
  return { ...result, restore: await putBack(gameKey, gamePath, deps) };
}
