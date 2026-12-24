/**
 * Voci di menu comuni a quasi tutti i giochi, con la traduzione già decisa.
 *
 * PERCHÉ: una parola isolata non dà contesto al modello. Su DREAD FLATS (23/12/2026)
 * «Display» diventava «Visualizza», «Medium» «Media difficoltà» e «Borderless»
 * «Schermo intero», uguale a «Fullscreen». Qui la voce INTERA, se combacia, non
 * passa dal modello. Sono termini generici d'interfaccia: niente frasi di giochi.
 *
 * Solo inglese → italiano: le altre lingue continuano a passare dal modello.
 */

/** Voci che fuori da un menu non si incontrano: valgono sempre. */
const SURE: Record<string, string> = {
  'fullscreen': 'Schermo intero',
  'full screen': 'Schermo intero',
  'windowed': 'Finestra',
  'borderless': 'Senza bordi',
  'borderless window': 'Finestra senza bordi',
  'borderless windowed': 'Finestra senza bordi',
  'windowed borderless': 'Finestra senza bordi',
  'display mode': 'Modalità schermo',
  'window mode': 'Modalità finestra',
  'screen resolution': 'Risoluzione schermo',
  'resolution': 'Risoluzione',
  'graphics': 'Grafica',
  'graphics quality': 'Qualità grafica',
  'texture quality': 'Qualità texture',
  'shadow quality': 'Qualità ombre',
  'anti-aliasing': 'Anti-aliasing',
  'motion blur': 'Sfocatura movimento',
  'field of view': 'Campo visivo',
  'fps': 'FPS',
  'v-sync': 'V-Sync',
  'vsync': 'V-Sync',
  'brightness': 'Luminosità',
  'main menu': 'Menu principale',
  'settings': 'Impostazioni',
  'options': 'Opzioni',
  'audio settings': 'Impostazioni audio',
  'video settings': 'Impostazioni video',
  'graphics settings': 'Impostazioni grafiche',
  'master volume': 'Volume generale',
  'music volume': 'Volume musica',
  'sfx volume': 'Volume effetti',
  'mouse sensitivity': 'Sensibilità mouse',
  'invert y axis': 'Inverti asse Y',
  'invert y-axis': 'Inverti asse Y',
  'camera shake': 'Vibrazione telecamera',
  'subtitles': 'Sottotitoli',
  'new game': 'Nuova partita',
  'load game': 'Carica partita',
  'save game': 'Salva partita',
  'quit game': 'Esci dal gioco',
  'exit game': 'Esci dal gioco',
};

/** Parole comuni anche nei dialoghi: valgono solo in mezzo ad altre voci di menu. */
const IN_MENU: Record<string, string> = {
  'display': 'Schermo',
  'volume': 'Volume',
  'low': 'Basso',
  'medium': 'Medio',
  'high': 'Alto',
  'very high': 'Molto alto',
  'ultra': 'Ultra',
  'yes': 'Sì',
  'no': 'No', // da solo il modello lo rendeva «Nessuno» («Esci dal gioco?», Blake Manor)
  'on': 'Attivato',
  'off': 'Disattivato',
  'back': 'Indietro',
  'play': 'Gioca',
  'continue': 'Continua',
  'resume': 'Riprendi',
  'confirm': 'Conferma',
  'cancel': 'Annulla',
  'apply': 'Applica',
  'language': 'Lingua',
  'controls': 'Comandi',
  'credits': 'Riconoscimenti',
  'quit': 'Esci',
  'exit': 'Esci',
};

/** Quante altre voci di menu servono nello stesso gruppo perché una parola comune sia «di menu». */
const MIN_COMPANY = 2;

const lookup = (table: Record<string, string>, key: string): string | undefined =>
  Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;

/**
 * Vero se la voce è di menu e nella lingua d'arrivo si scrive uguale (FPS,
 * Volume): rimasta com'era, è giusta e non va contata fra le mancanti.
 */
export function isSameInTarget(text: string, targetLanguage: string): boolean {
  if (!/^it/i.test(targetLanguage)) return false;
  const key = text.trim().toLowerCase();
  return (lookup(SURE, key) ?? lookup(IN_MENU, key))?.toLowerCase() === key;
}

/**
 * Traduzioni già decise per le voci di `texts`, per posizione.
 * `glossaryHint` è il glossario dell'utente: un termine che compare lì lo decide lui.
 */
export function menuTermTranslations(
  texts: string[],
  sourceLanguage: string | undefined,
  targetLanguage: string,
  glossaryHint?: string,
): Map<number, string> {
  const found = new Map<number, string>();
  if (!/^(en|auto)/i.test(sourceLanguage || 'en') || !/^it/i.test(targetLanguage)) return found;

  const keys = texts.map(t => t.trim().toLowerCase());
  const menu = new Set(keys.filter(k => lookup(SURE, k) ?? lookup(IN_MENU, k)));
  const hint = ` ${(glossaryHint || '').toLowerCase().replace(/[^\p{L}\p{N}-]+/gu, ' ')} `;

  texts.forEach((text, i) => {
    const key = keys[i];
    const target = lookup(SURE, key) ?? (menu.size > MIN_COMPANY ? lookup(IN_MENU, key) : undefined);
    if (!target || hint.includes(` ${key} `)) return;
    const word = text.trim();
    const shown = word === word.toUpperCase() ? target.toUpperCase() : word === word.toLowerCase() ? target.toLowerCase() : target;
    // Gli spazi ai bordi fanno parte della voce del gioco.
    found.set(i, text.replace(word, () => shown));
  });
  return found;
}
