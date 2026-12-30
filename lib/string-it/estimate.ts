// Stima della durata prima di partire (UI-07): la velocità è quella misurata
// nelle corse su questa macchina, per motore.

// v2: le misure di prima del 30/12/2026 contavano anche le riprese di soli scarti.
const KEY = 'gs.stringit.rate.v2.';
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

/**
 * Salva le righe al minuto fra il primo e l'ultimo avanzamento: le riprese non contano.
 * `missing` sono le righe che mancavano, se la corsa è arrivata in fondo: `lines`
 * conta solo le accettate, e se ne è entrata meno di metà la misura è degli scarti.
 */
export function saveRate(engineId: string, lines: number, ms: number, missing = 0): void {
  if (ms < MIN_MS || lines < MIN_LINES || lines < missing / 2) return;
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
