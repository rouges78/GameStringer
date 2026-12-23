import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/client-logger', () => ({
  clientLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const ollamaFetchMock = vi.fn();
vi.mock('@/lib/ai/ollama-http', () => ({
  ollamaFetch: (...args: unknown[]) => ollamaFetchMock(...args),
  OLLAMA_BASE_URL: 'http://127.0.0.1:11434',
}));

import { answeredTranslations, translateWithFallback, setChainPreset } from '@/lib/ai/ai-translate-direct';

function json(body: unknown) {
  return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
}

describe('Ollama generico nella catena gratuita', () => {
  beforeEach(() => {
    ollamaFetchMock.mockReset();
    setChainPreset('free');
  });

  it('chiede a qwen di non ragionare, così la risposta non arriva vuota', async () => {
    const chatBodies: Record<string, unknown>[] = [];
    ollamaFetchMock.mockImplementation(async (path: string, init?: { body?: string }) => {
      if (path === '/api/tags') return json({ models: [{ name: 'qwen3.5:35b-a3b' }] });
      const body = JSON.parse(init?.body || '{}');
      chatBodies.push(body);
      // Come Ollama vero: senza think:false qwen3.5 spende num_predict nel ragionamento.
      return json({ message: { content: body.think === false ? 'Attivo' : '' } });
    });

    const res = await translateWithFallback({ texts: ['On'], targetLanguage: 'it', sourceLanguage: 'en', semanticRag: 'off' });

    expect(chatBodies[0]?.think).toBe(false);
    expect(res.provider).toBe('ollama');
    expect(res.translations).toEqual(['Attivo']);
  });

  it('anche il critico della riflessione non ragiona', async () => {
    const chatBodies: Record<string, unknown>[] = [];
    ollamaFetchMock.mockImplementation(async (path: string, init?: { body?: string }) => {
      if (path === '/api/tags') return json({ models: [{ name: 'qwen3.5:35b-a3b' }] });
      const body = JSON.parse(init?.body || '{}');
      chatBodies.push(body);
      return json({ message: { content: 'Inizia una nuova partita' } });
    });

    await translateWithFallback({
      texts: ['Start a new game'], targetLanguage: 'it', sourceLanguage: 'en', semanticRag: 'off', reflection: 'always',
    });

    // Prima la traduzione, poi il critico: senza think:false su Blake Manor
    // restava appeso 60 secondi per gruppo e veniva scartato.
    expect(chatBodies).toHaveLength(2);
    expect(chatBodies[1]?.think).toBe(false);
  });

  const chat = (answer: (text: string, timeoutMs: number) => string) => {
    ollamaFetchMock.mockImplementation(async (path: string, init?: { body?: string; timeoutMs?: number }) => {
      if (path === '/api/tags') return json({ models: [{ name: 'qwen3.5:35b-a3b' }] });
      const text = JSON.parse(init?.body || '{}').messages.at(-1).content as string;
      return json({ message: { content: answer(text, init?.timeoutMs ?? 0) } });
    });
  };
  const lines = ['One door', 'Two doors', 'Three doors', 'Four doors', 'Five doors'];
  const ask = () => translateWithFallback({ texts: lines, targetLanguage: 'it', sourceLanguage: 'en', semanticRag: 'off', reflection: 'off' });

  it('una riga scaduta si ritenta con più tempo, al suo posto', async () => {
    chat((text, timeoutMs) => {
      if (text === 'Two doors' && timeoutMs <= 60000) throw new Error('timeout');
      return `it ${text}`;
    });
    const res = await ask();
    expect(res.translations).toEqual(lines.map(l => `it ${l}`));
    expect(res.unansweredIndexes).toBeUndefined();
  });

  it('se non risponde neanche dopo, la riga è segnalata e non passa per tradotta', async () => {
    chat((text) => {
      if (text === 'Two doors') throw new Error('timeout');
      return `it ${text}`;
    });
    const res = await ask();
    expect(res.translations[1]).toBe('Two doors');
    expect(res.unansweredIndexes).toEqual([1]);
    expect(answeredTranslations(res)[1]).toBeNull();
  });

  it('con Ollama fermo smette dopo due ritentativi', async () => {
    const retried: string[] = [];
    chat((text, timeoutMs) => {
      if (timeoutMs > 60000) retried.push(text);
      if (lines.indexOf(text) < 2) return `it ${text}`;
      throw new Error('timeout');
    });
    const res = await ask();
    expect(retried).toEqual(['Three doors', 'Four doors']);
    expect(res.unansweredIndexes).toEqual([2, 3, 4]);
  });
});
