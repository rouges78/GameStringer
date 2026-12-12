/**
 * Drain loop del Translation Bridge — l'anello che fa "imparare" la catena.
 *
 * Quando la DLL iniettata chiede una stringa che il dizionario non conosce, il
 * server (`src-tauri/src/translator_pipe.rs`) non risponde e la accoda come
 * cache miss. Questo loop drena quella coda, traduce con lo stack AI dell'app e
 * reinserisce il risultato nel dizionario: dal secondo avvistamento in poi la
 * stessa stringa è un hit, servito in microsecondi senza ripagare il provider.
 *
 * La logica è pura e a dipendenze iniettate (`DrainDeps`) — niente React, niente
 * Tauri — così i test possono farla girare a tempo simulato.
 */

import { clientLogger } from '@/lib/client-logger';

/** Porte verso il mondo esterno: il test le sostituisce con delle finte. */
export interface DrainDeps {
  /** Preleva fino a `max` testi non tradotti dalla coda dei miss. */
  drainMisses: (max: number) => Promise<string[]>;
  /** Traduce un blocco di testi. Deve restituire un array parallelo a `texts`. */
  translate: (texts: string[]) => Promise<{ translations: string[]; success: boolean }>;
  /** Inserisce una traduzione nel dizionario del bridge. */
  addTranslation: (original: string, translated: string) => Promise<boolean>;
  /** Persiste i dizionari su disco (memoria durevole tra sessioni). */
  save?: () => Promise<void>;
}

export interface DrainOptions {
  /** Attesa tra un giro e l'altro, in ms. */
  intervalMs?: number;
  /** Massimo di testi drenati per giro. */
  batchSize?: number;
  /**
   * Tetto di spesa: massimo di stringhe tradotte per sessione. Serve a evitare
   * che un gioco con migliaia di stringhe nuove apra un rubinetto sul provider.
   * `0` = nessun limite (sconsigliato).
   */
  maxTranslationsPerSession?: number;
  /** Salva su disco ogni N traduzioni imparate. */
  saveEvery?: number;
}

export interface DrainStats {
  /** Stringhe tradotte e reinserite nel dizionario in questa sessione. */
  learned: number;
  /** Giri in cui la coda era vuota. */
  idleRounds: number;
  /** Testi che il provider non è riuscito a tradurre. */
  failed: number;
  /** True quando il tetto di sessione è stato raggiunto. */
  budgetExhausted: boolean;
  /**
   * Di `learned`, quante sono state riempite da un modello già tradotto
   * («{0} fps») senza chiamare il provider. Non contano nel tetto di spesa.
   */
  templated?: number;
}

// ── Stringhe che cambiano solo nei numeri ───────────────────────────────────
//
// Un HUD con FPS, timer o contatori genera una stringa nuova a ogni fotogramma.
// Su DREAD FLATS (12/12/2026) il drain ha tradotto 537 valori del contatore
// FPS uno per uno («134.3 fps», «213.3 fps»…), tenendo il modello occupato su
// un testo che a schermo non si vede nemmeno. Qui la stringa diventa un modello
// coi numeri al posto dei segnaposto: si traduce il modello una volta, poi ogni
// nuovo valore si compone in locale.

const NUMBER_RE = /\d+(?:[.,]\d+)*/g;

/** «134.3 fps» → { template: "{0} fps", numbers: ["134.3"] }; null se non ci sono numeri. */
export function numericTemplate(text: string): { template: string; numbers: string[] } | null {
  const numbers = text.match(NUMBER_RE);
  if (!numbers) return null;
  let i = 0;
  const template = text.replace(NUMBER_RE, () => `{${i++}}`);
  return { template, numbers };
}

/** Rimette i numeri nel modello tradotto. null se i segnaposto non tornano tutti e una volta sola. */
export function fillTemplate(translatedTemplate: string, numbers: string[]): string | null {
  const found = (translatedTemplate.match(/\{\d+\}/g) ?? []).map((p) => Number(p.slice(1, -1)));
  const expected = numbers.map((_, i) => i);
  if (found.length !== numbers.length || expected.some((i) => !found.includes(i))) return null;
  return translatedTemplate.replace(/\{(\d+)\}/g, (_, n) => numbers[Number(n)]);
}

/** Senza lettere non c'è niente da tradurre («103», «12:30», «3/5»). */
function hasLetters(text: string): boolean {
  return /\p{L}/u.test(text);
}

const DEFAULTS: Required<Omit<DrainOptions, never>> = {
  intervalMs: 3000,
  batchSize: 50,
  maxTranslationsPerSession: 2000,
  saveEvery: 25,
};

/**
 * Esegue UN giro di drain. Esportata a parte perché è l'unità che ha senso
 * testare: il loop attorno è solo un timer.
 *
 * @returns quante stringhe sono state imparate in questo giro.
 */
