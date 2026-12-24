import { beforeEach, describe, expect, it, vi } from 'vitest';

const ollamaFetchMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ai/ollama-http', () => ({ ollamaFetch: ollamaFetchMock, OLLAMA_BASE_URL: 'http://127.0.0.1:11434' }));

import { setChainPreset, translateWithFallback } from '@/lib/ai/ai-translate-direct';
import { isSameInTarget, menuTermTranslations } from '@/lib/translation/menu-terms';

const it_ = (texts: string[], hint?: string, src: string | undefined = 'en', tgt = 'it') =>
  [...menuTermTranslations(texts, src, tgt, hint)];

describe('voci di menu comuni', () => {
  it('«Borderless» non diventa uguale a «Fullscreen»', () => {
    expect(it_(['Fullscreen', 'Borderless'])).toEqual([[0, 'Schermo intero'], [1, 'Senza bordi']]);
  });

  it('una parola comune da sola resta al modello, in un menu no', () => {
    expect(it_(['Back', 'He came back.'])).toEqual([]);
    expect(it_(['Back', 'Display', 'Medium'])).toEqual([[0, 'Indietro'], [1, 'Schermo'], [2, 'Medio']]);
  });

  it('«No» accanto a «Yes» in un menu resta «No»', () => {
    expect(it_(['Yes', 'No', 'Quit']).map(x => x[1])).toEqual(['Sì', 'No', 'Esci']);
    expect(it_(['No', 'I know nothing.'])).toEqual([]);
  });

  it('tiene maiuscole e spazi della voce', () => {
    expect(it_([' MAIN MENU '])).toEqual([[0, ' MENU PRINCIPALE ']]);
    expect(it_(['fullscreen'])).toEqual([[0, 'schermo intero']]);
  });

  it('il glossario dell’utente decide per primo', () => {
    expect(it_(['Options', 'Settings'], 'Options=Preferenze')).toEqual([[1, 'Impostazioni']]);
    expect(it_(['On', 'Off', 'Low'], 'Common=Comune').map(x => x[1])).toEqual(['Attivato', 'Disattivato', 'Basso']);
  });

  it('riconosce le voci uguali in italiano, e solo quelle', () => {
    expect(['FPS', ' Volume ', 'Low', 'Paul', 'constructor'].map(x => isSameInTarget(x, 'it'))).toEqual([true, true, false, false, false]);
    expect(isSameInTarget('FPS', 'fr')).toBe(false);
  });

  it('non tocca le altre lingue né nomi ereditati dagli oggetti', () => {
    expect(it_(['Options'], undefined, 'en', 'fr')).toEqual([]);
    expect(it_(['Options'], undefined, 'de')).toEqual([]);
    expect(it_(['constructor', 'toString'])).toEqual([]);
  });
});

describe('nella catena di traduzione', () => {
  const asked: string[] = [];
  beforeEach(() => {
    asked.length = 0;
    setChainPreset('free');
    ollamaFetchMock.mockReset();
    ollamaFetchMock.mockImplementation(async (path: string, init?: { body?: string }) => {
      const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body, text: async () => '' });
      if (path === '/api/tags') return json({ models: [{ name: 'qwen3.5:35b-a3b' }] });
      const text = JSON.parse(init?.body || '{}').messages.at(-1).content as string;
      asked.push(text);
      if (text === 'Two doors') throw new Error('timeout');
      return json({ message: { content: `it ${text}` } });
    });
  });
  const run = (texts: string[]) =>
    translateWithFallback({ texts, targetLanguage: 'it', sourceLanguage: 'en', semanticRag: 'off', reflection: 'off' });

  it('al modello vanno solo le altre righe, e gli indici restano quelli giusti', async () => {
    const res = await run(['Main Menu', 'One door', 'Fullscreen', 'Two doors']);
    expect(res.translations).toEqual(['Menu principale', 'it One door', 'Schermo intero', 'Two doors']);
    expect(res.unansweredIndexes).toEqual([3]);
    expect(asked).not.toContain('Main Menu');
  });

  it('un gruppo di sole voci note non chiama nessuno', async () => {
    expect(await run(['Main Menu', 'Fullscreen'])).toEqual({ translations: ['Menu principale', 'Schermo intero'], provider: 'menu-terms', success: true });
    expect(ollamaFetchMock).not.toHaveBeenCalled();
  });
});
