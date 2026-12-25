// «Annulla» di una corsa di String it (UI-10): il widget di avanzamento chiede
// la fermata, il traduttore la legge fra un lotto e l'altro, salva il
// checkpoint e applica quello che ha.

import { gamePathKey } from '@/lib/game-path';

const requested = new Set<string>();

export function requestStop(gamePath: string): void {
  requested.add(gamePathKey(gamePath));
}

export function clearStop(gamePath: string): void {
  requested.delete(gamePathKey(gamePath));
}

export function isStopRequested(gamePath: string): boolean {
  return requested.has(gamePathKey(gamePath));
}
