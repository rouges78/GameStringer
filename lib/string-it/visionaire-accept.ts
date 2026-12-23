// Il filtro che decide se una risposta del modello entra in un gioco Visionaire.
// Sta a parte perché lo usano sia la corsa sia il rigioco degli scarti (FN-09).

/** Codici che la traduzione deve conservare: variabili, tag, %s, \n. */
export const VIS_CODE = /(\{[^}]*\}|<[^>]+>|%[sd0-9]|\\n)/g;

export function codeKey(s: string): string {
  return (s.match(VIS_CODE) ?? []).slice().sort().join('');
}

/** La risposta se va bene, `null` se torna uguale o ha perso dei codici. */
export function acceptVisionaire(orig: string, out: string): string | null {
  return out !== orig && codeKey(out) === codeKey(orig) ? out : null;
}
