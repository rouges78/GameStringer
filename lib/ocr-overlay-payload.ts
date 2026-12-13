/**
 * Contratto unico fra chi produce testo per l'overlay OCR (/ocr-translator,
 * /live-ocr, /live-translate) e la finestra `ocr-overlay` che lo disegna
 * (app/ocr-overlay/page.tsx).
 *
 * Prima ogni pagina aveva la sua forma e il suo evento: /ocr-translator
 * riceveva `ocr_text_detected` dal backend ma non inoltrava niente
 * all'overlay, che ascolta solo `ocr-translations` — e restava vuoto.
 */

/** Un testo da disegnare sopra il gioco. */
export interface OcrOverlayText {
  original: string;
  translated: string;
  /**
   * Pixel fisici, relativi all'angolo in alto a sinistra dell'area catturata
   * (regione, finestra o monitor principale). L'overlay viene dimensionato su
   * quella stessa area da `toggle_ocr_overlay` / `position_overlay_on_window`.
   */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Larghezza/altezza dell'immagine catturata, nelle stesse unità di x/y. */
  frameWidth?: number;
  frameHeight?: number;
}

/** Evento con i testi da mostrare (payload: `OcrOverlayText[]`). */
export const OCR_OVERLAY_TEXTS_EVENT = 'ocr-translations';

/**
 * Evento di visibilità (payload: boolean). Lo emette il backend
 * (`ocr_translator/mod.rs`) a ogni apertura e chiusura dell'overlay.
 */
export const OCR_OVERLAY_VISIBILITY_EVENT = 'overlay-visibility';

/**
 * Marcatore che il backend mette nell'errore quando Windows non ha il
 * riconoscimento del testo per la lingua sorgente (stessa stringa di
 * `OCR_LANGUAGE_NOT_INSTALLED` in `ocr_translator/ocr_engine.rs`).
 */
export const OCR_LANGUAGE_NOT_INSTALLED = 'OCR_LANGUAGE_NOT_INSTALLED';

export function isOcrLanguageMissing(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes(OCR_LANGUAGE_NOT_INSTALLED);
}

/** Forma dei testi che il loop OCR Rust emette (`DetectedText`). */
export interface BackendDetectedText {
  text: string;
  translated?: string | null;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  frame_width?: number;
  frame_height?: number;
}

/**
 * Converte i testi rilevati dal backend nel payload dell'overlay. Passano
 * solo quelli con una traduzione: l'overlay serve a mostrare la traduzione,
 * non a ripetere il testo che il giocatore ha già davanti.
 */
export function toOverlayTexts(texts: BackendDetectedText[]): OcrOverlayText[] {
  return texts
    .filter(t => typeof t.translated === 'string' && t.translated.trim().length > 0)
    .map(t => ({
      original: t.text,
      translated: t.translated as string,
      x: t.x ?? 0,
      y: t.y ?? 0,
      width: t.width ?? 0,
      height: t.height ?? 0,
      frameWidth: t.frame_width ?? 0,
      frameHeight: t.frame_height ?? 0,
    }));
}

/**
 * Riquadro in pixel CSS. Le coordinate arrivano in pixel fisici (cattura GDI,
 * OCR); la finestra overlay misura in pixel CSS. Con lo schermo scalato al
 * 125% o 150% senza questa divisione i testi finiscono spostati e più grandi.
 */
export function toCssBox(
  text: OcrOverlayText,
  devicePixelRatio: number,
  viewport?: { width: number; height: number },
) {
  // L'overlay copre esattamente l'area catturata: se si conosce la dimensione
  // dell'immagine, la scala è il rapporto fra le due, qualunque sia la scala di
  // Windows. Su DREAD FLATS (DPI-unaware, schermo al 150%) dividere per il
  // devicePixelRatio spostava i testi a 2/3 della loro posizione.
  const fw = text.frameWidth ?? 0;
  const fh = text.frameHeight ?? 0;
  if (viewport && fw > 0 && fh > 0 && viewport.width > 0 && viewport.height > 0) {
    const sx = viewport.width / fw;
    const sy = viewport.height / fh;
    return { left: text.x * sx, top: text.y * sy, width: text.width * sx, height: text.height * sy };
  }
  const dpr = devicePixelRatio > 0 ? devicePixelRatio : 1;
  return {
    left: text.x / dpr,
    top: text.y / dpr,
    width: text.width / dpr,
    height: text.height / dpr,
  };
}

/**
 * Vero se il testo è fatto solo di parole del nome del gioco: è il logo o il
 * titolo, e non si traduce. Su DREAD FLATS l'OCR legge il logo come due righe,
 * «DREAD» e «FLATS», e la seconda diventava «Dorso dei bicipiti».
 */
export function isGameTitleText(text: string, gameName: string | null | undefined): boolean {
  if (!gameName) return false;
  // Solo lettere, senza spazi: i loghi hanno le lettere distanziate e l'OCR
  // legge «F LATS». Sotto le 4 lettere un pezzo del titolo è troppo generico.
  const letters = (s: string) => (s.toLowerCase().match(/\p{L}+/gu) ?? []).join('');
  const t = letters(text);
  return t.length >= 4 && letters(gameName).includes(t);
}