export async function drainOnce(
  deps: DrainDeps,
  stats: DrainStats,
  opts: Required<DrainOptions>,
  /** Modelli numerici già tradotti («{0} fps» → «{0} fotogrammi al secondo»). */
  templates: Map<string, string> = new Map(),
): Promise<number> {
  const spent = () => stats.learned - (stats.templated ?? 0);
  if (opts.maxTranslationsPerSession > 0 && spent() >= opts.maxTranslationsPerSession) {
    stats.budgetExhausted = true;
    return 0;
  }

  const texts = await deps.drainMisses(opts.batchSize);
  if (texts.length === 0) {
    stats.idleRounds++;
    return 0;
  }

  let learnedNow = 0;
  const learn = async (original: string, translated: string, fromTemplate: boolean) => {
    if (await deps.addTranslation(original, translated)) {
      stats.learned++;
      learnedNow++;
      if (fromTemplate) stats.templated = (stats.templated ?? 0) + 1;
    } else {
      stats.failed++;
    }
  };

  // Smista il giro: i testi coi numeri si raggruppano per modello; quelli con
  // un modello già noto si compongono subito, senza provider.
  const plain: string[] = [];
  const byTemplate = new Map<string, Array<{ original: string; numbers: string[] }>>();
  for (const text of texts) {
    if (!hasLetters(text)) continue; // solo numeri/simboli: niente da tradurre
    const t = numericTemplate(text);
    if (!t) {
      plain.push(text);
      continue;
    }
    const known = templates.get(t.template);
    const filled = known !== undefined ? fillTemplate(known, t.numbers) : null;
    if (filled !== null) {
      await learn(text, filled, true);
      continue;
    }
    const group = byTemplate.get(t.template) ?? [];
    group.push({ original: text, numbers: t.numbers });
    byTemplate.set(t.template, group);
  }

  // Al provider va UN modello per gruppo, più i testi senza numeri.
  // Non superare il tetto: tronca il batch a quanto resta di budget.
  const requests = [...plain, ...byTemplate.keys()];
  const remaining =
    opts.maxTranslationsPerSession > 0 ? opts.maxTranslationsPerSession - spent() : requests.length;
  const batch = requests.slice(0, Math.max(0, remaining));

  if (batch.length > 0) {
    const result = await deps.translate(batch);
    if (!result.success) {
      stats.failed += batch.length;
    } else {
      for (let i = 0; i < batch.length; i++) {
        const original = batch[i];
        const translated = result.translations[i];
        const group = byTemplate.get(original);
        // Una traduzione vuota o identica all'originale non è una traduzione:
        // inserirla trasformerebbe un miss in un hit permanente e sbagliato,
        // e la stringa non verrebbe mai più ritentata.
        if (!translated || translated === original) {
          stats.failed += group ? group.length : 1;
          continue;
        }
        if (!group) {
          await learn(original, translated, false);
          continue;
        }
        // Il modello tradotto vale solo se ha tenuto tutti i segnaposto: se il
        // provider li ha persi o inventati, quei valori restano miss e tornano
        // la prossima volta (meglio un'altra chiamata che un numero sbagliato).
        let first = true;
        for (const { original: text, numbers } of group) {
          const filled = fillTemplate(translated, numbers);
          if (filled === null) {
            stats.failed++;
            continue;
          }
          if (first) templates.set(original, translated);
          await learn(text, filled, !first);
          first = false;
        }
      }
    }
  }

  if (
    deps.save &&
    opts.saveEvery > 0 &&
    learnedNow > 0 &&
    Math.floor(stats.learned / opts.saveEvery) >
      Math.floor((stats.learned - learnedNow) / opts.saveEvery)
  ) {
    try {
      await deps.save();
    } catch (error: unknown) {
      clientLogger.warn(`[BridgeDrain] Salvataggio fallito: ${String(error)}`);
    }
  }

  if (opts.maxTranslationsPerSession > 0 && spent() >= opts.maxTranslationsPerSession) {
    stats.budgetExhausted = true;
    clientLogger.warn(
      `[BridgeDrain] Tetto di sessione raggiunto (${opts.maxTranslationsPerSession} stringhe), loop fermo`,
    );
  }

  return learnedNow;
}

/**
 * Loop che chiama `drainOnce` a intervalli finché non lo si ferma o finché il
 * tetto di sessione non si esaurisce.
 */
export class TranslationBridgeDrain {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private readonly opts: Required<DrainOptions>;
  private readonly templates = new Map<string, string>();
  readonly stats: DrainStats = {
    learned: 0,
    idleRounds: 0,
    failed: 0,
    budgetExhausted: false,
  };

  constructor(
    private readonly deps: DrainDeps,
    options: DrainOptions = {},
    private readonly onTick?: (stats: DrainStats) => void,
  ) {
    this.opts = { ...DEFAULTS, ...options };
  }

  get isRunning(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.tick();
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /** Esegue un giro subito, senza aspettare l'intervallo (per i test e la UI). */
  async runOnce(): Promise<number> {
    return drainOnce(this.deps, this.stats, this.opts, this.templates);
  }

  private async tick(): Promise<void> {
    if (!this.running) return;

    try {
      await drainOnce(this.deps, this.stats, this.opts, this.templates);
    } catch (error: unknown) {
      clientLogger.error(`[BridgeDrain] Giro fallito: ${String(error)}`);
    }

    this.onTick?.(this.stats);

    if (this.stats.budgetExhausted) {
      this.stop();
      return;
    }
    if (!this.running) return;

    this.timer = setTimeout(() => void this.tick(), this.opts.intervalMs);
  }
}
