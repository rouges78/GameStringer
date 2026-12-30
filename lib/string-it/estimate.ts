// Stima della durata prima di partire (UI-07): la velocità è quella misurata
// nelle corse su questa macchina, per motore.

const KEY = 'gs.stringit.rate.';
/** Sotto, la misura è rumore. */
const MIN_MS = 30_000;
const MIN_LINES = 20;

let lastRate: number | undefined;

/** La velocità misurata dall'ultima corsa, per il referto: si legge una volta. */
export function takeRate(): number | undefined {
  const rate = lastRate;
  lastRate = undefined;
  return rate;
}

/** Salva le righe al minuto fra il primo e l'ultimo avanzamento: le riprese non contano. */
export function saveRate(engineId: string, lines: number, ms: number): void {
  if (ms < MIN_MS || lines < MIN_LINES) return;
  lastRate = Math.round((lines * 60_000) / ms);
  try {
    localStorage.setItem(KEY + engineId, String(lastRate));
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
