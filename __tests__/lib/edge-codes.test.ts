import { describe, expect, it, vi } from 'vitest';
import { splitEdgeCodes, translateWithoutEdgeCodes } from '@/lib/string-it/edge-codes';

const VIS = /<[^>]+>|\\n/;

describe('splitEdgeCodes', () => {
  it('stacca i codici in testa e in coda, spazi compresi', () => {
    expect(splitEdgeCodes('Open the door.<pa>', VIS)).toEqual(['', 'Open the door.', '<pa>']);
    expect(splitEdgeCodes('<i> Open it. <pa> <pa>', VIS)).toEqual(['<i> ', 'Open it.', ' <pa> <pa>']);
  });
  it('lascia nel testo codici interni e variabili', () => {
    expect(splitEdgeCodes('Wait.<pa>Go on.<pa>', VIS)).toEqual(['', 'Wait.<pa>Go on.', '<pa>']);
    expect(splitEdgeCodes('{name} has %s', VIS)).toEqual(['', '{name} has %s', '']);
  });
  it('una riga di soli codici resta intera', () => {
    expect(splitEdgeCodes('<pa><pa>', VIS)).toEqual(['', '<pa><pa>', '']);
  });
  it('ricompone sempre la riga di partenza', () => {
    for (const s of ['', ' ', 'a', ' a <pa>', '\\nHi\\n', '<pa> x <pa> y <pa>']) expect(splitEdgeCodes(s, VIS).join('')).toBe(s);
  });
});

describe('translateWithoutEdgeCodes', () => {
  it('il modello vede solo il testo e i codici tornano al loro posto', async () => {
    const model = vi.fn(async (_: string[]) => ['Apri la porta.', 'Statua']);
    expect(await translateWithoutEdgeCodes(['Open the door.<pa>', 'Statue'], VIS, model)).toEqual(['Apri la porta.<pa>', 'Statua']);
    expect(model).toHaveBeenCalledWith(['Open the door.', 'Statue']);
  });
  it('risposte mancanti ed errori restano riconoscibili', async () => {
    const outs = await translateWithoutEdgeCodes(['A.<pa>', 'B.<pa>', 'C.<pa>'], VIS, async () => ['', '[ERRORE] timeout']);
    expect(outs).toEqual(['', '[ERRORE] timeout', '']);
  });
});
