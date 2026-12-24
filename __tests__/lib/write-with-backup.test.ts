/** «Applica al gioco» due volte: la copia dell'originale deve restare l'originale. */
import { describe, it, expect } from 'vitest';
import { writeWithBackup, BackupError } from '@/lib/services/write-with-backup';

const b = (s: string) => new TextEncoder().encode(s);

function disk(initial: Record<string, string>, failOn?: RegExp) {
  const files = new Map(Object.entries(initial).map(([k, v]) => [k, b(v)]));
  const fs = {
    exists: async (p: string | URL) => files.has(String(p)),
    readFile: async (p: string | URL) => files.get(String(p))!,
    writeFile: async (p: string | URL, d: unknown) => {
      if (failOn?.test(String(p))) throw new Error('disco pieno');
      files.set(String(p), d as Uint8Array);
    },
  } as unknown as Parameters<typeof writeWithBackup>[0];
  const dump = () => Object.fromEntries([...files].map(([k, v]) => [k.replace(/\.\d+\.bak$/, '.DATA.bak'), new TextDecoder().decode(v)]));
  return { fs, dump };
}

describe('writeWithBackup', () => {
  it('la prima volta copia l\'originale', async () => {
    const { fs, dump } = disk({ f: 'originale' });
    await writeWithBackup(fs, 'f', b('v1'));
    expect(dump()).toEqual({ f: 'v1', 'f.bak': 'originale' });
  });

  it('riapplicare la stessa traduzione non cambia nulla', async () => {
    const { fs, dump } = disk({ f: 'v1', 'f.bak': 'originale' });
    await writeWithBackup(fs, 'f', b('v1'));
    expect(dump()).toEqual({ f: 'v1', 'f.bak': 'originale' });
  });

  it('una traduzione nuova, o un gioco aggiornato, non tocca la prima copia', async () => {
    const { fs, dump } = disk({ f: 'aggiornato', 'f.bak': 'originale' });
    await writeWithBackup(fs, 'f', b('v2'));
    expect(dump()).toEqual({ f: 'v2', 'f.bak': 'originale', 'f.DATA.bak': 'aggiornato' });
  });

  it('dopo aver rimesso l\'originale non fa copie doppie', async () => {
    const { fs, dump } = disk({ f: 'originale', 'f.bak': 'originale' });
    await writeWithBackup(fs, 'f', b('v2'));
    expect(dump()).toEqual({ f: 'v2', 'f.bak': 'originale' });
  });

  it('se la copia fallisce il file del gioco non si tocca', async () => {
    const { fs, dump } = disk({ f: 'originale' }, /\.bak$/);
    await expect(writeWithBackup(fs, 'f', b('v1'))).rejects.toBeInstanceOf(BackupError);
    expect(dump()).toEqual({ f: 'originale' });
  });

  it('un file nuovo non crea copie', async () => {
    const { fs, dump } = disk({});
    await writeWithBackup(fs, 'f', b('v1'));
    expect(dump()).toEqual({ f: 'v1' });
  });
});
