/**
 * Dice a Windows che una corsa è in corso (niente sospensione, avanzamento sulla
 * barra). Il conteggio serve perché due giochi possono girare insieme: si
 * rilascia solo quando è finita l'ultima. Fuori da Tauri non fa nulla.
 */
let running = 0;

// In coda: il rilascio non deve mai superare la richiesta.
let queue: Promise<unknown> = Promise.resolve();
function send(active: boolean, percent?: number, failed = false): void {
  queue = queue.then(async () => {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('run_presence', { active, percent: percent ?? null, ...(failed ? { failed } : {}) });
  }).catch(() => { /* la corsa non dipende da questo */ });
}

export async function withRunPresence<T>(run: () => Promise<T>): Promise<T> {
  running++;
  send(true);
  try {
    return await run();
  } finally {
    if (--running === 0) send(false);
  }
}

/** Barra rossa finché l'utente non torna alla finestra; niente se la sta già guardando. */
export function showRunFailed(): void {
  if (running > 0 || document.hasFocus()) return;
  send(false, undefined, true);
  window.addEventListener('focus', () => { if (running === 0) send(false); }, { once: true });
}

/** `progress` è il testo del pulsante, «fatte/totali»; il resto si ignora. */
export function reportRunProgress(progress: string): void {
  const m = /^(\d+)\/(\d+)$/.exec(progress);
  if (running === 0 || !m || Number(m[2]) === 0) return;
  send(true, Math.floor((100 * Number(m[1])) / Number(m[2])));
}
