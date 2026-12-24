/**
 * Scrive un file nella cartella di un gioco senza mai perdere ciò che c'era.
 *
 * `<file>.bak` è la prima versione trovata e non si sovrascrive: riapplicando,
 * il file sul posto è già tradotto e prenderebbe il posto dell'originale. Se il
 * contenuto attuale non è in quella copia (gioco aggiornato, o traduzione
 * precedente: da qui non si distinguono) se ne fa un'altra con la data.
 */
type Fs = Pick<typeof import('@tauri-apps/plugin-fs'), 'exists' | 'readFile' | 'writeFile'>;

/** La copia non è riuscita: il file del gioco non è stato toccato. */
export class BackupError extends Error {}

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

export async function writeWithBackup(fs: Fs, target: string, bytes: Uint8Array): Promise<void> {
  try {
    if (await fs.exists(target)) {
      const current = await fs.readFile(target);
      if (same(current, bytes)) return;
      const first = `${target}.bak`;
      const taken = await fs.exists(first);
      if (!taken || !same(await fs.readFile(first), current)) {
        const copy = taken ? `${target}.${Date.now()}.bak` : first;
        await fs.writeFile(copy, current);
        if (!same(await fs.readFile(copy), current)) throw new Error(`copia incompleta: ${copy}`);
      }
    }
  } catch (e) {
    throw new BackupError(String(e));
  }
  await fs.writeFile(target, bytes);
}
