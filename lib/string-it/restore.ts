/**
 * Annulla String it: wrapper dei comandi Rust in
 * src-tauri/src/commands/string_it_restore.rs.
 *
 * `probeStringItRestore` non tocca nulla e dice cosa si può annullare (per
 * mostrare o nascondere il pulsante); `restoreStringIt` lo annulla e riporta,
 * metodo per metodo, cosa ha ripristinato, cosa ha lasciato a mano e perché.
 */
import { invoke } from '@/lib/tauri-api';

/** Metodo del piano di String it (unreal-locres, renpy, rpgmaker, …). */
export interface RestoreMethodDetail {
  method: string;
  detail: string;
}

export interface RestoreMethodReason {
  method: string;
  reason: string;
}

export interface RestoreMethodError {
  method: string;
  error: string;
}

export interface StringItRestoreProbe {
  /** Metodi con qualcosa che GameStringer può annullare da solo. */
  restorable: RestoreMethodDetail[];
  /** Cose trovate che non si annullano da sole (non provate nostre). */
  manual: RestoreMethodReason[];
}

export interface StringItRestoreReport {
  restored: RestoreMethodDetail[];
  skipped: RestoreMethodReason[];
  errors: RestoreMethodError[];
}

/** Traduzioni di una corsa precedente, messe da parte dal ripristino. */
export interface ParkedCheckpoint {
  rows: number;
  /** Secondi dall'epoca. */
  savedAt: number;
}

export function findParkedCheckpoint(gamePath: string, lang: string): Promise<ParkedCheckpoint | null> {
  return invoke<ParkedCheckpoint | null>('find_parked_checkpoint', { gamePath, lang });
}

export function reuseParkedCheckpoint(gamePath: string, lang: string): Promise<void> {
  return invoke<void>('reuse_parked_checkpoint', { gamePath, lang });
}

export function probeStringItRestore(gamePath: string): Promise<StringItRestoreProbe> {
  return invoke<StringItRestoreProbe>('string_it_restore_probe', { gamePath });
}

export function restoreStringIt(gamePath: string): Promise<StringItRestoreReport> {
  return invoke<StringItRestoreReport>('string_it_restore', { gamePath });
}

/** Foto della cartella del gioco prima di String it: percorso e dimensione di ogni file (AR-04). */
export interface FolderSnapshot {
  files: number;
  bytes: number;
  takenAt: number;
  /** `false`: il gioco aveva già file nostri, vale la foto pulita di una corsa precedente. */
  fresh: boolean;
}

/** La cartella dopo il ripristino, confrontata con la foto. */
export interface FolderDiff {
  takenAt: number;
  files: number;
  added: number;
  removed: number;
  changed: number;
  /** `+ percorso`, `- percorso`, `~ percorso` (dimensione diversa); i primi 12. */
  examples: string[];
}

/** `null` se il gioco ha già file nostri e non esiste una foto pulita. */
export function snapshotGameFolder(gameKey: string, gamePath: string): Promise<FolderSnapshot | null> {
  return invoke<FolderSnapshot | null>('snapshot_game_folder', { gameKey, gamePath });
}

/** `null` se per il gioco non c'è una foto. */
export function compareGameFolder(gameKey: string, gamePath: string): Promise<FolderDiff | null> {
  return invoke<FolderDiff | null>('compare_game_folder', { gameKey, gamePath });
}

/** Il gioco visto da Steam (appmanifest_*.acf). */
export interface SteamAppState {
  appId: string;
  buildId: string | null;
  fullyInstalled: boolean;
  /** Lingua con cui Steam avvia il gioco (UserConfig.language). */
  language: string | null;
  /** Punto del content_log da cui leggere la verifica. */
  logOffset: number;
}

export interface SteamValidation {
  started: boolean;
  finished: boolean;
  result: string | null;
  /** File che Steam ha corretto durante la verifica. */
  fixes: string[];
}

/** `null` se il gioco non sta in una libreria Steam. */
export function steamAppState(gamePath: string): Promise<SteamAppState | null> {
  return invoke<SteamAppState | null>('string_it_steam_state', { gamePath });
}

export function steamValidation(gamePath: string, logOffset: number): Promise<SteamValidation | null> {
  return invoke<SteamValidation | null>('string_it_steam_validation', { gamePath, logOffset });
}
