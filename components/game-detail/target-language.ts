import { getCountryCode } from '@/components/ui/language-flags';

/** Lingue rilevate dai file più quelle dello store, senza ripetizioni. */
export function mergeGameLanguages(detected: string[], fromStore: string[]): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const l of [...detected, ...fromStore]) {
    const key = getCountryCode(l) ?? l.trim().toLowerCase();
    if (key && !seen.has(key)) { seen.add(key); merged.push(l.trim()); }
  }
  return merged;
}

/**
 * Il gioco ha già la lingua di destinazione?
 *
 * Le tabelle di localizzazione Unity stanno dentro data.unity3d, dove la
 * scansione dei file non arriva: le loro lingue le porta il piano.
 */
export function hasTargetLanguage(languages: string[], targetLang: string, unityLocLanguages: string[] = []): boolean {
  const targetCc = (getCountryCode(targetLang) ?? targetLang).toUpperCase();
  return languages.some(l => (getCountryCode(l) ?? '').toUpperCase() === targetCc)
    || unityLocLanguages.includes(targetLang.toLowerCase().split('-')[0]);
}

/**
 * Le lingue che lo store dichiara, dal testo di Steam (`supported_languages`):
 * senza tag HTML né asterischi. `null` se lo store non le dice.
 */
export function parseStoreLanguages(raw: unknown): string[] | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  return raw.split(',').map(s => s.replace(/<[^>]*>/g, '').replace(/\*/g, '').trim()).filter(Boolean);
}

/** Che cosa dice ciascuna fonte sulla lingua di destinazione (UI-04). */
export interface LanguagePresence {
  /** Il gioco ha la lingua per almeno una fonte. */
  present: boolean;
  /** Cosa dice lo store; `null` se lo store non elenca lingue. */
  store: boolean | null;
  /** Cosa dicono i file (scansione e tabelle Unity); `null` se non letti. */
  files: boolean | null;
  /** Quante lingue hanno i file, tabelle Unity comprese. */
  fileLanguages: number;
}

/**
 * Una sola risposta a «il gioco ha già la lingua?», con la sua fonte. Lo store
 * e i file possono non essere d'accordo (Lost Host Demo: «manca italiano» per
 * lo store, 14 lingue nei file): chi mostra la risposta mostra anche da dove
 * viene, invece di sceglierne una in silenzio.
 */
export function resolveLanguagePresence(
  targetLang: string,
  sources: { store?: string[] | null; files?: string[] | null; unityLocLanguages?: string[] | null },
): LanguagePresence {
  const store = sources.store && sources.store.length > 0 ? hasTargetLanguage(sources.store, targetLang) : null;
  const unity = sources.unityLocLanguages ?? [];
  const fileList = sources.files ?? null;
  const filesKnown = fileList !== null || unity.length > 0;
  const files = filesKnown ? hasTargetLanguage(fileList ?? [], targetLang, unity) : null;
  const fileLanguages = filesKnown
    ? new Set([...(fileList ?? []).map(l => (getCountryCode(l) ?? l.trim().toLowerCase())), ...unity.map(u => (getCountryCode(u) ?? u))]).size
    : 0;
  return { present: Boolean(store) || Boolean(files), store, files, fileLanguages };
}
