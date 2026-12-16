// Come vedere la traduzione nel gioco, quando non basta avviarlo.
//
// Lost Host Demo: l'italiano prende il posto di una delle 14 lingue del gioco
// (`select_language` del metodo statico Unity). DELTARUNE scriveva in
// `lang_ja*.json`, letto solo con Windows in giapponese: l'utente vedeva
// l'inglese e concludeva che String it non aveva funzionato. Dal 16/12/2026
// (FN-02) GameMaker scrive nel file inglese, che il gioco mostra subito.

export type DisplayHint =
  /** Il gioco ha un menu lingue: va scelta la lingua sostituita (nome come lo mostra il gioco). */
  | { kind: 'select-language'; language: string }
  /** Traduzione in uno slot (codice ISO) che il gioco sceglie da menu o dalla lingua di Windows. */
  | { kind: 'language-slot'; slot: string };

/** «Japanese / 日本語» per un codice ISO; il codice stesso se il browser non sa nominarlo. */
export function slotLanguageLabel(code: string): string {
  try {
    const english = new Intl.DisplayNames(['en'], { type: 'language' }).of(code);
    const native = new Intl.DisplayNames([code], { type: 'language' }).of(code);
    if (!english) return code;
    return native && native.toLowerCase() !== english.toLowerCase() ? `${english} / ${native}` : english;
  } catch {
    return code;
  }
}

/** Il nome da mostrare per un suggerimento. */
export function hintLanguage(hint: DisplayHint): string {
  return hint.kind === 'select-language' ? hint.language : slotLanguageLabel(hint.slot);
}
