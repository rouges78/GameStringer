import { describe, it, expect, vi, beforeEach } from 'vitest';

const game = vi.hoisted(() => ({
  written: [] as { key: string; text: string }[], calls: [] as string[], dirty: false, stuck: 0, applyFails: false,
}));
vi.mock('@/lib/tauri-api', () => ({
  invoke: vi.fn(async (cmd: string, args: any) => {
    game.calls.push(cmd);
    switch (cmd) {
      case 'unreal_language_table_probe': return { source_language: 'en', entries: [{ key: 'a', text: 'Play' }, { key: 'b', text: 'Quit' }] };
      case 'unreal_language_table_apply':
        game.written = args.translations;
        if (game.applyFails) throw new Error('disco pieno');
        return { strings_replaced: 2 };
      case 'string_it_restore_probe': return { restorable: game.dirty || game.written.length ? [{ method: 'unreal-locres', detail: 'x_P.pak' }] : [], manual: [] };
      case 'string_it_restore':
        if (game.stuck-- > 0) return { restored: [], skipped: [], errors: [{ method: 'unreal-locres', error: 'file in uso' }] };
        game.written = [];
        return { restored: [{ method: 'unreal-locres', detail: '' }], skipped: [], errors: [] };
      case 'snapshot_game_folder': return { files: 3, bytes: 1, takenAt: 1, fresh: true };
      case 'compare_game_folder': return { takenAt: 1, files: 3, added: 0, removed: 0, changed: 0, examples: [] };
    }
    throw new Error(cmd);
  }),
}));

import { runTrace, traceableMethods, type GameWindow, type TraceDeps } from '@/lib/string-it/trace-run';

const WIN: GameWindow = { hwnd: 7, title: 'Gioco', class_name: 'UnrealWindow', exe: 'G\\Binaries\\Gioco.exe' };
const editor: GameWindow = { hwnd: 9, title: 'Unreal Editor', class_name: 'UnrealWindow', exe: 'C:\\Epic\\UnrealEditor.exe' };
const other: GameWindow = { hwnd: 1, title: 'Gioco', class_name: 'CabinetWClass' };

/** Una finestra per ogni passo del copione; finito il copione il gioco è chiuso. */
const deps = (script: boolean[], extra: Partial<TraceDeps> = {}): TraceDeps => {
  let open = false; // il passo corrente del copione: il gioco gira o no
  return {
  running: async () => (open = !!script.shift()),
  windows: async () => (open || script.shift() ? [other, WIN] : [other]),
  readWindow: async () => ['FPS 60', game.written[1].text],
  launch: async () => { game.calls.push('launch'); },
  sleep: async () => {},
  ...extra,
  };
};
const run = (d: TraceDeps) => runTrace({
  gamePath: 'g', gameKey: 'k', appId: '1', targetLang: 'it', methods: ['unreal-language-table'], onPhase: () => {}, deps: d,
});

beforeEach(() => { Object.assign(game, { written: [], calls: [], dirty: false, stuck: 0, applyFails: false }); });

describe('runTrace', () => {
  it('scrive, legge anche se la finestra si ricrea, e rimette gli originali dopo la chiusura', async () => {
    const r = await run(deps([false, false, true, true, false, true]));
    expect(r).toMatchObject({ status: 'read', method: 'unreal-language-table', screens: 2, hits: [{ text: 'Quit' }], restore: { diff: { changed: 0 } } });
    expect(game.written).toEqual([]);
    expect(game.calls.indexOf('snapshot_game_folder')).toBeLessThan(game.calls.indexOf('unreal_language_table_apply'));
    expect(game.calls.indexOf('launch')).toBeLessThan(game.calls.indexOf('string_it_restore'));
  });
  it('non tocca niente se il gioco ha già una traduzione o è aperto', async () => {
    game.dirty = true;
    expect((await run(deps([]))).status).toBe('not-clean');
    game.dirty = false;
    expect((await run(deps([true]))).status).toBe('game-open');
    expect(game.calls).not.toContain('unreal_language_table_apply');
    expect(game.calls).not.toContain('string_it_restore');
  });
  it('non scambia Unreal Editor per il gioco', async () => {
    const r = await run(deps([], { windows: async () => [editor] }));
    expect(r.status).toBe('no-window');
  });
  it('con la finestra ridotta a icona il gioco resta aperto', async () => {
    const running = [false, true, true, true];
    let listed = 0;
    const r = await run(deps([], { running: async () => !!running.shift(), windows: async () => (listed++ ? [other] : [WIN]) }));
    expect(running).toEqual([]);
    expect(r).toMatchObject({ status: 'read', hits: [], restore: { diff: { changed: 0 } } });
  });
  it('ripristina anche se la scrittura o l’avvio falliscono, e se la finestra non arriva', async () => {
    game.applyFails = true;
    expect(await run(deps([]))).toMatchObject({ status: 'error', restore: { diff: { changed: 0 } } });
    game.applyFails = false;
    expect((await run(deps([], { launch: async () => { throw new Error('Steam chiuso'); } }))).reason).toBe('Steam chiuso');
    expect((await run(deps([]))).status).toBe('no-window');
    expect(game.written).toEqual([]);
  });
  it('riprova il ripristino con i file occupati, e lo dice se non riesce', async () => {
    game.stuck = 2;
    expect((await run(deps([false, true]))).restore?.error).toBeUndefined();
    game.stuck = 99;
    expect((await run(deps([false, true]))).restore?.error).toBe('file in uso');
  });
  it('una cattura fallita non ferma il giro', async () => {
    const r = await run(deps([false, true, true], { readWindow: async () => { throw new Error('nera'); } }));
    expect(r).toMatchObject({ status: 'read', hits: [], screens: 0 });
  });
});

it('niente tracciante con un anti-cheat o con metodi che non sa scrivere', () => {
  const m = (id: string) => ({ id, kind: 'static', automatic: true, route: null, blocked_by: null });
  const plan = { anti_cheat: null, methods: [m('unity-xunity'), m('unreal-language-table')] } as any;
  expect(traceableMethods(plan)).toEqual(['unreal-language-table']);
  expect(traceableMethods({ ...plan, anti_cheat: 'EAC' })).toEqual([]);
  expect(traceableMethods(null)).toEqual([]);
});
