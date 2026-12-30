import { describe, it, expect, vi } from 'vitest';
import { translateKeepingColors } from '@/lib/hendrix-translate';

const ORIG = 'It\'s a \\C[03]box of chalk!\\C[00]';

describe('translateKeepingColors', () => {
  it('sends color pairs as tags and puts the codes back', async () => {
    const call = vi.fn(async () => ['È una <c3>scatola di gessi!</c3>']);
    expect(await translateKeepingColors([ORIG], call)).toEqual(['È una \\C[03]scatola di gessi!\\C[00]']);
    expect(call).toHaveBeenCalledWith(['It\'s a <c3>box of chalk!</c3>']);
  });

  it('matches tags by color when the translation reorders them', async () => {
    const orig = '\\C[1]red\\C[0] then \\C[2]blue\\C[0]';
    const out = await translateKeepingColors([orig], async () => ['<c2>blu</c2> e <c1>rosso</c1>']);
    expect(out).toEqual(['\\C[2]blu\\C[0] e \\C[1]rosso\\C[0]']);
  });

  it.each([
    ['lost', 'È una scatola di gessi!'],
    ['half a tag', 'È una <c3>scatola di gessi!'],
    ['an unknown color', 'È un <c9>scatola</c9> di <c3>gessi</c3>'],
  ])('retries the plain text when the tags come back %s', async (_, bad) => {
    const call = vi.fn().mockResolvedValueOnce([bad]).mockResolvedValueOnce(['seconda']);
    expect(await translateKeepingColors([ORIG], call)).toEqual(['seconda']);
    expect(call).toHaveBeenLastCalledWith([ORIG]);
  });

  it('retries a row that picked up tags from its neighbours', async () => {
    const call = vi.fn().mockResolvedValueOnce(['<c10>Ciao']).mockResolvedValueOnce(['Ciao']);
    expect(await translateKeepingColors(['\\C[10]Hello'], call)).toEqual(['Ciao']);
  });

  it('leaves rows without color pairs alone, with a single call', async () => {
    const call = vi.fn(async (t: string[]) => t.map(() => 'ok'));
    await translateKeepingColors(['Hello \\N[1]', 'Wait\\C[5]'], call);
    expect(call.mock.calls).toEqual([[['Hello \\N[1]', 'Wait\\C[5]']]]);
  });
});
