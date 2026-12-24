// Tracciante (SG-01): si scrive nel gioco un codice al posto di ogni testo e si
// guarda quali codici arrivano sullo schermo. Così si sa quale metodo tocca il
// testo che il gioco mostra davvero, senza spendere una riga di traduzione.
// Qui c'è solo la logica: scrittura, avvio, cattura e ripristino li fa chi chiama.

import type { MethodId } from '@/lib/string-it/plan';

/**
 * Misurato con l'OCR di Windows (24/12/2026, 5 font per 3 corpi): 547 codici letti
 * su 600, minimo 23 su 40 con Impact. Con K e X in alfabeto Impact dava 0 su 40.
 * Senza vocali un codice non può formare una parola inglese.
 */
const ALPHABET = 'CDFHJLMNPRTY347';
const BASE = ALPHABET.length;
const PREFIX = 'TH';
const BODY = 4;
/** Primi con 15: un carattere letto male cambia sempre il controllo. */
const WEIGHTS = [1, 2, 4, 7];
const CODE = new RegExp(`(?=(${PREFIX}[${ALPHABET}]{${BODY + 1}}))`, 'g');

const checkOf = (body: string) =>
  ALPHABET[WEIGHTS.reduce((sum, w, i) => sum + w * ALPHABET.indexOf(body[i]), 0) % BASE];

/** Il codice numero `n`: prefisso, quattro caratteri, uno di controllo. */
export function traceCode(n: number): string {
  if (n < 0 || n >= BASE ** BODY) throw new Error(`Tracciante: troppi testi (${n})`);
  let body = '';
  for (let i = 0, v = n; i < BODY; i++, v = Math.floor(v / BASE)) body = ALPHABET[v % BASE] + body;
  return PREFIX + body + checkOf(body);
}

/** I codici in una riga letta dall'OCR; quelli letti male li scarta il controllo. */
export function findTraceCodes(line: string): string[] {
  const text = line.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return Array.from(text.matchAll(CODE), m => m[1]).filter(c => checkOf(c.slice(2, -1)) === c.at(-1));
}

export interface TraceHit { method: MethodId; text: string }

export function createTracer() {
  const byCode = new Map<string, TraceHit>();
  const seen = new Set<string>();
  return {
    /** Da passare a un esecutore come `translate`: al posto delle traduzioni dà codici. */
    translateFor: (method: MethodId) => async (texts: string[]) => ({
      provider: 'tracciante',
      translations: texts.map(text => {
        const code = traceCode(byCode.size);
        byCode.set(code, { method, text });
        return code;
      }),
    }),
    /** Le righe di una schermata; restituisce i testi visti per la prima volta. */
    read(lines: string[]): TraceHit[] {
      const fresh = Array.from(new Set(lines.flatMap(findTraceCodes))).filter(c => byCode.has(c) && !seen.has(c));
      fresh.forEach(c => seen.add(c));
      return fresh.map(c => byCode.get(c)!);
    },
    /** I metodi visti sullo schermo, dal più presente. Vuoto: nessuno tocca quel testo. */
    ranking(): { method: MethodId; seen: number }[] {
      const count = new Map<MethodId, number>();
      for (const c of seen) { const { method } = byCode.get(c)!; count.set(method, (count.get(method) ?? 0) + 1); }
      return Array.from(count, ([method, n]) => ({ method, seen: n })).sort((a, b) => b.seen - a.seen);
    },
  };
}
