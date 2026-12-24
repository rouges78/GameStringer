import { describe, it, expect, vi } from 'vitest';

import { runXUnityAiTranslation, labelLimit, labelThreshold, mergeSplitTags, type XUnityAiDeps, type XUnityEntry } from '@/lib/string-it/xunity-ai';

const CAPTURED: XUnityEntry[] = [
  { original: 'New Game', translated: 'Nieuw spel', line_number: 1 },
  { original: 'Options', translated: '', line_number: 2 },
  { original: 'Quit', translated: 'Stoppen', line_number: 3 },
  { original: 'New Game', translated: 'Nieuw spel', line_number: 4 },
  { original: '   ', translated: '', line_number: 5 },
];

function deps(over: Partial<XUnityAiDeps> = {}) {
  return {
    readCaptured: vi.fn(async () => CAPTURED),
    readOwn: vi.fn(async (): Promise<XUnityEntry[]> => []),
    scriptTexts: vi.fn(async (): Promise<string[]> => []),
    write: vi.fn(async () => 'C:/game/BepInEx/Translation/nl/Text/Game.txt'),
    sleep: vi.fn(async () => undefined),
    ...over,
  };
}

const NL: Record<string, string> = { 'New Game': 'Nieuw spel (AI)', Options: 'Opties', Quit: 'Afsluiten' };
const translateAll = async (texts: string[]) => texts.map(t => NL[t] ?? null);

const base = { gamePath: 'C:/game', lang: 'nl', gameName: 'Game' };

