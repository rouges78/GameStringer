/**
 * Metodo `unreal-language-table` del piano di String it: giochi Unreal senza
 * `.locres` propri che tengono i testi in un DataTable con una colonna per
 * lingua (DREAD FLATS). La traduzione va nella colonna inglese, in un
 * contenitore `_P` che sostituisce la tabella; il giocatore tiene l'inglese.
 *
 * Il lavoro sui file lo fa Rust (src-tauri/src/commands/unreal_language_table.rs);
 * passi e regole sono quelli del metodo statico Unity.
 */
import { invoke } from '@/lib/tauri-api';
import {
  runUnityStaticTranslation,
  type UnityStaticDeps,
  type UnityStaticEntry,
  type UnityStaticOptions,
  type UnityStaticOutcome,
} from '@/lib/string-it/unity-static';

export interface UeLangTableProbe {
  tables: { path: string; rows: number; languages: number; texts: number }[];
  entries: UnityStaticEntry[];
  source_language: string;
  /** La lingua da tenere in gioco per vedere la traduzione. */
  select_language: string;
  packages_scanned: number;
}

export interface UeLangTableReport {
  strings_replaced: number;
  tables_changed: number;
  files: string[];
  select_language: string;
  ue_version: string;
}

const tauriDeps: UnityStaticDeps<UeLangTableProbe, UeLangTableReport> = {
  probe: gamePath => invoke<UeLangTableProbe>('unreal_language_table_probe', { gamePath }),
  apply: (gamePath, targetLang, translations) =>
    invoke<UeLangTableReport>('unreal_language_table_apply', { gamePath, targetLang, translations }),
};

export function runUnrealLanguageTable(
  options: UnityStaticOptions<UeLangTableProbe, UeLangTableReport>,
): Promise<UnityStaticOutcome<UeLangTableProbe, UeLangTableReport>> {
  return runUnityStaticTranslation({ ...options, deps: options.deps ?? tauriDeps });
}
