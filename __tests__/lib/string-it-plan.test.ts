import { describe, it, expect } from 'vitest';

import {
  runnableMethods,
  nextMethod,
  findMethod,
  methodAfterRuntime,
  ocrSourceLang,
  ocrTranslatorHref,
  resolveEngine,
  type PlannedMethod,
  type TranslationPlan,
} from '@/lib/string-it/plan';

function m(id: PlannedMethod['id'], kind: PlannedMethod['kind'], blocked: string | null = null): PlannedMethod {
  return { id, kind, automatic: kind !== 'ocr' && kind !== 'page', route: null, blocked_by: blocked };
}

function plan(methods: PlannedMethod[], over: Partial<TranslationPlan> = {}): TranslationPlan {
  return { engine: 'Unity', engine_source: 'files', confidence: 90, anti_cheat: null, unity_loc_tables: 0, methods, ...over };
}

describe('string-it plan', () => {
  it('prova i metodi nell\'ordine del piano', () => {
    const p = plan([m('renpy-tl', 'static'), m('runtime-hook', 'runtime'), m('ocr-overlay', 'ocr')]);
    expect(nextMethod(p, 'renpy-tl')?.id).toBe('runtime-hook');
    expect(nextMethod(p, 'runtime-hook')?.id).toBe('ocr-overlay');
    expect(nextMethod(p, 'ocr-overlay')).toBeNull();
  });

  it('salta i metodi bloccati dall\'anti-cheat', () => {
    const blocked = 'anti-cheat:EasyAntiCheat';
    const p = plan(
      [m('unreal-locres', 'static'), m('runtime-hook', 'runtime', blocked), m('ocr-overlay', 'ocr')],
      { anti_cheat: 'EasyAntiCheat' },
    );
    expect(nextMethod(p, 'unreal-locres')?.id).toBe('ocr-overlay');
    expect(runnableMethods(p).map(x => x.id)).toEqual(['unreal-locres', 'ocr-overlay']);
  });

  it('un metodo che il piano non prevede non ha un successivo', () => {
    const p = plan([m('renpy-tl', 'static'), m('ocr-overlay', 'ocr')]);
    expect(nextMethod(p, 'unity-xunity')).toBeNull();
    expect(findMethod(p, 'unity-xunity')).toBeNull();
    expect(findMethod(null, 'renpy-tl')).toBeNull();
    expect(findMethod(p, 'renpy-tl')?.kind).toBe('static');
  });

  it('il motore letto dai file batte quello dedotto dal nome', () => {
    expect(resolveEngine(plan([], { engine: 'Godot', engine_source: 'files' }), 'Unity')).toBe('Godot');
    expect(resolveEngine(plan([], { engine: 'Godot', engine_source: 'hint' }), 'Unity')).toBe('Unity');
    expect(resolveEngine(plan([], { engine: 'Unknown', engine_source: 'none' }), 'Unity')).toBe('Unity');
    expect(resolveEngine(null, 'Unity')).toBe('Unity');
  });

  it('dopo il runtime non riuscito si passa al metodo successivo del piano', () => {
    const p = plan([m('unity-xunity', 'runtime'), m('runtime-hook', 'runtime'), m('ocr-overlay', 'ocr')]);
    expect(methodAfterRuntime(p)?.id).toBe('ocr-overlay');
    // senza piano non si inventa un metodo
    expect(methodAfterRuntime(null)).toBeNull();
  });
  it("vale anche quando il runtime è bloccato dall'anti-cheat", () => {
    const blocked = 'anti-cheat:BattlEye';
    const p = plan(
      [m('unity-xunity', 'runtime', blocked), m('runtime-hook', 'runtime', blocked), m('ocr-overlay', 'ocr')],
      { anti_cheat: 'BattlEye' },
    );
    expect(methodAfterRuntime(p)?.kind).toBe('ocr');
  });
});

describe('ocrSourceLang / ocrTranslatorHref', () => {
  it('reads English when the game offers it, even alongside Japanese', () => {
    expect(ocrSourceLang(['Japanese', 'English'])).toBe('en');
  });

  it('falls back to the CJK language the game has', () => {
    expect(ocrSourceLang(['Japanese'])).toBe('ja');
    expect(ocrSourceLang(['Korean'])).toBe('ko');
    expect(ocrSourceLang(['Simplified Chinese'])).toBe('zh-Hans');
  });

  it('defaults to English, never to Japanese, when nothing is known', () => {
    expect(ocrSourceLang([])).toBe('en');
  });

  it('builds the link the OCR page reads: game, src, tgt, autostart', () => {
    const href = ocrTranslatorHref('Dread Flats', ['English'], 'it');
    const sp = new URLSearchParams(href.split('?')[1]);
    expect(href.startsWith('/ocr-translator?')).toBe(true);
    expect(sp.get('game')).toBe('Dread Flats');
    expect(sp.get('src')).toBe('en');
    expect(sp.get('tgt')).toBe('it');
    expect(sp.get('autostart')).toBe('1');
    expect(sp.get('gamePath')).toBeNull();
  });
});

describe('metodi esclusi dalla sonda', () => {
  it('un metodo senza testo del gioco non si prova e non è il successivo', () => {
    const skipped = { ...m('unreal-locres', 'static'), skip_reason: 'no-game-locres' };
    const p = plan([m('runtime-hook', 'runtime'), skipped, m('ocr-overlay', 'ocr')], { engine: 'Unreal Engine' });
    expect(runnableMethods(p).map(x => x.id)).toEqual(['runtime-hook', 'ocr-overlay']);
    expect(nextMethod(p, 'runtime-hook')?.id).toBe('ocr-overlay');
    expect(methodAfterRuntime(p)?.id).toBe('ocr-overlay');
  });
});