describe('ritraduzione AI dei testi catturati da XUnity', () => {
  it('ritraduce ogni testo una volta, anche quelli già tradotti da Google', async () => {
    const d = deps();
    const translate = vi.fn(translateAll);
    const out = await runXUnityAiTranslation({ ...base, translate, deps: d });

    expect(translate).toHaveBeenCalledWith(['New Game', 'Options', 'Quit'], expect.stringContaining('"Options"'), false);
    expect(d.write).toHaveBeenCalledWith('C:/game', 'nl', 'Game', [
      { original: 'New Game', translated: 'Nieuw spel (AI)', line_number: 0 },
      { original: 'Options', translated: 'Opties', line_number: 0 },
      { original: 'Quit', translated: 'Afsluiten', line_number: 0 },
    ]);
    expect(out).toMatchObject({ status: 'done', changed: 3, failed: 0, total: 3 });
  });

  it('non scrive le traduzioni mancanti o uguali all\'originale, e le conta', async () => {
    const d = deps();
    const out = await runXUnityAiTranslation({
      ...base,
      translate: async texts => texts.map(t => (t === 'Options' ? 'Opties' : t === 'Quit' ? ' Quit ' : null)),
      deps: d,
    });
    expect(d.write.mock.calls[0][3]).toEqual([{ original: 'Options', translated: 'Opties', line_number: 0 }]);
    expect(out).toMatchObject({ status: 'done', changed: 1, failed: 2, total: 3 });
  });

  it('dice perché mancano le righe: nessuna risposta, uguale all\'originale (UI-01)', async () => {
    const out = await runXUnityAiTranslation({
      ...base,
      translate: async texts => texts.map(t => (t === 'Options' ? 'Opties' : t === 'Quit' ? ' Quit ' : null)),
      deps: deps(),
    });
    expect(out).toMatchObject({ status: 'done', failed: 2, byCause: { incomplete: 1, untranslated: 1 } });
  });

  it('senza nemmeno una traduzione non tocca il gioco', async () => {
    const d = deps();
    const out = await runXUnityAiTranslation({ ...base, translate: async texts => texts.map(() => null), deps: d });
    expect(out.status).toBe('failed');
    expect(d.write).not.toHaveBeenCalled();
  });

  it('senza testi catturati, o senza file, chiede di giocare prima', async () => {
    const translate = vi.fn(translateAll);
    expect(await runXUnityAiTranslation({ ...base, translate, deps: deps({ readCaptured: async () => [] }) }))
      .toEqual({ status: 'no-captures' });
    expect(await runXUnityAiTranslation({
      ...base, translate, deps: deps({ readCaptured: async () => { throw new Error('File traduzioni non trovato'); } }),
    })).toEqual({ status: 'no-captures' });
    expect(translate).not.toHaveBeenCalled();
  });

  it('le righe di soli tag non vanno all\'AI e si riscrivono uguali, coprendo quelle rotte da Google', async () => {
    // Visto su The Séance of Blake Manor: Google ha scritto `<indice sprite=69 tinta=1>`.
    const d = deps({
      readCaptured: async () => [
        { original: '<sprite index=69 tint=1>', translated: '<indice sprite=69 tinta=1>', line_number: 1 },
        { original: '{Submit}', translated: '{Invia}', line_number: 2 },
        { original: '<sprite index=6 tint=1> Back', translated: '<sprite index=6 tint=1> Indietro', line_number: 3 },
      ],
    });
    const translate = vi.fn(async (texts: string[]) => texts.map(() => '<sprite index=6 tint=1> Indietro'));
    const out = await runXUnityAiTranslation({ ...base, translate, deps: d });

    expect(translate).toHaveBeenCalledWith(['<sprite index=6 tint=1> Back'], expect.any(String), false);
    expect(d.write.mock.calls[0][3]).toEqual([
      { original: '<sprite index=69 tint=1>', translated: '<sprite index=69 tint=1>', line_number: 0 },
      { original: '{Submit}', translated: '{Submit}', line_number: 0 },
      { original: '<sprite index=6 tint=1> Back', translated: '<sprite index=6 tint=1> Indietro', line_number: 0 },
    ]);
    expect(out).toMatchObject({ status: 'done', changed: 3, failed: 0, total: 3 });
  });

  it('scarta la traduzione che perde o cambia un tag', async () => {
    const d = deps({
      readCaptured: async () => [
        { original: '<b>Quit</b> game?', translated: '<b>Uscire</b> gioco?', line_number: 1 },
        { original: '<sprite index=7 tint=1> Defaults', translated: '', line_number: 2 },
        { original: 'Actions in the <color=#b17e0f>Mindmap</color>.', translated: 'Azioni nella <color=#b17e0f>mappa</color>.', line_number: 3 },
      ],
    });
    const out = await runXUnityAiTranslation({
      ...base,
      translate: async () => [
        'Uscire dal gioco?',
        '<indice sprite=7 tinta=1> Predefiniti',
        // Visto su Blake Manor: stessi tag, ma la parola è uscita dal <color>.
        'Azioni nella mappa mentale <color=#b17e0f></color>.',
      ],
      deps: d,
    });
    expect(d.write).not.toHaveBeenCalled();
    expect(out.status).toBe('failed');
  });

  it('se i colori interni si perdono, meglio la frase in italiano senza che in inglese', async () => {
    // Blake Manor, 24/12/2026: restava «You have unlocked a Mystery…».
    const line = '<color=#CFCFCF>You have unlocked a <color=#D3991E>Mystery</color>. You should <color=#D3991E>Investigate</color> it.</color>';
    const d = deps({ readCaptured: async () => [], scriptTexts: async () => [line] });
    const translate = vi.fn(async (texts: string[]) => texts.map(t => (t.includes('<')
      ? '<color=#CFCFCF>Hai sbloccato un Mistero <color=#D3991E></color>.</color>'
      : 'Hai sbloccato un Mistero. Dovresti indagare.')));
    await runXUnityAiTranslation({ ...base, translate, deps: d });
    expect(translate).toHaveBeenLastCalledWith(['You have unlocked a Mystery. You should Investigate it.'], expect.any(String), true);
    const written = '<color=#CFCFCF>Hai sbloccato un Mistero. Dovresti indagare.</color>';
    expect(d.write.mock.calls[0][3]).toEqual([{ original: line, translated: written, line_number: 0 }]);

    // Al clic dopo è già fatta.
    translate.mockClear();
    const again = deps({ readCaptured: async () => [], scriptTexts: async () => [line], readOwn: async () => [{ original: line, translated: written, line_number: 1 }] });
    await runXUnityAiTranslation({ ...base, translate, deps: again });
    expect(translate).not.toHaveBeenCalled();
  });

  it('chiede di nuovo le traduzioni che rompono tag o parentesi, e scarta quelle ancora rotte', async () => {
    // Blake Manor: la guardia dei segnaposto ha riattaccato `[ASK ABOUT …]` in
    // inglese, e un `[[T1]]` storpiato ha lasciato «Premi [».
    const press = '<color=#D3991E>Press <color=#FFFFFF>{InteractionA}</color> to proceed.</color>';
    const ask = "2. [ASK ABOUT MISSUS MANTOVANI'S INVITATION]";
    const d = deps({
      readCaptured: async () => [
        { original: press, translated: '', line_number: 1 },
        { original: ask, translated: '', line_number: 2 },
        { original: 'Credits', translated: 'Crediti', line_number: 3 },
      ],
    });
    const broken = "2. [CHIEDERE DELL'INVITO DELLA SIGNORA MANTOVANI] [ASK ABOUT MISSUS MANTOVANI'S INVITATION]";
    const translate = vi.fn(async (texts: string[]) => (texts.length > 1
      ? ['<color=#D3991E>Premi [<color=#FFFFFF>{InteractionA}</color> per procedere.</color>', broken, 'Crediti']
      : texts[0] === press ? ['<color=#D3991E>Premi <color=#FFFFFF>{InteractionA}</color> per procedere.</color>'] : [broken]));
    const out = await runXUnityAiTranslation({ ...base, translate, deps: d });

    expect(translate.mock.calls.slice(1).map(c => c[0])).toEqual([[press], [ask]]);
    expect(translate.mock.calls[1][1]).toBe(translate.mock.calls[0][1]);
    expect(d.write.mock.calls.at(-1)![3]).toEqual([
      { original: press, translated: '<color=#D3991E>Premi <color=#FFFFFF>{InteractionA}</color> per procedere.</color>', line_number: 0 },
      { original: 'Credits', translated: 'Crediti', line_number: 0 },
    ]);
    expect(out).toMatchObject({ status: 'done', changed: 2, failed: 1 });
  });

  it('le righe che Google ha lasciato uguali restano uguali e non vanno all\'AI', async () => {
    // Blake Manor: «Inv» e «Fre» sono Invio e Freccia, già italiano; l'AI li rendeva «Gioca» e «Libro».
    const d = deps({
      readCaptured: async () => [
        { original: '<b>Inv</b>', translated: '<b>Inv</b>', line_number: 1 },
        { original: '<b>Fre</b> / <sprite index=20 tint=1>', translated: '<b>Fre</b> / <sprite index=20 tint=1>', line_number: 2 },
        { original: 'VSync', translated: 'VSync', line_number: 3 },
        { original: 'Options', translated: 'Opzioni', line_number: 4 },
      ],
    });
    const translate = vi.fn(async (texts: string[]) => texts.map(() => 'Opzioni (AI)'));
    await runXUnityAiTranslation({ ...base, translate, deps: d });

    expect(translate).toHaveBeenCalledWith(['Options'], expect.any(String), false);
    expect(d.write.mock.calls[0][3]).toEqual([
      { original: '<b>Inv</b>', translated: '<b>Inv</b>', line_number: 0 },
      { original: '<b>Fre</b> / <sprite index=20 tint=1>', translated: '<b>Fre</b> / <sprite index=20 tint=1>', line_number: 0 },
      { original: 'VSync', translated: 'VSync', line_number: 0 },
      { original: 'Options', translated: 'Opzioni (AI)', line_number: 0 },
    ]);
  });

  it('rimpicciolisce le etichette che non entrano, solo dove il gioco usa TextMeshPro', async () => {
    const T: Record<string, string> = {
      'Text Scroll Speed': 'Velocità scorrimento testo', 'Dialogue Text Size': 'Dimensione testo dialoghi',
      'Cursor Size': 'Dimensione cursore', 'Adjusts the speed of all text.': 'Regola la velocità di scorrimento di tutto il testo.',
      'Old Rusty Key': 'Vecchia chiave arrugginita', Resume: 'Riprendi', No: 'Nessuno', '<b>Bar</b>': '<b>Barra</b>',
    };
    const lines = (extra: string[]) => [...Object.keys(T), ...extra].map((original, i) => ({ original, translated: '', line_number: i }));
    const run = async (extra: string[]) => {
      const d = deps({ readCaptured: async () => lines(extra) });
      const translate = vi.fn(async (texts: string[]) => texts.map(t => T[t] ?? null));
      await runXUnityAiTranslation({ ...base, lang: 'it', translate, deps: d });
      return new Map(((d.write.mock.calls.at(-1) as unknown[])[3] as XUnityEntry[]).map(e => [e.original, e.translated]));
    };
    const tmp = await run(['<sprite index=6 tint=1>']);
    expect(tmp.get('Text Scroll Speed')).toBe('<size=76%>Velocità scorrimento testo</size>');
    expect(tmp.get('Dialogue Text Size')).toBe('<size=80%>Dimensione testo dialoghi</size>');
    expect(tmp.get('Cursor Size')).toBe('Dimensione cursore');
    expect(tmp.get('Old Rusty Key')).toBe('Vecchia chiave arrugginita'); // un oggetto, non una riga delle opzioni
    expect(tmp.get('Adjusts the speed of all text.')).toBe('Regola la velocità di scorrimento di tutto il testo.');
    expect(tmp.get('<b>Bar</b>')).toBe('<size=60%><b>Bar</b></size>');
    expect(tmp.get('No')).toBe('No');

    // Già nostra e non più catturata: si adatta lo stesso, e la seconda volta resta com'è.
    let mine: XUnityEntry[] = [
      { original: 'Camera FOV', translated: 'Campo visivo della telecamera', line_number: 1 },
      { original: '<sprite index=6 tint=1>', translated: '<sprite index=6 tint=1>', line_number: 2 },
    ];
    for (let click = 0; click < 2; click++) {
      const d = deps({ readCaptured: async () => [{ original: 'Resume', translated: '', line_number: 1 }], readOwn: async () => mine });
      await runXUnityAiTranslation({ ...base, lang: 'it', translate: async texts => texts.map(t => T[t] ?? null), deps: d });
      mine = (d.write.mock.calls.at(-1) as unknown[])[3] as XUnityEntry[];
      expect(mine.find(e => e.original === 'Camera FOV')?.translated).toBe('<size=68%>Campo visivo della telecamera</size>');
    }

    const plain = await run([]);
    expect([...plain.values()].join()).not.toContain('<size');
  });

  it('accorcia le etichette che superano il loro spazio, non le frasi', async () => {
    // Visto su Blake Manor: «Modalità di gioco» accavallava le schede delle Opzioni.
    const d = deps({
      readCaptured: async () => [
        { original: 'Gameplay', translated: '', line_number: 1 },
        { original: 'Vignette', translated: '', line_number: 2 },
        { original: 'Options', translated: '', line_number: 3 },
        { original: "Adjusts the game's vignette.", translated: '', line_number: 4 },
      ],
    });
    const first: Record<string, string> = {
      Gameplay: 'Modalità di gioco', Vignette: 'Effetto vignettatura', Options: 'Opzioni',
      "Adjusts the game's vignette.": "Regola l'effetto di vignettatura del gioco.",
    };
    const short: Record<string, string> = { Gameplay: 'Gioco', Vignette: 'Vignettatura' };
    const translate = vi.fn(async (texts: string[], context?: string) =>
      texts.map(t => (context?.includes('too long') ? short[t] : first[t]) ?? null));

    await runXUnityAiTranslation({ ...base, translate, deps: d });

    expect(labelLimit('Gameplay')).toBe(11);
    expect(labelThreshold('Gameplay')).toBe(13);
    // «Opzioni» e la frase non si toccano: una chiamata in più per ciascuna etichetta lunga.
    expect(translate).toHaveBeenCalledTimes(3);
    expect(translate.mock.calls[1]).toEqual([['Gameplay'], expect.stringContaining('"Modalità di gioco" is too long: shorten it to at most 11 characters')]);
    expect(translate.mock.calls[2]).toEqual([['Vignette'], expect.stringContaining('"Effetto vignettatura"')]);
    expect(d.write.mock.calls[0][3]).toEqual([
      { original: 'Gameplay', translated: 'Gioco', line_number: 0 },
      { original: 'Vignette', translated: 'Vignettatura', line_number: 0 },
      { original: 'Options', translated: 'Opzioni', line_number: 0 },
      { original: "Adjusts the game's vignette.", translated: "Regola l'effetto di vignettatura del gioco.", line_number: 0 },
    ]);
  });

  it('tiene la prima traduzione se la versione corta non è più corta, perde un tag o non arriva', async () => {
    const d = deps({
      readCaptured: async () => [
        { original: 'Cursor Size', translated: '', line_number: 1 },
        { original: '<b>Camera FOV</b>', translated: '', line_number: 2 },
        { original: 'Paused', translated: '', line_number: 3 },
        { original: 'Screen Mode', translated: '', line_number: 4 },
        { original: 'Crouch', translated: '', line_number: 5 },
      ],
    });
    const first: Record<string, string> = {
      'Cursor Size': 'Dimensione del cursore', '<b>Camera FOV</b>': '<b>Campo visivo della telecamera</b>', Paused: 'Messa in pausa',
      'Screen Mode': 'Modalità di visualizzazione dello schermo', Crouch: 'Accovacciati',
    };
    const short: Record<string, string> = {
      'Cursor Size': 'Grandezza del puntatore del mouse', '<b>Camera FOV</b>': 'FOV camera',
      // Più corta ma ancora oltre la soglia: non vale la pena.
      'Screen Mode': 'Modalità visualizzazione schermo',
      // Visto in gioco: una parola che la prima traduzione non aveva.
      Crouch: 'Agg',
    };
    await runXUnityAiTranslation({
      ...base, deps: d, translate: async (texts, context) => texts.map(t => (context?.includes('too long') ? short[t] : first[t]) ?? null),
    });
    expect(d.write.mock.calls[0][3].map((e: XUnityEntry) => e.translated))
      .toEqual(['Dimensione del cursore', '<b>Campo visivo della telecamera</b>', 'Messa in pausa', 'Modalità di visualizzazione dello schermo', 'Accovacciati']);

    // Se la seconda chiamata fallisce si scrive comunque la prima.
    const d2 = deps({ readCaptured: async () => [{ original: 'Paused', translated: '', line_number: 1 }] });
    const out = await runXUnityAiTranslation({
      ...base, deps: d2, translate: async (texts, context) => { if (context?.includes('too long')) throw new Error('rate limit'); return ['Messa in pausa']; },
    });
    expect(out).toMatchObject({ status: 'done', changed: 1 });
    expect(d2.write.mock.calls[0][3][0].translated).toBe('Messa in pausa');
  });

  it('traduce a gruppi di 20 in ordine di cattura, con i testi del gruppo come contesto', async () => {
    // Blake Manor: da solo «Draw» (accanto a «Sigil Mode», «Hold») diventava «Pareggio».
    const captured = Array.from({ length: 45 }, (_, i) => ({ original: `Text ${i}`, translated: '', line_number: i }));
    const d = deps({ readCaptured: async () => captured });
    const translate = vi.fn(async (texts: string[]) => texts.map(t => `Testo ${t.slice(5)}`));
    const progress: [number, number][] = [];
    const out = await runXUnityAiTranslation({ ...base, translate, deps: d, onProgress: (a, b) => progress.push([a, b]) });

    expect(translate.mock.calls.map(c => c[0].length)).toEqual([20, 20, 5]);
    expect(translate.mock.calls[1][0][0]).toBe('Text 20');
    expect(translate.mock.calls[1][1]).toContain('"Text 39"');
    expect(translate.mock.calls[1][1]).not.toContain('"Text 40"');
    expect(progress).toEqual([[20, 45], [40, 45], [45, 45]]);
    expect(out).toMatchObject({ status: 'done', changed: 45 });
  });

  it('un gruppo che fallisce non ferma gli altri', async () => {
    const captured = Array.from({ length: 25 }, (_, i) => ({ original: `Text ${i}`, translated: '', line_number: i }));
    const d = deps({ readCaptured: async () => captured });
    let call = 0;
    const out = await runXUnityAiTranslation({
      ...base, deps: d,
      translate: async texts => { if (call++ === 0) throw new Error('rate limit'); return texts.map(t => `Testo ${t.slice(5)}`); },
    });
    expect(out).toMatchObject({ status: 'done', changed: 5, failed: 20, total: 25 });
  });

  it('un errore della traduzione o della scrittura è un fallimento, non un successo', async () => {
    expect(await runXUnityAiTranslation({
      ...base, translate: async () => { throw new Error('rate limit'); }, deps: deps(),
    })).toMatchObject({ status: 'failed', reason: expect.stringContaining('rate limit') });
    expect(await runXUnityAiTranslation({
      ...base, translate: translateAll, deps: deps({ write: async () => { throw new Error('disco pieno'); } }),
    })).toMatchObject({ status: 'failed', reason: expect.stringContaining('disco pieno') });
  });

  describe('pre-traduzione dai file del gioco', () => {
    const LINES = ['And your task?', 'It is firmly locked.', 'Investigate the chapel'];
    const IT: Record<string, string> = {
      'And your task?': 'E il suo compito?', 'It is firmly locked.': 'È ben chiuso a chiave.',
      'Investigate the chapel': 'Indaga nella cappella', 'New Game': 'Nuova partita',
    };
    const translateIt = async (texts: string[]) => texts.map(t => IT[t] ?? null);

    it('traduce i testi dei file anche se XUnity non ha ancora catturato niente', async () => {
      const d = deps({ readCaptured: async () => { throw new Error('File traduzioni non trovato'); }, scriptTexts: async () => LINES });
      const out = await runXUnityAiTranslation({ ...base, translate: translateIt, deps: d });

      expect(d.write).toHaveBeenCalledWith('C:/game', 'nl', 'Game', LINES.map(original => ({ original, translated: IT[original], line_number: 0 })));
      expect(out).toMatchObject({ status: 'done', changed: 3, failed: 0, total: 3 });
    });

    it('riprende: non ritraduce i testi già nel file, che restano; le catture si ritraducono sempre', async () => {
      const d = deps({
        readCaptured: async () => [{ original: 'New Game', translated: 'Nuovo gioco', line_number: 1 }],
        readOwn: async () => [
          { original: 'And your task?', translated: 'E il tuo compito?', line_number: 1 },
          { original: 'New Game', translated: 'Gioco nuovo', line_number: 2 },
        ],
        scriptTexts: async () => LINES,
      });
      const translate = vi.fn(translateIt);
      const out = await runXUnityAiTranslation({ ...base, translate, deps: d });

      expect(translate.mock.calls.map(c => c[0])).toEqual([['New Game'], ['It is firmly locked.', 'Investigate the chapel']]);
      expect(d.write).toHaveBeenCalledWith('C:/game', 'nl', 'Game', [
        { original: 'And your task?', translated: 'E il tuo compito?', line_number: 0 },
        { original: 'New Game', translated: 'Nuova partita', line_number: 0 },
        { original: 'It is firmly locked.', translated: 'È ben chiuso a chiave.', line_number: 0 },
        { original: 'Investigate the chapel', translated: 'Indaga nella cappella', line_number: 0 },
      ]);
      expect(out).toMatchObject({ status: 'done', changed: 3, total: 3 });
    });

    it('una ritraduzione fallita lascia quella di prima', async () => {
      const d = deps({
        readCaptured: async () => [{ original: 'Quit', translated: 'Esci', line_number: 1 }],
        readOwn: async () => [{ original: 'Quit', translated: 'Esci dal gioco', line_number: 1 }],
      });
      await runXUnityAiTranslation({ ...base, translate: async texts => texts.map(() => null), deps: d });

      expect(d.write).not.toHaveBeenCalled(); // tutto fallito: il file resta com'è
      const d2 = deps({
        readCaptured: async () => [{ original: 'Quit', translated: 'Esci', line_number: 1 }, { original: 'New Game', translated: '', line_number: 2 }],
        readOwn: async () => [{ original: 'Quit', translated: 'Esci dal gioco', line_number: 1 }],
      });
      await runXUnityAiTranslation({ ...base, translate: translateIt, deps: d2 });
      expect(d2.write).toHaveBeenCalledWith('C:/game', 'nl', 'Game', [
        { original: 'Quit', translated: 'Esci dal gioco', line_number: 0 },
        { original: 'New Game', translated: 'Nuova partita', line_number: 0 },
      ]);
    });

    it('segna come «bulk» i gruppi dei file, senza mescolarli con le catture', async () => {
      const d = deps({
        readCaptured: async () => [{ original: 'New Game', translated: '', line_number: 1 }],
        scriptTexts: async () => LINES,
      });
      const translate = vi.fn(translateIt);
      await runXUnityAiTranslation({ ...base, translate, deps: d });

      expect(translate.mock.calls.map(c => [c[0], c[2]])).toEqual([
        [['New Game'], false],
        [LINES, true],
      ]);
    });

    it("salva il file a intervalli, così chiudere l'app non butta ore di lavoro", async () => {
      const many = Array.from({ length: 250 }, (_, i) => `Line number ${i}`);
      const d = deps({ readCaptured: async () => [], scriptTexts: async () => many });
      await runXUnityAiTranslation({ ...base, translate: async texts => texts.map(t => `Riga ${t}`), deps: d });

      expect(d.write).toHaveBeenCalledTimes(2);
      expect((d.write.mock.calls[0] as unknown[])[3]).toHaveLength(200);
      expect((d.write.mock.calls[1] as unknown[])[3]).toHaveLength(250);
    });
  });

  it('salva e fa avanzare la barra anche mentre recupera le righe coi tag rotti', async () => {
    const many = Array.from({ length: 30 }, (_, i) => `Take the <b>key</b> number ${i}`);
    const d = deps({ readCaptured: async () => [], scriptTexts: async () => many });
    const progress: number[][] = [];
    const translate = async (texts: string[]) => texts.map(t => (t.includes('<') ? 'Prendi <b></b> la chiave' : `Prendi: ${t}`));
    const out = await runXUnityAiTranslation({ ...base, translate, deps: d, onProgress: (a, b) => progress.push([a, b]) });

    expect(out).toMatchObject({ status: 'done', changed: 30, failed: 0 });
    // Il secondo gruppo di recupero trova già salvato il primo.
    const sizes = (d.write.mock.calls as unknown[][]).map(c => (c[3] as unknown[]).length);
    expect(sizes).toEqual([20, 30]);
    expect(progress.at(-1)).toEqual([90, 90]);
  });

  describe('traduttori fermi', () => {
    const many = Array.from({ length: 1000 }, (_, i) => `Line number ${i}`);

    it('con tutti i traduttori in pausa si ferma invece di passare i gruppi a vuoto', async () => {
      const d = deps({ readCaptured: async () => [], scriptTexts: async () => many });
      const translate = vi.fn(async (texts: string[]) => texts.map(() => null));
      const out = await runXUnityAiTranslation({ ...base, translate, deps: d });

      // 3 gruppi vuoti, un minuto d'attesa, per 6 volte; poi altri 3 e basta.
      expect(d.sleep).toHaveBeenCalledTimes(6);
      expect(d.sleep).toHaveBeenCalledWith(60_000);
      expect(translate).toHaveBeenCalledTimes(21);
      expect(out).toMatchObject({ status: 'failed' });
    });

    it('riparte quando i traduttori tornano, e dice che si è fermato solo se non tornano', async () => {
      const d = deps({ readCaptured: async () => [], scriptTexts: async () => many });
      let calls = 0;
      // I primi 4 gruppi vuoti (pausa di un provider), poi traduce tutto.
      const translate = async (texts: string[]) => texts.map(t => (++calls > 80 ? `Riga ${t}` : null));
      const out = await runXUnityAiTranslation({ ...base, translate, deps: d });

      expect(d.sleep).toHaveBeenCalledTimes(1);
      expect(out).toMatchObject({ status: 'done', changed: 920, failed: 80, stopped: false });
    });

    it('fermo a metà: tiene ciò che ha tradotto e lo segnala', async () => {
      const d = deps({ readCaptured: async () => [], scriptTexts: async () => many });
      let calls = 0;
      const translate = async (texts: string[]) => texts.map(t => (++calls <= 100 ? `Riga ${t}` : null));
      const out = await runXUnityAiTranslation({ ...base, translate, deps: d });

      expect(out).toMatchObject({ status: 'done', changed: 100, failed: 900, stopped: true });
    });
  });
  describe('tag spezzati', () => {
    // Dai pensieri del protagonista di The Séance of Blake Manor.
    const G = '<color=#929292>';
    it('riunisce i tag chiusi e riaperti uguali', () => {
      expect(mergeSplitTags(`${G}<i>She arrived in Lisbon in Ju</i></color>${G}<i>ne</i></color>${G}<i>. She then</i></color>`))
        .toBe(`${G}<i>She arrived in Lisbon in June. She then</i></color>`);
      expect(mergeSplitTags(`${G}<i>they </i></color>${G}<i><b>can't</b></i></color>${G}<i> be</i></color>`))
        .toBe(`${G}<i>they <b>can't</b> be</i></color>`);
    });

    it('lascia stare tag diversi, testo in mezzo e tag senza chiusura', () => {
      const cases = [
        `${G}<i>a</i></color><color=#ff0000><i>b</i></color>`,
        '<i>a</i> <i>b</i>',
        '<b>[</b> <b>TELL HIM THE TRUTH</b>',
        '<i><sprite index=6 tint=1>a</i>',
        'Plain text',
      ];
      for (const c of cases) expect(mergeSplitTags(c)).toBe(c);
      expect(mergeSplitTags('<b>[</b><b> TELL</b>')).toBe('<b>[ TELL</b>');
    });

    it('manda al modello il testo riunito e scrive la riga sotto l\'originale', async () => {
      const original = `${G}<i>What is... Is </i></color>${G}<i>that</i></color>`;
      const d = deps({ readCaptured: async () => [], scriptTexts: async () => [original] });
      const translate = vi.fn(async (texts: string[]) => texts.map(() => `${G}<i>Cos'è... È quello</i></color>`));
      const out = await runXUnityAiTranslation({ ...base, translate, deps: d });

      expect(translate.mock.calls[0][0]).toEqual([`${G}<i>What is... Is that</i></color>`]);
      expect(d.write.mock.calls.at(-1)![3]).toEqual([
        { original, translated: `${G}<i>Cos'è... È quello</i></color>`, line_number: 0 },
      ]);
      expect(out).toMatchObject({ status: 'done', changed: 1 });
    });

    it('scarta una traduzione che chiude i tag troppo presto, e rifà quella già nel file', async () => {
      const original = `${G}<i>Simon Coventry is really Henry Blake, ousted heir of the Blake title.</i></color>`;
      const early = `${G}<i>Simon Coventry è in realtà Henry Blake</i></color>, erede spodestato del titolo dei Blake.`;
      const good = `${G}<i>Simon Coventry è in realtà Henry Blake, erede spodestato del titolo dei Blake.</i></color>`;
      const d = deps({
        readCaptured: async () => [],
        scriptTexts: async () => [original],
        readOwn: async () => [{ original, translated: early, line_number: 1 }],
      });
      const translate = vi.fn()
        .mockResolvedValueOnce([early])
        .mockResolvedValueOnce([good]);
      const out = await runXUnityAiTranslation({ ...base, translate, deps: d });

      expect(translate).toHaveBeenCalledTimes(2);
      expect(d.write.mock.calls.at(-1)![3]).toEqual([{ original, translated: good, line_number: 0 }]);
      expect(out).toMatchObject({ status: 'done', changed: 1 });
    });

    it('una riga già nel file coi tag spezzati come l’originale non si rifà', async () => {
      const original = `${G}<i>This is Ward </i></color>${G}<i>thinking to himself.</i></color>`;
      const translated = `${G}<i>Questo è Ward </i></color>${G}<i>che pensa tra sé.</i></color>`;
      const d = deps({
        readCaptured: async () => [],
        scriptTexts: async () => [original],
        readOwn: async () => [{ original, translated, line_number: 1 }],
      });
      const translate = vi.fn(async (texts: string[]) => texts.map(() => null));
      await runXUnityAiTranslation({ ...base, translate, deps: d });
      expect(translate).not.toHaveBeenCalled();
    });

    it('un termine tradotto in più parole può allargare il suo tag', async () => {
      const original = '<i>Look up the </i><color=#FFA61A><i>resurrectix</i></color><i>.</i>';
      const translated = '<i>Cerca i </i><color=#FFA61A><i>simboli di resurrezione druidica</i></color><i>.</i>';
      const d = deps({ readCaptured: async () => [], scriptTexts: async () => [original] });
      const out = await runXUnityAiTranslation({ ...base, translate: async () => [translated], deps: d });
      expect(out).toMatchObject({ status: 'done', changed: 1 });
    });
  });
});
