import { describe, it, expect, vi } from 'vitest';

import { methodsToTry, runMethodLoop, type StepResult } from '@/lib/string-it/method-loop';
import type { MethodId, TranslationPlan } from '@/lib/string-it/plan';

function plan(...methods: (MethodId | [MethodId, string])[]): TranslationPlan {
  return {
    engine: 'X', engine_source: 'files', confidence: 90, anti_cheat: null, unity_loc_tables: 0, unity_loc_languages: [],
    methods: methods.map(m => {
      const [id, skip] = Array.isArray(m) ? m : [m, null];
      return { id, kind: 'static', automatic: true, route: null, blocked_by: null, skip_reason: skip };
    }),
  };
}

describe('metodi da provare', () => {
  it.each<[string, MethodId[]]>([
    ['Spike Chunsoft', ['danganronpa-wad']],
    ['Hendrix_Localization', ['hendrix-csv']],
    ["Ren'Py", ['renpy-tl']],
    ['Visionaire Studio', ['visionaire-vis']],
    ['Electron', ['tyrano-asar']],
    ['Godot 4', ['godot-pck']],
    ['Wolf RPG Editor', ['wolfrpg']],
    ['Creation Engine', ['bethesda']],
    ['CRI Middleware', ['cri']],
    ['Telltale Tool', ['telltale']],
    ['RPG Maker MV', ['rpgmaker-json', 'generic-workflow']],
    ['GameMaker', ['generic-workflow']],
    ['', ['generic-workflow']],
  ])('%s', (engine, ids) => {
    expect(methodsToTry(null, engine)).toEqual(ids);
  });

  it('Unity e Unreal seguono l\'ordine del piano; senza piano resta il metodo di base', () => {
    expect(methodsToTry(plan('unity-loc-tables', 'unity-xunity', 'runtime-hook'), 'Unity')).toEqual(['unity-loc-tables', 'unity-xunity']);
    expect(methodsToTry(plan('unity-xunity', 'runtime-hook'), 'Unity')).toEqual(['unity-xunity']);
    expect(methodsToTry(null, 'Unity')).toEqual(['unity-xunity']);
    expect(methodsToTry(plan('unreal-language-table', 'runtime-hook', ['unreal-locres', 'no-game-locres']), 'Unreal Engine 5'))
      .toEqual(['unreal-language-table', 'unreal-locres']);
    expect(methodsToTry(null, 'Unreal Engine')).toEqual(['unreal-locres']);
  });
});

describe('ciclo dei metodi', () => {
  const step = (r: StepResult) => vi.fn(async () => r);

  it('un metodo vuoto passa al successivo, uno finito ferma il ciclo', async () => {
    const tables = step('next');
    const xunity = step('finished');
    const generic = step('finished');
    const ids: MethodId[] = ['unity-loc-tables', 'unity-xunity', 'generic-workflow'];
    const end = await runMethodLoop(null, ids, { 'unity-loc-tables': tables, 'unity-xunity': xunity, 'generic-workflow': generic }, vi.fn());
    expect(end).toBe('finished');
    expect(tables).toHaveBeenCalledOnce();
    expect(xunity).toHaveBeenCalledOnce();
    expect(generic).not.toHaveBeenCalled();
  });

  it('un metodo escluso dalla sonda non parte e il motivo viene detto', async () => {
    const run = step('finished');
    const skipped = vi.fn();
    expect(await runMethodLoop(plan(['renpy-tl', 'no-rpy-sources']), ['renpy-tl'], { 'renpy-tl': run }, skipped)).toBe('exhausted');
    expect(run).not.toHaveBeenCalled();
    expect(skipped).toHaveBeenCalledWith('renpy-tl', 'no-rpy-sources');
  });

  it('un errore imprevisto non fa partire il metodo dopo', async () => {
    const after = step('finished');
    await expect(runMethodLoop(null, ['unity-loc-tables', 'unity-xunity'], {
      'unity-loc-tables': async () => { throw new Error('disco pieno'); }, 'unity-xunity': after,
    }, vi.fn())).rejects.toThrow('disco pieno');
    expect(after).not.toHaveBeenCalled();
  });
});
