/**
 * Codici ai bordi della riga fuori dal modello (AR-11).
 *
 * Su Memoria (Visionaire) l'82% delle righe ha codici soltanto in testa o in
 * coda, quasi sempre un `<pa>` di pausa: il modello li perde o li copia sulle
 * righe vicine, e la riga intera veniva scartata. La loro posizione però è
 * certa: si tolgono prima di tradurre e si rimettono dopo, spazi compresi.
 *
 * `markup` descrive solo i codici che non portano testo (pause, a capo, stile).
 * Le variabili (`{nome}`, `%s`) devono restare nel testo: al modello servono
 * per costruire la frase, e in italiano possono cambiare posto.
 */
export function splitEdgeCodes(text: string, markup: RegExp): [pre: string, body: string, post: string] {
  const run = `(?:\\s*(?:${markup.source}))+\\s*`;
  const pre = text.match(new RegExp(`^${run}`))?.[0] ?? '';
  const rest = text.slice(pre.length);
  const post = rest.match(new RegExp(`${run}$`))?.[0] ?? '';
  const body = rest.slice(0, rest.length - post.length);
  if (!body.trim()) return ['', text, ''];
  return [pre, body, post];
}

/**
 * Avvolge un traduttore a lotti: il modello vede solo il testo, chi chiama
 * riceve righe complete di codici. Risposte vuote ed errori passano invariati,
 * così il chiamante continua a riconoscerli.
 */
export async function translateWithoutEdgeCodes(
  texts: string[],
  markup: RegExp,
  translate: (bodies: string[]) => Promise<string[]>,
): Promise<string[]> {
  const parts = texts.map(t => splitEdgeCodes(t, markup));
  const outs = await translate(parts.map(p => p[1]));
  return parts.map(([pre, , post], i) => {
    const out = (outs[i] ?? '').trim();
    return !out || out.startsWith('[ERRORE]') ? out : pre + out + post;
  });
}
