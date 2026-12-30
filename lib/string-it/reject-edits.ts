// Correzione a mano di una riga scartata (UI-11): finisce nel checkpoint della
// corsa, e il prossimo «String it» la scrive nel gioco.

import { invoke } from '@/lib/tauri-api';
import { acceptVisionaire } from '@/lib/string-it/visionaire-accept';
import type { RejectLine } from '@/lib/string-it/rejects';

export async function loadRejects(gameKey: string, startedAt: number): Promise<RejectLine[]> {
  return invoke<RejectLine[]>('load_run_rejects', { gameKey, startedAt }).catch(() => []);
}

/** false se la correzione rompe i codici della riga (o non la traduce). */
export async function saveRejectEdit(gamePath: string, line: RejectLine, text: string): Promise<boolean> {
  const out = text.trim();
  if (!line.lang || !out || acceptVisionaire(line.source, out) === null) return false;
  const inputPath = `${gamePath}/gamestringer_ckpt_${line.lang}.json`;
  // Se il checkpoint non si legge si esce con errore: riscriverlo da zero lo perderebbe.
  const rows = await invoke<{ id: string; original: string; translated: string; context: string }[]>('load_hendrix_translations', { inputPath });
  // L'id non numerico fa agganciare la riga per testo sorgente, a tutte le battute uguali.
  const id = `edit:${line.key}`;
  await invoke('save_hendrix_translations', {
    outputPath: inputPath,
    strings: [...rows.filter(r => r.id !== id), { id, original: line.source, translated: out, context: '' }],
  });
  return true;
}
