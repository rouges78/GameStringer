/**
 * Descrizioni di gioco già tradotte: la scheda la chiede a ogni apertura e
 * Google risponde presto «troppe richieste» (429).
 */
function key(text: string, lang: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return `gs_desc_${lang}_${text.length}_${h.toString(36)}`;
}

/** Dopo un rifiuto si aspetta: richiedere subito allunga solo il blocco. */
const PAUSE_MS = 10 * 60 * 1000;
let failedAt = 0;
export const pauseDescriptions = (now = Date.now()) => { failedAt = now; };
export const descriptionsPaused = (now = Date.now()) => now - failedAt < PAUSE_MS;

export function loadDescription(text: string, lang: string): string | null {
  try { return localStorage.getItem(key(text, lang)); } catch { return null; }
}

export function saveDescription(text: string, lang: string, translated: string): void {
  try { localStorage.setItem(key(text, lang), translated); } catch { /* pieno: si richiederà */ }
}
