// Stima della durata prima di partire (UI-07): la velocità è quella misurata
// nelle corse su questa macchina, per motore.

const KEY = 'gs.stringit.rate.';
/** Sotto, la misura è rumore. */
const MIN_MS = 30_000;
const MIN_LINES = 20;

/** Salva le righe al minuto fra il primo e l'ultimo avanzamento: le riprese non contano. */
export function saveRate(engineId: string, lines: number, ms: number): void {
  if (ms < MIN_MS || lines < MIN_LINES) return;
  try {
    localStorage.setItem(KEY + engineId, String(Math.round((lines * 60_000) / ms)));
  } catch { /* senza archivio non si stima */ }
}

export function loadRate(engineId: string): number | null {
  try {
    const n = Number(localStorage.getItem(KEY + engineId));
    return n > 0 ? n : null;
  } catch {
    return null;
  }
}

export function estimateMinutes(lines: number, perMinute: number): number {
  return Math.max(1, Math.ceil(lines / perMinute));
}
