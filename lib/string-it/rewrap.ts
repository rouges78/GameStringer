// Testi che vanno a capo a mano: il gioco non spezza le righe da solo, e una
// traduzione più lunga dell'originale esce dallo schermo.

// I codici di controllo (\C[3], \.) non occupano spazio a schermo.
const vis = (s: string) => s.replace(/\\[A-Za-z]+\[[^\]]*\]|\\[.!|^><$]/g, '').length;

/** Righe di al più `width` caratteri visibili; una parola più lunga resta intera. */
function wrap(words: string[], width: number): string[] {
  const lines: string[] = [];
  for (const word of words) {
    const last = lines.length - 1;
    if (last >= 0 && vis(lines[last]) + 1 + vis(word) <= width) lines[last] += ` ${word}`;
    else lines.push(word);
  }
  return lines;
}

/**
 * Ridistribuisce i paragrafi con righe più lunghe della riga più lunga
 * dell'originale, tenendo se possibile lo stesso numero di righe. Un originale
 * senza a capo non si tocca: lì non si sa come il gioco impagina.
 * `box` è la larghezza del riquadro, se la si conosce: senza, un originale di
 * righe corte spezzerebbe la traduzione in troppe righe.
 */
export function rewrap(original: string, translated: string, box = 0): string {
  if (!original.includes('\n')) return translated;
  const limit = Math.max(box, Math.floor(Math.max(...original.split(/\r?\n/).map(vis)) * 1.05));
  const eol = (original + translated).includes('\r\n') ? '\r\n' : '\n';
  return translated
    .split(/(\r?\n[ \t]*\r?\n)/)
    .map((part, i) => {
      const lines = part.split(/\r?\n/);
      if (i % 2 === 1 || lines.every(l => vis(l) <= limit)) return part;
      const words = lines.join(' ').split(' ').filter(Boolean);
      let width = Math.min(limit, Math.ceil(vis(words.join(' ')) / lines.length));
      while (width < limit && wrap(words, width).length > lines.length) width++;
      return wrap(words, width).join(eol);
    })
    .join('');
}
