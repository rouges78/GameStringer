import { menuTermTranslations } from '@/lib/translation/menu-terms';
import { AgenticTranslator } from './agentic-translator';
import { maybeReflect, type ReflectionMode } from './reflection-translator';
import { type BatchHarvestResult, type HarvestInput } from '@/lib/context-harvester';
import { type GameGenre } from './genre-prompts';
import { clientLogger } from '@/lib/client-logger';
import { ollamaFetch } from './ollama-http';
import { buildOllamaOptions } from './ollama-options';
import { pickInstalledModel } from './ollama-model-name';
import { httpPostJson } from './http-proxy';
import { isTauri } from '@/lib/tauri-api';
import { providerUrl } from './provider-endpoints';

// Extracted modules
import {
  LANG_NAMES,
  NLLB_LANG_MAP,
  LANG_TO_CODE,
  PROVIDER_LABELS,
  OLLAMA_PROVIDERS,
  API_KEY_URLS,
} from '@/lib/translation/language-mappings';
import {
  blockProvider,
  isProviderBlocked,
  FREE_PROVIDERS,
  LANG_SENSITIVE_PROVIDERS,
  setCooldown,
  clearProviderFailures,
} from '@/lib/translation/provider-blocking';
import {
  type ChainPreset,
  CHAIN_PRESETS,
  getActiveChainPreset,
  getAutoProviderChain as _getAutoProviderChain,
} from '@/lib/translation/chain-presets';
import {
  recordProviderQuality,
  applyQualityHistory,
} from '@/lib/translation/provider-quality-tracker';
import { applyBenchmarkOrder, recordQaSample } from '@/lib/translation/benchmark-store';
import { reportBenchmarkSample } from '@/lib/benchmark-telemetry';
import { rejectBrokenTranslations } from './placeholder-guard';
import { buildTranslationPrompt } from '@/lib/translation/prompt-builder';

// Re-export everything for backwards compatibility
export { resetProviderBlocks } from '@/lib/translation/provider-blocking';
export { type ChainPreset, type ChainPresetInfo, CHAIN_PRESETS, setChainPreset, getChainPreset } from '@/lib/translation/chain-presets';
export { recordProviderQuality } from '@/lib/translation/provider-quality-tracker';

/**
 * AI Translation - Chiamate dirette API (NO API routes Next.js)
 * Supporta fallback automatico: Gemini → Groq → DeepSeek → OpenAI → originale
 */

export interface TranslateOptions {
  texts: string[];
  targetLanguage: string;
  sourceLanguage?: string;
  context?: string;
  /** «Annulla» della corsa: letto fra un gruppo di lotti e l'altro (UI-10). */
  shouldStop?: () => boolean;
  glossaryHint?: string;
  gameId?: string; // Usato per caricare il RAG locale
  useAgenticPipeline?: boolean; // Se true, usa il QA multi-agente per la massima qualità
  reflection?: ReflectionMode; // Pipeline auto-correttiva (write → reflect → refine): 'auto' (default, selettiva), 'always', 'off'
  uncensored?: boolean; // OPT-IN anti-censura: localizza fedelmente contenuti maturi già presenti nella sorgente, senza censurare/ammorbidire/rifiutare. Default OFF. Solo provider LLM.
  styleInstruction?: string; // DeepL Custom Instructions — es. "Usa un tono informale e amichevole"
  tmContext?: string; // RAG dalla Translation Memory — traduzioni simili come riferimento stile/terminologia
  semanticRag?: 'auto' | 'off'; // RAG semantico (embeddings Ollama su TM/glossario): 'auto' (default), 'off' per i path latency-sensitive (es. Live OCR)
  harvestedContext?: BatchHarvestResult; // Contesto auto-estratto dal Context Harvester
  harvestInputs?: HarvestInput[]; // Input per auto-harvest (se harvestedContext non fornito)
  gameGenre?: GameGenre; // Genere del gioco per prompt engineering avanzato
  // Custom Prompt System - per tutti i provider LLM
  customPrompt?: string; // Prompt personalizzato da aggiungere a tutte le traduzioni
  customPromptProvider?: string[]; // Quali provider applicano il custom prompt (default: tutti)
  persona?: string; // Persona/stile specifico (es. "medieval peasant", "sci-fi captain")
  tone?: string; // Tono specifico (es. "formal", "casual", "sarcastic")
  // DeepL Voice API
  enableVoice?: boolean; // Abilita traduzione vocale real-time
  speakerVoice?: string; // Voce specifica per TTS
  preserveVoice?: boolean; // Mantiene caratteristiche voce originale
  /** Interno alla catena: il provider non ha avuto risposta per la riga `index` (al suo posto c'è l'originale). */
  onUnanswered?: (index: number) => void;
}

export interface TranslateResult {
  translations: string[];
  provider: string;
  success: boolean;
  /** Con `success: false`: perché ogni provider della catena non ha tradotto. */
  error?: string;
  /** Statistiche del passaggio di riflessione (write → reflect → refine), se eseguito */
  reflection?: { candidates: number; refined: number; repaired?: number };
  /** Posizioni scartate dall'ultimo controllo (eco del prompt, segnaposto inventati): tornate all'originale. */
  rejectedIndexes?: number[];
  /** Posizioni a cui il modello non ha risposto (timeout, errore): in `translations` c'è l'originale. */
  unansweredIndexes?: number[];
}

/** Le traduzioni, con null dove il modello non ha risposto: per chi deve distinguerle da «rimasta uguale». */
export function answeredTranslations(res: Pick<TranslateResult, 'translations' | 'unansweredIndexes'>): (string | null)[] {
  const silent = new Set(res.unansweredIndexes ?? []);
  return res.translations.map((t, i) => (silent.has(i) ? null : t));
}


/**
 * Rileva la lingua dominante di un batch di testi.
 * Usato per saltare provider web (Lingva/MyMemory) quando la lingua
 * dichiarata non corrisponde al testo effettivo (es. testo DE con srcLang=es).
 */
function detectBatchLanguage(texts: string[]): string | null {
  const sample = texts.slice(0, 10).join(' ').toLowerCase();
  if (sample.length < 20) return null;
  
  const deMarkers = (sample.match(/[äöüß]|\b(der|die|das|und|mit|von|für|ein|eine|ist|nicht|sich|auf|dem|den|des|werden|haben|kann|nach|über|oder|wenn|auch|nur|noch|bei|aus|wie|aber|alle|sehr|zum|zur|einem|einer|kein|keine)\b/gi) || []).length;
  const esMarkers = (sample.match(/[áéíóúñ¿¡]|\b(el|la|los|las|del|por|para|una|que|con|más|como|este|esta|todo|puede|tiene|desde|pero|también|otro|otra|sobre|entre|sin)\b/gi) || []).length;
  const enMarkers = (sample.match(/\b(the|and|for|that|with|this|from|are|was|have|has|but|not|you|all|can|her|one|will|each|make|how|them|then|more|some|when|what|your|been|into|only|other|than|its)\b/gi) || []).length;
  const ptMarkers = (sample.match(/[ãõç]|\b(não|são|está|você|como|para|uma|mais|também|quando|muito|pode|isso|esse|essa|qual|pela|pelo|ainda|onde|depois|antes|aqui|outro|outra|entre|sobre|sem|desde|cada|todos|estas|estes|foram|será|suas|seus|nosso|nossa|dano|vida|inimigos|mostrar)\b/gi) || []).length;
  
  const max = Math.max(deMarkers, esMarkers, enMarkers, ptMarkers);
  if (max < 3) return null;
  if (deMarkers === max) return 'de';
  if (ptMarkers === max) return 'pt';
  if (esMarkers === max) return 'es';
  return 'en';
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// L'ultima volta che nessun provider ha tradotto, e perché. Chi mostra un
// errore all'utente lo legge da qui: fino al 13/11/2026 il motivo finiva solo
// nella console della webview, e String it falliva senza dire perché.
let lastChainFailure: { at: number; reason: string } | null = null;

/** Il motivo dell'ultimo fallimento di tutta la catena, se avvenuto dopo `since` (ms). */
export function getChainFailureSince(since: number): string | null {
  return lastChainFailure && lastChainFailure.at >= since
    ? `Nessun provider AI ha tradotto: ${lastChainFailure.reason}`
    : null;
}

function recordChainFailure(failures: string[]): string {
  const reason = clientLogger.redactSecrets(
    failures.length > 0 ? failures.join(' · ') : 'nessun provider configurato',
  );
  lastChainFailure = { at: Date.now(), reason };
  // Anche nel log di Tauri, dove chi prova l'app lo ritrova dopo.
  if (isTauri()) {
    import('@tauri-apps/api/core')
      .then(({ invoke }) => invoke('log_frontend_warning', { message: `[AI] nessun provider ha tradotto: ${reason}` }))
      .catch(() => {});
  }
  return reason;
}

/** Legge API keys da localStorage */
export function getApiKeys() {
  try {
    const settings = JSON.parse(localStorage.getItem('gameStringerSettings') || '{}');
    return {
      gemini: settings?.translation?.apiKey || '',
      groq: settings?.translation?.groqApiKey || '',
      deepseek: settings?.translation?.deepseekApiKey || settings?.deepseekApiKey || '',
      openai: settings?.translation?.openaiApiKey || settings?.openaiApiKey || settings?.voice?.openaiKey || '',
      anthropic: settings?.translation?.anthropicApiKey || settings?.anthropicApiKey || '',
      mistral: settings?.translation?.mistralApiKey || '',
      cohere: settings?.translation?.cohereApiKey || '',
      together: settings?.translation?.togetherApiKey || '',
      fireworks: settings?.translation?.fireworksApiKey || '',
      openrouter: settings?.translation?.openrouterApiKey || '',
      cerebras: settings?.translation?.cerebrasApiKey || '',
      deepl: settings?.translation?.deeplApiKey || '',
      qwen: settings?.translation?.qwenApiKey || '',
      modelwiz: settings?.translation?.modelwizApiKey || '',
      ollamaModel: settings?.translation?.ollamaModel || '',
      libretranslate: settings?.translation?.libretranslateUrl || '',
      azure: settings?.translation?.azureConfig || '',
    };
  } catch {
    return { gemini: '', groq: '', openai: '', deepseek: '', anthropic: '', mistral: '', cohere: '', together: '', fireworks: '', openrouter: '', cerebras: '', deepl: '', qwen: '', modelwiz: '', ollamaModel: '', libretranslate: '', azure: '' };
  }
}

/**
 * Temperatura scelta in Impostazioni → Traduzione → Parametri avanzati.
 *
 * Fino al 01/10/2026 lo slider salvava `translation.temperature` e nessuno la
 * leggeva: ogni provider qui sotto mandava 0.3 fisso. Ora la leggono i provider
 * cloud che già mandavano 0.3. Restano fuori Anthropic, che una temperatura non
 * l'ha mai mandata, e i modelli locali, che hanno le loro opzioni
 * (ollama-options.ts, pannello Ollama → Avanzate).
 * Tetto a 1: oltre, alcuni provider rispondono 400 e la catena li bloccherebbe
 * per il resto della sessione. Lo slider si ferma a 1 per lo stesso motivo.
 */
export function getUserTemperature(): number {
  try {
    const t = JSON.parse(localStorage.getItem('gameStringerSettings') || '{}')?.translation?.temperature;
    if (typeof t === 'number' && Number.isFinite(t)) return Math.min(1, Math.max(0, t));
  } catch { /* storage illeggibile: default */ }
  return 0.3;
}

/**
 * Persona, tono e istruzioni da Impostazioni → «Prompt personalizzato».
 *
 * La card li salvava in `gs_custom_prompt_settings` e nessuno li leggeva: il
 * prompt builder sapeva già usarli (opts.persona/tone/customPrompt), ma nessun
 * chiamante glieli passava. Entrano qui, all'ingresso della catena, solo se la
 * card è attiva e solo dove il chiamante non ha già deciso lui. Li usano i
 * provider che costruiscono il prompt con buildTranslationPrompt (gli LLM cloud);
 * Ollama, LM Studio e i motori MT hanno un prompt proprio o nessun prompt.
 */
export function withStoredCustomPrompt(opts: TranslateOptions): TranslateOptions {
  try {
    const raw = localStorage.getItem('gs_custom_prompt_settings');
    if (!raw) return opts;
    const s = JSON.parse(raw) as { enabled?: unknown; persona?: unknown; tone?: unknown; customPrompt?: unknown } | null;
    if (s?.enabled !== true) return opts;
    const pick = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    return {
      ...opts,
      persona: opts.persona ?? pick(s.persona),
      tone: opts.tone ?? pick(s.tone),
      customPrompt: opts.customPrompt ?? pick(s.customPrompt),
    };
  } catch {
    return opts;
  }
}


/** Traduzione con Gemini API - Default gemini-3.7-flash: stabile, nativamente
 *  multimodale, 1M di contesto e 64k di output. Fino al 31/12/2026 costa $0.75/1M
 *  input, metà di 3.5 Flash, che Google elenca ormai come modello legacy.
 *  Modello parametrizzabile via NEXT_PUBLIC_GEMINI_MODEL (es. `gemini-3.5-flash`,
 *  `gemini-3.1-flash-lite`). Stesso pattern di ANTHROPIC_MODEL. */
const GEMINI_MODEL =
  (typeof process !== 'undefined' && process.env?.NEXT_PUBLIC_GEMINI_MODEL) ||
  'gemini-3.7-flash';

async function translateWithGemini(
  apiKey: string,
  opts: TranslateOptions
): Promise<string[]> {
  const prompt = buildTranslationPrompt(opts);

  const res = await httpPostJson(
    `${providerUrl('gemini', `/models/${GEMINI_MODEL}:generateContent`)}?key=${apiKey}`,
    { 'Content-Type': 'application/json' },
    JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: getUserTemperature(), maxOutputTokens: 8192 },
    }),
  );

  if (res.status === 429) {
    throw new Error(`RateLimit`);
  }
  if (!res.ok) {
    throw new Error(`Gemini ${res.status}`);
  }

  const data = await res.json();
  const responseText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';

  try {
    const jsonMatch = responseText.match(/\[[\s\S]*\]/);
    if (jsonMatch) return JSON.parse(jsonMatch[0]);
  } catch {}

  return responseText
    .split('\n')
    .map((line: string) => line.replace(/^\d+\.\s*/, '').trim())
    .filter((line: string) => line.length > 0);
}

/** Traduzione con Gemini 3.1 Flash-Lite - Long context, cost-efficient */
async function translateWithGemini31FlashLite(
  apiKey: string,
  opts: TranslateOptions
): Promise<string[]> {
  const prompt = buildTranslationPrompt(opts);

  // Gemini 3.1 Flash-Lite: fino a 1M token context, metà costo di Gemini 2.0
  const res = await httpPostJson(
    `${providerUrl('gemini', '/models/gemini-3.1-flash-lite:generateContent')}?key=${apiKey}`,
    { 'Content-Type': 'application/json' },
    JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: getUserTemperature(),
        maxOutputTokens: 32768, // Aumentato per long-context
      },
    })
  );

  if (res.status === 429) {
    throw new Error(`RateLimit`);
  }
  if (!res.ok) {
    throw new Error(`Gemini31FlashLite ${res.status}`);
  }

  const data = await res.json();
  const responseText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';

  try {
    const jsonMatch = responseText.match(/\[[\s\S]*\]/);
    if (jsonMatch) return JSON.parse(jsonMatch[0]);
  } catch {}

  return responseText
    .split('\n')
    .map((line: string) => line.replace(/^\d+\.\s*/, '').trim())
    .filter((line: string) => line.length > 0);
}

/** Traduzione con DeepSeek API (fallback) */
async function translateWithDeepSeek(
  apiKey: string,
  opts: TranslateOptions
): Promise<string[]> {
  const prompt = buildTranslationPrompt(opts);

  const res = await httpPostJson(
    providerUrl('deepseek', '/chat/completions'),
    {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    JSON.stringify({
      model: 'deepseek-v4-flash',
      messages: [{ role: 'user', content: prompt }],
      temperature: getUserTemperature(),
      max_tokens: 8192,
    }),
  );

  if (res.status === 402 || res.status === 429) {
    blockProvider('deepseek');
    throw new Error(`DeepSeek ${res.status}`);
  }
  if (!res.ok) throw new Error(`DeepSeek ${res.status}`);

  const data = await res.json();
  const responseText = data?.choices?.[0]?.message?.content || '';

  try {
    const jsonMatch = responseText.match(/\[[\s\S]*\]/);
    if (jsonMatch) return JSON.parse(jsonMatch[0]);
  } catch {}

  return responseText
    .split('\n')
    .map((line: string) => line.replace(/^\d+\.\s*/, '').trim())
    .filter((line: string) => line.length > 0);
}

/** Traduzione con Groq API — Llama 3.3 70B (gratuito) */
async function translateWithGroq(
  apiKey: string,
  opts: TranslateOptions
): Promise<string[]> {
  const prompt = buildTranslationPrompt(opts);

  const res = await httpPostJson(
    providerUrl('groq', '/chat/completions'),
    {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    JSON.stringify({
      model: 'llama-3.3-70b-versatile',
      messages: [{ role: 'user', content: prompt }],
      temperature: getUserTemperature(),
      max_tokens: 8192,
    }),
  );

  if (res.status === 429) {
    throw new Error(`RateLimit`);
  }
  if (res.status === 413) {
    throw new Error(`ContentTooLarge`);
  }
  if (!res.ok) throw new Error(`Groq ${res.status}`);

  const data = await res.json();
  const responseText = data?.choices?.[0]?.message?.content || '';

  try {
    const jsonMatch = responseText.match(/\[[\s\S]*\]/);
    if (jsonMatch) return JSON.parse(jsonMatch[0]);
  } catch {}

  return responseText
    .split('\n')
    .map((line: string) => line.replace(/^\d+\.\s*/, '').trim())
    .filter((line: string) => line.length > 0);
}

/** Traduzione con Groq API — OpenAI GPT-OSS 120B (gratuito, ~500 tok/s) */
async function translateWithGroqGptOss(
  apiKey: string,
  opts: TranslateOptions
): Promise<string[]> {
  const prompt = buildTranslationPrompt(opts);

  // POST via backend Rust (aggira il CORS del webview per le API cloud).
  const res = await httpPostJson(
    providerUrl('groq', '/chat/completions'),
    { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    JSON.stringify({
      model: 'openai/gpt-oss-120b',
      messages: [{ role: 'user', content: prompt }],
      temperature: getUserTemperature(),
      max_tokens: 8192,
    }),
  );

  if (res.status === 429) {
    throw new Error(`RateLimit`);
  }
  if (res.status === 413) {
    throw new Error(`ContentTooLarge`);
  }
  if (!res.ok) throw new Error(`GroqGptOss ${res.status}`);

  const data = await res.json();
  const responseText = data?.choices?.[0]?.message?.content || '';

  try {
    const jsonMatch = responseText.match(/\[[\s\S]*\]/);
    if (jsonMatch) return JSON.parse(jsonMatch[0]);
  } catch {}

  return responseText
    .split('\n')
    .map((line: string) => line.replace(/^\d+\.\s*/, '').trim())
    .filter((line: string) => line.length > 0);
}

/** Traduzione con OpenAI API (fallback) */
async function translateWithOpenAI(
  apiKey: string,
  opts: TranslateOptions
): Promise<string[]> {
  const prompt = buildTranslationPrompt(opts);

  // POST diretta al provider via backend Rust (aggira il CORS del webview).
  // Sostituisce il vecchio /api/llm-proxy (ora stub 501 nel build statico).
  const res = await httpPostJson(
    providerUrl('openai', '/chat/completions'),
    { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    JSON.stringify({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: prompt }],
      temperature: getUserTemperature(),
      max_tokens: 8192,
    }),
  );

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    const status = res.status;
    if (status === 429) {
      blockProvider('openai', false);
      throw new Error('RateLimit');
    }
    blockProvider('openai');
    throw new Error(`OpenAI ${status}: ${errData?.error?.message || errData?.error || status}`);
  }

  const data = await res.json();
  const responseText = data?.choices?.[0]?.message?.content || '';

  try {
    const jsonMatch = responseText.match(/\[[\s\S]*\]/);
    if (jsonMatch) return JSON.parse(jsonMatch[0]);
  } catch {}

  return responseText
    .split('\n')
    .map((line: string) => line.replace(/^\d+\.\s*/, '').trim())
    .filter((line: string) => line.length > 0);
}

/** Traduzione con Anthropic Claude API - Claude Sonnet 4.6 (default) per creative/narrative.
 *  Modello parametrizzabile via NEXT_PUBLIC_ANTHROPIC_MODEL (es. `claude-opus-4-6`,
 *  `claude-sonnet-4-6`, `claude-haiku-4-5-20251001`). */
const ANTHROPIC_MODEL =
  (typeof process !== 'undefined' && process.env?.NEXT_PUBLIC_ANTHROPIC_MODEL) ||
  'claude-sonnet-4-6';

/** Variante "premium" — Claude Opus 5 (08/2026, stringa `claude-opus-5`) per asset
 *  complessi, Lore Assistant e OCR/Vision dove serve la massima qualità. Prezzo
 *  invariato rispetto a Opus 4.8 (5$/25$ per Mtok). Stesso pattern env di
 *  ANTHROPIC_MODEL: override via NEXT_PUBLIC_ANTHROPIC_MODEL_PREMIUM. */
const ANTHROPIC_MODEL_PREMIUM =
  (typeof process !== 'undefined' && process.env?.NEXT_PUBLIC_ANTHROPIC_MODEL_PREMIUM) ||
  'claude-opus-5';

const ANTHROPIC_TRANSLATION_SYSTEM =
  'You are a translation API. Output ONLY a JSON array of translated strings, in the same order as the input. No prose, no preamble, no markdown code fences, no surrounding tags.';

async function translateWithAnthropic(
  apiKey: string,
  opts: TranslateOptions,
  model: string = ANTHROPIC_MODEL
): Promise<string[]> {
  const prompt = buildTranslationPrompt(opts);

  const res = await httpPostJson(
    providerUrl('anthropic', '/messages'),
    {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    JSON.stringify({
      model,
      max_tokens: 8192,
      system: ANTHROPIC_TRANSLATION_SYSTEM,
      messages: [{ role: 'user', content: prompt }],
    }),
  );

  if (!res.ok) {
    blockProvider('anthropic');
    throw new Error(`Anthropic ${res.status}`);
  }

  const data = await res.json();
  const rawText = data?.content?.[0]?.text || '';
  // Strip eventuali markdown code fences (``` o ```json) prima del parse JSON.
  const responseText = rawText.replace(/```(?:json)?\s*|\s*```/g, '');

  try {
    const jsonMatch = responseText.match(/\[[\s\S]*\]/);
    if (jsonMatch) return JSON.parse(jsonMatch[0]);
  } catch {}

  return responseText
    .split('\n')
    .map((line: string) => line.replace(/^\d+\.\s*/, '').trim())
    .filter((line: string) => line.length > 0);
}

/** Variante premium di Anthropic: usa Claude Opus 4.8 (ANTHROPIC_MODEL_PREMIUM).
 *  Riusa interamente translateWithAnthropic, cambiando solo il modello. */
async function translateWithAnthropicPremium(
  apiKey: string,
  opts: TranslateOptions
): Promise<string[]> {
  return translateWithAnthropic(apiKey, opts, ANTHROPIC_MODEL_PREMIUM);
}

/** Funzione generica per API OpenAI-compatible */
async function translateWithOpenAICompatible(
  apiKey: string,
  opts: TranslateOptions,
  endpoint: string,
  model: string,
  providerName: string,
): Promise<string[]> {
  const prompt = buildTranslationPrompt(opts);

  const res = await httpPostJson(
    endpoint,
    {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      temperature: getUserTemperature(),
      max_tokens: 8192,
    }),
  );

  if (!res.ok) {
    blockProvider(providerName);
    throw new Error(`${providerName} ${res.status}`);
  }

  const data = await res.json();
  const responseText = data?.choices?.[0]?.message?.content || '';

  try {
    const jsonMatch = responseText.match(/\[[\s\S]*\]/);
    if (jsonMatch) return JSON.parse(jsonMatch[0]);
  } catch {}

  return responseText
    .split('\n')
    .map((line: string) => line.replace(/^\d+\.\s*/, '').trim())
    .filter((line: string) => line.length > 0);
}

/** Mistral AI — free tier disponibile, ottima qualità */
async function translateWithMistral(apiKey: string, opts: TranslateOptions): Promise<string[]> {
  return translateWithOpenAICompatible(apiKey, opts,
    providerUrl('mistral', '/chat/completions'),
    'mistral-small-latest',
    'Mistral',
  );
}

/** Cohere — Command R+, API v2 (OpenAI-compatible messages) */
async function translateWithCohere(apiKey: string, opts: TranslateOptions): Promise<string[]> {
  const prompt = buildTranslationPrompt(opts);

  const res = await httpPostJson(
    providerUrl('cohere', '/chat'),
    {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    JSON.stringify({
      model: 'command-r-plus-08-2024',
      messages: [{ role: 'user', content: prompt }],
      temperature: getUserTemperature(),
      max_tokens: 8192,
    }),
  );

  if (res.status === 429) {
    throw new Error(`RateLimit`);
  }
  if (!res.ok) {
    throw new Error(`Cohere ${res.status}`);
  }

  const data = await res.json();
  const responseText = data?.message?.content?.[0]?.text || '';

  try {
    const jsonMatch = responseText.match(/\[[\s\S]*\]/);
    if (jsonMatch) return JSON.parse(jsonMatch[0]);
  } catch {}

  return responseText
    .split('\n')
    .map((line: string) => line.replace(/^\d+\.\s*/, '').trim())
    .filter((line: string) => line.length > 0);
}

/** Together AI — OpenAI-compatible, Llama 3.3 70B, $25 free credit */
async function translateWithTogether(apiKey: string, opts: TranslateOptions): Promise<string[]> {
  return translateWithOpenAICompatible(apiKey, opts,
    providerUrl('together', '/chat/completions'),
    'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    'Together',
  );
}

/** Fireworks AI — OpenAI-compatible, velocissimo, free tier */
async function translateWithFireworks(apiKey: string, opts: TranslateOptions): Promise<string[]> {
  return translateWithOpenAICompatible(apiKey, opts,
    providerUrl('fireworks', '/chat/completions'),
    'accounts/fireworks/models/llama-v3p3-70b-instruct',
    'Fireworks',
  );
}

/** OpenRouter — aggregatore, OpenAI-compatible, modelli gratuiti disponibili */
async function translateWithOpenRouter(apiKey: string, opts: TranslateOptions): Promise<string[]> {
  const prompt = buildTranslationPrompt(opts);

  const res = await httpPostJson(
    providerUrl('openrouter', '/chat/completions'),
    {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      'HTTP-Referer': 'https://gamestringer.ai',
      'X-Title': 'GameStringer',
    },
    JSON.stringify({
      model: 'meta-llama/llama-3.3-70b-instruct:free',
      messages: [{ role: 'user', content: prompt }],
      temperature: getUserTemperature(),
      max_tokens: 8192,
    }),
  );

  if (!res.ok) {
    blockProvider('openrouter');
    throw new Error(`OpenRouter ${res.status}`);
  }

  const data = await res.json();
  const responseText = data?.choices?.[0]?.message?.content || '';

  try {
    const jsonMatch = responseText.match(/\[[\s\S]*\]/);
    if (jsonMatch) return JSON.parse(jsonMatch[0]);
  } catch {}

  return responseText
    .split('\n')
    .map((line: string) => line.replace(/^\d+\.\s*/, '').trim())
    .filter((line: string) => line.length > 0);
}

/** Cerebras — velocissimo (Llama 70B in <1s), free tier generoso */
async function translateWithCerebras(apiKey: string, opts: TranslateOptions): Promise<string[]> {
  return translateWithOpenAICompatible(apiKey, opts,
    providerUrl('cerebras', '/chat/completions'),
    'llama-3.3-70b',
    'Cerebras',
  );
}

/**
 * Qwen (Alibaba) — via DashScope, OpenAI-compatible, top multilingue.
 *
 * `qwen-plus` è un alias vivo e oggi equivale a `qwen-plus-2025-12-01`
 * (verificato 24/08/2026 sul listino Model Studio).
 *
 * ⚠️ L'endpoint qui sotto è quello CINA/PECHINO. Le chiavi DashScope sono
 * legate alla regione e NON sono portabili: una chiave creata sulla console
 * internazionale (Singapore) riceve 401 da questo URL, e viceversa. I due link
 * che diamo all'utente per prendere la chiave — lib/translation/language-mappings.ts:177
 * e app/settings/page.tsx:1533 — puntano entrambi alla console di Pechino,
 * quindi endpoint e console sono coerenti. Restano coerenti solo finché si
 * cambiano insieme: sono tre punti, non due.
 *
 * Non c'è "1M token gratis al mese", come diceva questa riga fino al
 * 24/08/2026: la quota gratuita è di 1M token una tantum, valida 90 giorni
 * dall'attivazione, ed esiste SOLO sulla regione Singapore. Su Pechino,
 * che è quella che questo codice chiama, non c'è nessuna quota gratuita.
 */
async function translateWithQwen(apiKey: string, opts: TranslateOptions): Promise<string[]> {
  return translateWithOpenAICompatible(apiKey, opts,
    'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
    'qwen-plus',
    'Qwen3',
  );
}

/** DeepL — qualità top per traduzioni, 500K chars/mese gratis, 106 lingue target */
async function translateWithDeepL(
  apiKey: string,
  opts: TranslateOptions
): Promise<string[]> {
  // DeepL usa codici lingua specifici — mappa estesa a 106 target (Gen 2026)
  const langMap: Record<string, string> = {
    // Lingue principali
    en: 'EN', it: 'IT', de: 'DE', fr: 'FR', es: 'ES', pt: 'PT-BR', 'pt-br': 'PT-BR', 'pt-pt': 'PT-PT',
    nl: 'NL', pl: 'PL', ru: 'RU', ja: 'JA', zh: 'ZH-HANS', 'zh-tw': 'ZH-HANT', ko: 'KO',
    // Lingue europee
    sv: 'SV', da: 'DA', fi: 'FI', el: 'EL', cs: 'CS', ro: 'RO',
    hu: 'HU', sk: 'SK', bg: 'BG', sl: 'SL', et: 'ET', lv: 'LV', lt: 'LT',
    nb: 'NB', uk: 'UK', tr: 'TR', id: 'ID', ar: 'AR',
    // Lingue aggiunte 2025-2026
    th: 'TH', vi: 'VI', he: 'HE', hi: 'HI', ms: 'MS', tl: 'TL',
    bn: 'BN', ta: 'TA', te: 'TE', mr: 'MR', ur: 'UR',
    sw: 'SW', am: 'AM', km: 'KM', lo: 'LO', my: 'MY',
    ka: 'KA', hy: 'HY', az: 'AZ', uz: 'UZ', kk: 'KK',
    mn: 'MN', ne: 'NE', si: 'SI', ps: 'PS', fa: 'FA',
    hr: 'HR', sr: 'SR', bs: 'BS', mk: 'MK', sq: 'SQ',
    mt: 'MT', is: 'IS', ga: 'GA', cy: 'CY', eu: 'EU',
    ca: 'CA', gl: 'GL', af: 'AF', zu: 'ZU',
  };
  const targetLang = langMap[opts.targetLanguage] || opts.targetLanguage.toUpperCase();

  // In Tauri il fetch diretto verso api(-free).deepl.com fallisce: DeepL non manda
  // header CORS per chiamate browser, quindi il webview blocca la risposta e il
  // provider veniva scartato in silenzio (issue #52). Instradiamo via comando Rust
  // `translate_deepl_batch` (reqwest, nessun CORS). NB: il percorso Rust non supporta
  // ancora custom_instructions/context.
  if (typeof window !== 'undefined' && ((window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ || (window as unknown as Record<string, unknown>).__TAURI_IPC__)) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const result = await invoke<{ translations: { translated: string }[]; failed: number; total: number }>(
        'translate_deepl_batch',
        {
          texts: opts.texts,
          targetLang,
          sourceLang: opts.sourceLanguage || null,
          apiKey,
        }
      );
      if (result.failed > 0 && result.translations.length === 0) {
        throw new Error(`DeepL: ${result.failed}/${result.total} traduzioni fallite`);
      }
      return result.translations.map((t) => t.translated);
    } catch (e: unknown) {
      blockProvider('deepl');
      throw e instanceof Error ? e : new Error(String(e));
    }
  }

  // Determina endpoint (free vs pro)
  const isFree = apiKey.endsWith(':fx');
  const baseUrl = isFree ? 'https://api-free.deepl.com' : 'https://api.deepl.com';

  // Costruisci body con Custom Instructions opzionali (DeepL Feb 2026)
  const body: Record<string, unknown> = {
    text: opts.texts,
    target_lang: targetLang,
  };
  // Custom Instructions — personalizza tono e stile della traduzione
  if (opts.styleInstruction) {
    body.custom_instructions = opts.styleInstruction;
  }
  // Context — aiuta DeepL a capire il contesto per traduzioni più accurate
  if (opts.context) {
    body.context = opts.context;
  }

  const res = await fetch(`${baseUrl}/v2/translate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `DeepL-Auth-Key ${apiKey}`,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    blockProvider('deepl');
    throw new Error(`DeepL ${res.status}`);
  }

  const data = await res.json();
  return (data?.translations || []).map((t: { text: string }) => t.text);
}

/**
 * DeepL Voice API — Real-time voice-to-voice translation (Apr 2026)
 * Traduzione vocale real-time con WebSocket streaming
 * 40+ lingue supportate, voice preservation in arrivo fine 2026
 */
async function translateWithDeepLVoice(
  apiKey: string,
  opts: TranslateOptions
): Promise<string[]> {
  // DeepL Voice API richiede sessione WebSocket - qui implementiamo il polling REST
  const langMap: Record<string, string> = {
    en: 'EN', it: 'IT', de: 'DE', fr: 'FR', es: 'ES', pt: 'PT', 
    ja: 'JA', zh: 'ZH', ko: 'KO', nl: 'NL', pl: 'PL', ru: 'RU',
    sv: 'SV', da: 'DA', fi: 'FI', el: 'EL', cs: 'CS', ro: 'RO',
    hu: 'HU', sk: 'SK', bg: 'BG', uk: 'UK', tr: 'TR', id: 'ID',
    ar: 'AR', th: 'TH', vi: 'VI', he: 'HE', hi: 'HI', ms: 'MS',
  };
  const targetLang = langMap[opts.targetLanguage] || opts.targetLanguage.toUpperCase();
  const isFree = apiKey.endsWith(':fx');
  const baseUrl = isFree ? 'https://api-free.deepl.com' : 'https://api.deepl.com';

  // Voice API endpoint v3 (Apr 2026)
  const results: string[] = [];
  
  for (const text of opts.texts) {
    // Step 1: Init voice session
    const initRes = await fetch(`${baseUrl}/v3/voice/realtime`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `DeepL-Auth-Key ${apiKey}`,
      },
      body: JSON.stringify({
        target_lang: targetLang,
        speaker_voice: opts.speakerVoice || 'auto',
        preserve_speaker_voice: opts.preserveVoice ?? false,
      }),
    });

    if (!initRes.ok) {
      // Fallback a DeepL text se voice non disponibile
      clientLogger.warn(`[DeepL Voice] Session init failed ${initRes.status}, falling back to text`);
      const textResult = await translateWithDeepL(apiKey, { ...opts, texts: [text] });
      results.push(textResult[0] || text);
      continue;
    }

    const sessionData = await initRes.json();
    const wsUrl = sessionData.streaming_url;

    if (!wsUrl) {
      // Fallback a text
      const textResult = await translateWithDeepL(apiKey, { ...opts, texts: [text] });
      results.push(textResult[0] || text);
      continue;
    }

    // Step 2: Usa WebSocket per traduzione vocale (simulato via HTTP per ora)
    // In produzione: aprire WebSocket, inviare audio, ricevere audio tradotto
    // Per ora: traduci testo e restituisci con metadata voice
    try {
      const textRes = await fetch(`${baseUrl}/v2/translate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `DeepL-Auth-Key ${apiKey}`,
        },
        body: JSON.stringify({
          text: [text],
          target_lang: targetLang,
          context: opts.context,
        }),
      });
      
      if (!textRes.ok) throw new Error(`DeepL Voice fallback failed ${textRes.status}`);
      
      const data = await textRes.json();
      const translated = data?.translations?.[0]?.text || text;
      
      // Aggiungi metadata voice per UI
      results.push(translated);
      
      clientLogger.debug(`[DeepL Voice] Session ${sessionData.session_id}, WebSocket: ${wsUrl}`);
    } catch {
      results.push(text);
    }
  }

  return results;
}

/**
 * GET verso MyMemory. Nell'app Tauri la `fetch` della webview verso un dominio
 * esterno fallisce («Failed to fetch», visto il 13/11/2026 su Scarlet Hollow):
 * la richiesta passa dal lato Rust, come fa già la traduzione della chat.
 */
async function myMemoryGet(url: string): Promise<{ status: number; data: { responseStatus?: number | string; responseData?: { translatedText?: string } } | null }> {
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core');
    try {
      return { status: 200, data: JSON.parse(await invoke<string>('fetch_url_content', { url })) };
    } catch (e) {
      // `fetch_url_content` risponde «HTTP <codice> per <url>» quando il server rifiuta.
      const http = /HTTP (\d{3})/.exec(String(e));
      if (http) return { status: Number(http[1]), data: null };
      throw e;
    }
  }
  const res = await fetch(url);
  return { status: res.status, data: res.ok ? await res.json() : null };
}

/** MyMemory — gratis, nessuna API key, 5000 chars/day */
export async function translateWithMyMemory(
  _apiKey: string,
  opts: TranslateOptions
): Promise<string[]> {
  const srcLang = opts.sourceLanguage || 'en';
  const tgtLang = opts.targetLanguage || 'it';
  const results: string[] = [];
  
  for (const text of opts.texts) {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${srcLang}|${tgtLang}`;
    const { status, data } = await myMemoryGet(url);
    if (!data) {
      blockProvider('mymemory', status === 429 ? false : true);
      throw new Error(status === 429 ? 'RateLimit' : `MyMemory ${status}`);
    }
    if (data?.responseStatus === 429) {
      blockProvider('mymemory', false); // cooldown, non blocco permanente
      throw new Error('RateLimit');
    }
    results.push(data?.responseData?.translatedText || text);
  }
  return results;
}

/** TranslateGemma — Google, via Ollama, specializzato traduzione, 55 lingue, gratuito locale */
async function translateWithTranslateGemma(
  _apiKey: string,
  opts: TranslateOptions
): Promise<string[]> {
  const srcLang = opts.sourceLanguage || 'en';

  // Verifica se il modello è installato e ne prende il nome esatto (con tag):
  // chiedere "translategemma" a chi ha solo "translategemma:12b" dà 404.
  let model: string | null = null;
  try {
    const tagsRes = await ollamaFetch('/api/tags', { method: 'GET', timeoutMs: 3000 });
    if (!tagsRes.ok) throw new Error('Ollama non raggiungibile');
    const tagsData = await tagsRes.json();
    const available = (tagsData.models || []).map((m: { name: string }) => m.name);
    model = pickInstalledModel(available, 'translategemma');
    if (!model) {
      blockProvider('translategemma'); // Modello mancante → blocco permanente
      throw new Error('TranslateGemma non installato. Esegui: ollama pull translategemma');
    }
  } catch (err: unknown) {
    blockProvider('translategemma', false, 'Ollama non raggiungibile'); // → cooldown, con la causa vera
    throw err;
  }

  // TranslateGemma usa prompt specifico per traduzione
  const results: string[] = [];
  const batchText = opts.texts.join('\n|||\n');
  const prompt = `Translate from ${srcLang} to ${opts.targetLanguage}. Return ONLY the translations, one per line, separated by |||. Do NOT add explanations.\n\n${batchText}`;

  try {
    const res = await ollamaFetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        stream: false,
        options: { ...buildOllamaOptions({ temperature: 0.2 }), num_predict: 4096 },
      }),
      timeoutMs: 120000,
    });

    if (!res.ok) {
      blockProvider('translategemma', false); // HTTP error → cooldown 30s
      throw new Error(`TranslateGemma ${res.status}`);
    }

    const data = await res.json();
    const responseText = data?.message?.content?.trim() || '';

    // Parse: se c'è ||| usa quello, altrimenti split per newline
    if (responseText.includes('|||')) {
      results.push(...responseText.split('|||').map((s: string) => s.trim()).filter((s: string) => s));
    } else {
      results.push(...responseText.split('\n').map((s: string) => s.trim()).filter((s: string) => s));
    }

    // Se le righe non corrispondono, prova uno-a-uno
    if (results.length !== opts.texts.length && opts.texts.length > 1) {
      results.length = 0;
      for (const text of opts.texts) {
        const singleRes = await ollamaFetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model,
            messages: [{ role: 'user', content: `Translate from ${srcLang} to ${opts.targetLanguage}: ${text}` }],
            stream: false,
            options: { ...buildOllamaOptions({ temperature: 0.2 }), num_predict: 500 },
          }),
          timeoutMs: 60000,
        });
        if (!singleRes.ok) throw new Error(`TranslateGemma ${singleRes.status}`);
        const singleData = await singleRes.json();
        results.push(singleData?.message?.content?.trim() || text);
      }
    }

    return results;
  } catch (err: unknown) {
    blockProvider('translategemma', false); // Errore runtime → cooldown 30s
    throw err;
  }
}


/** HY-MT1.5 (Tencent) — via Ollama, #1 WMT25, batte Google Translate in 30/31 lingue */
async function translateWithHYMT(
  _apiKey: string,
  opts: TranslateOptions
): Promise<string[]> {
  const srcCode = opts.sourceLanguage || 'en';
  const tgtCode = opts.targetLanguage || 'it';
  const srcLang = LANG_NAMES[srcCode] || srcCode;
  const tgtLang = LANG_NAMES[tgtCode] || tgtCode;

  // Auto-detect miglior modello HY-MT disponibile (7B > 1.8B)
  let modelName = '';
  try {
    const tagsRes = await ollamaFetch('/api/tags', { method: 'GET', timeoutMs: 3000 });
    if (!tagsRes.ok) throw new Error('Ollama non raggiungibile');
    const tagsData = await tagsRes.json();
    const available = (tagsData.models || []).map((m: { name: string }) => m.name);
    const prefer = [
      (n: string) => n.includes('hy-mt') && n.includes('abliterated') && n.includes('7b'),
      (n: string) => n.includes('hy-mt') && n.includes('7b'),
      (n: string) => n.includes('hy-mt') && n.includes('abliterated'),
      (n: string) => n.includes('hy-mt'),
      (n: string) => n.includes('hunyuan') && n.includes('mt'),
    ];
    for (const check of prefer) {
      const found = available.find(check);
      if (found) { modelName = found; break; }
    }
    if (!modelName) {
      blockProvider('hymt'); // Modello mancante → blocco permanente
      throw new Error('HY-MT1.5 non installato. Vai in Settings → Ollama e premi Pull su HY-MT');
    }
  } catch (err: unknown) {
    blockProvider('hymt', false, 'Ollama non raggiungibile'); // → cooldown, con la causa vera
    throw err;
  }

  clientLogger.debug(`[HY-MT] Usando modello: ${modelName} (${srcLang} → ${tgtLang})`);

  // Una richiesta per stringa, quattro alla volta: quanti sono gli slot con cui
  // avviamo Ollama (`OLLAMA_PARALLEL_SLOTS`). Con uno slot solo le richieste in
  // più aspettano in coda senza danno (misurato il 13/11/2026).
  const CONCURRENCY = 4;
  const results: string[] = new Array(opts.texts.length).fill('');

  // Prompt base per contesto videogioco
  const systemPrompt = `You are a professional video game translator. Translate the source text from ${srcLang} to ${tgtLang}.
Rules:
- This text is from a video game (menus, dialogues, items, UI).
- Output ONLY the translation, nothing else.
- Keep the same length, tone, and capitalization style.
- Do NOT add punctuation that was not in the original.
- Do NOT add explanations or notes.
- PRESERVE ALL HTML/XML tags exactly as they appear: <b>, </>, <i>, </i>, <br>, etc. Copy them character-by-character.
- PRESERVE placeholders like {0}, {name}, %s, %d, ID_INTERACT, ID_RUN, ID_CROUCH exactly as-is.
- For game UI terms: "Resume" = resume/continue play (not CV), "Hold" = hold button, "Run" = run/sprint, "Select" = select/choose.`;

  // Pre-processing: proteggi tag HTML/XML con placeholder prima di inviare al LLM
  const TAG_REGEX = /<\/?[a-zA-Z][^>]*\/?>/g;  // Standard HTML tags
  const UNREAL_CLOSE_REGEX = /<\/>/g;           // Unreal rich text close tag
  const protectTags = (text: string): { cleaned: string; tags: Map<string, string> } => {
    const tags = new Map<string, string>();
    let counter = 0;
    // Prima proteggi tag standard HTML/XML
    let cleaned = text.replace(TAG_REGEX, (match) => {
      const placeholder = `[[T${counter}]]`;
      tags.set(placeholder, match);
      counter++;
      return placeholder;
    });
    // Poi proteggi </> di Unreal (non catturato dal regex standard)
    cleaned = cleaned.replace(UNREAL_CLOSE_REGEX, () => {
      const placeholder = `[[T${counter}]]`;
      tags.set(placeholder, '</>');
      counter++;
      return placeholder;
    });
    return { cleaned, tags };
  };
  const restoreTags = (text: string, tags: Map<string, string>): string => {
    let result = text;
    for (const [placeholder, original] of tags) {
      result = result.replace(placeholder, original);
    }
    return result;
  };

  // Post-processing: correggi typos comuni del LLM
  const fixCommonTypos = (text: string): string => {
    return text
      .replace(/\bSOIO\b/g, 'SONO')
      .replace(/\bsoio\b/g, 'sono')
      .replace(/\bperchè\b/g, 'perché')
      .replace(/\bPERCHÈ\b/g, 'PERCHÉ')
      .replace(/\bpò\b/g, 'po\'')
      .replace(/\bquà\b/g, 'qua')
      .replace(/\bsù\b/g, 'su')
      .replace(/\bfà\b/g, 'fa');
  };

  const translateOne = async (text: string, index: number): Promise<void> => {
    try {
      // Proteggi tag HTML prima dell'invio
      TAG_REGEX.lastIndex = 0; // Reset regex state prima di test()
      const hasTags = TAG_REGEX.test(text) || text.includes('</>');
      TAG_REGEX.lastIndex = 0; // Reset dopo test() per protectTags
      const { cleaned: inputText, tags } = hasTags ? protectTags(text) : { cleaned: text, tags: new Map<string, string>() };

      // Scala num_predict in base alla lunghezza del testo
      const numPredict = Math.max(500, Math.min(2000, text.length * 3));

      const res = await ollamaFetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: modelName,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: inputText },
          ],
          stream: false,
          options: { ...buildOllamaOptions({ temperature: 0.1 }), num_predict: numPredict },
        }),
        timeoutMs: 90000,
      });
      if (!res.ok) throw new Error(`HY-MT ${res.status}`);
      const data = await res.json();
      let translated = data?.message?.content?.trim() || '';
      // Rimuovi eventuali prefissi come "Translation:" o virgolette
      translated = translated.replace(/^(Translation|Traduzione|Output)\s*:\s*/i, '');
      translated = translated.replace(/^["']|["']$/g, '');
      // Post-processing: rimuovi punti aggiunti dal modello su stringhe corte senza punto originale
      if (text.length < 30 && !text.endsWith('.') && translated.endsWith('.')) {
        translated = translated.slice(0, -1);
      }
      // Ripristina tag HTML protetti
      if (hasTags) {
        translated = restoreTags(translated, tags);
      }
      // Correggi typos comuni
      translated = fixCommonTypos(translated);
      results[index] = translated || text;
    } catch {
      results[index] = text; // Fallback: testo originale
    }
  };

  // Esegui in batch paralleli di CONCURRENCY
  for (let i = 0; i < opts.texts.length; i += CONCURRENCY) {
    const batch = opts.texts.slice(i, i + CONCURRENCY);
    await Promise.all(batch.map((text, j) => translateOne(text, i + j)));
  }

  clientLogger.debug(`[HY-MT] Completate ${results.length} traduzioni (es: "${opts.texts[0]}" → "${results[0]}")`);
  return results;
}

/** LM Studio — server locale OpenAI-compatible, qualsiasi modello GGUF (http://localhost:1234) */
async function translateWithLMStudio(
  _apiKey: string,
  opts: TranslateOptions
): Promise<string[]> {
  const lmStudioUrl = (() => {
    try {
      const settings = JSON.parse(localStorage.getItem('gameStringerSettings') || '{}');
      const raw = String(settings?.translation?.lmStudioUrl || '').trim();
      // Le impostazioni accettano anche solo la porta («11500»): senza schema
      // fetch la tratta come percorso relativo della pagina.
      if (/^\d+$/.test(raw)) return `http://localhost:${raw}`;
      if (raw && !/^https?:\/\//i.test(raw)) return `http://${raw}`;
      return raw || 'http://localhost:1234';
    } catch { return 'http://localhost:1234'; }
  })();
  const lmStudioModel = (() => {
    try {
      const settings = JSON.parse(localStorage.getItem('gameStringerSettings') || '{}');
      return settings?.translation?.lmStudioModel || '';
    } catch { return ''; }
  })();

  const srcLang = opts.sourceLanguage || 'en';
  const tgtLang = opts.targetLanguage || 'it';

  // Verifica che LM Studio sia raggiungibile
  let selectedModel = lmStudioModel;
  try {
    const modelsRes = await fetch(`${lmStudioUrl}/v1/models`, { signal: AbortSignal.timeout(3000) });
    if (!modelsRes.ok) throw new Error('LM Studio non raggiungibile');
    if (!selectedModel) {
      const modelsData = await modelsRes.json();
      const models = modelsData?.data || [];
      if (models.length > 0) {
        selectedModel = models[0].id;
      } else {
        throw new Error('Nessun modello caricato in LM Studio');
      }
    }
  } catch (err: unknown) {
    blockProvider('lmstudio', false);
    throw err;
  }

  clientLogger.debug(`[LM Studio] Usando modello: ${selectedModel} @ ${lmStudioUrl}`);

  const systemPrompt = `You are an expert video game localizer. Translate from ${srcLang} to ${tgtLang}.
Rules:
- Output ONLY the translation. No explanations, no notes.
- Maintain the original tone and context.
- Keep UI terms concise.
- PRESERVE ALL placeholders like {0}, %s, %d, [[T0]] EXACTLY.
- PRESERVE ALL HTML/XML tags exactly as they appear.
${opts.glossaryHint ? `\nGlossary:\n${opts.glossaryHint}` : ''}
${opts.context ? `\nContext: ${opts.context}` : ''}`;

  const results: string[] = [];
  const BATCH_SIZE = 3;

  for (let i = 0; i < opts.texts.length; i += BATCH_SIZE) {
    const batch = opts.texts.slice(i, i + BATCH_SIZE);

    const batchPromises = batch.map(async (text) => {
      try {
        const res = await fetch(`${lmStudioUrl}/v1/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: selectedModel,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: text },
            ],
            temperature: 0.1,
            max_tokens: Math.max(256, text.length * 3),
            stream: false,
          }),
          signal: AbortSignal.timeout(60000),
        });

        if (!res.ok) throw new Error(`LM Studio ${res.status}`);
        const data = await res.json();
        let translated = data?.choices?.[0]?.message?.content?.trim() || text;
        translated = translated.replace(/^(Translation|Traduzione|Output)\s*:\s*/i, '').replace(/^["']|["']$/g, '');
        return translated;
      } catch (err: unknown) {
        clientLogger.warn(`[LM Studio] Errore traduzione: ${String(err)}`, 'TRANSLATE');
        return text;
      }
    });

    const batchResults = await Promise.all(batchPromises);
    results.push(...batchResults);
  }

  return results;
}

/** Alocai ModelWiz — MT specializzato per videogiochi (on-premise o cloud) */
async function translateWithModelWiz(
  apiKey: string,
  opts: TranslateOptions
): Promise<string[]> {
  const settings = (() => {
    try { return JSON.parse(localStorage.getItem('gameStringerSettings') || '{}'); }
    catch { return {}; }
  })();
  const modelwizUrl = settings?.translation?.modelwizUrl || 'http://localhost:8080';
  const modelwizKey = apiKey || settings?.translation?.modelwizApiKey || '';
  const srcLang = opts.sourceLanguage || 'en';
  const tgtLang = opts.targetLanguage || 'it';

  // Verifica raggiungibilità
  try {
    const healthRes = await fetch(`${modelwizUrl}/api/health`, { signal: AbortSignal.timeout(3000) });
    if (!healthRes.ok) throw new Error(`ModelWiz non raggiungibile (${healthRes.status})`);
  } catch (err: unknown) {
    // Fallback: prova endpoint root
    try {
      const rootRes = await fetch(modelwizUrl, { signal: AbortSignal.timeout(3000) });
      if (!rootRes.ok) throw err;
    } catch {
      blockProvider('modelwiz', false);
      throw new Error(`ModelWiz non raggiungibile su ${modelwizUrl}`);
    }
  }

  clientLogger.debug(`[ModelWiz] Traduzione ${opts.texts.length} testi ${srcLang}→${tgtLang} via ${modelwizUrl}`);

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (modelwizKey) {
    headers['Authorization'] = `Bearer ${modelwizKey}`;
  }

  // ModelWiz supporta batch nativo — invio tutte le stringhe in una richiesta
  const BATCH_SIZE = 50;
  const allTranslations: string[] = [];

  for (let i = 0; i < opts.texts.length; i += BATCH_SIZE) {
    const batch = opts.texts.slice(i, i + BATCH_SIZE);

    // Prova formato ModelWiz nativo (array di testi)
    try {
      const res = await fetch(`${modelwizUrl}/api/translate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          texts: batch,
          source: srcLang,
          target: tgtLang,
          domain: 'gaming',
          ...(opts.glossaryHint ? { glossary: opts.glossaryHint } : {}),
        }),
        signal: AbortSignal.timeout(60000),
      });

      if (res.status === 429) {
        blockProvider('modelwiz', false);
        throw new Error('RateLimit');
      }
      if (!res.ok) throw new Error(`ModelWiz ${res.status}: ${await res.text().catch(() => '')}`);

      const data = await res.json();

      // Supporta formati di risposta comuni:
      // { translations: ["..."] } oppure { results: [{text:"..."}] } oppure ["..."]
      let translated: string[] = [];
      if (Array.isArray(data.translations)) {
        translated = data.translations;
      } else if (Array.isArray(data.results)) {
        translated = data.results.map((r: Record<string, unknown>) => typeof r === 'string' ? r : r.text || r.translation || '');
      } else if (Array.isArray(data)) {
        translated = data.map((r: Record<string, unknown>) => typeof r === 'string' ? r : String(r.text || r.translation || ''));
      } else if (data.translation) {
        translated = [data.translation];
      }

      // Assicura che ogni testo abbia una traduzione
      for (let j = 0; j < batch.length; j++) {
        allTranslations.push(translated[j] || batch[j]);
      }

    } catch (err: unknown) {
      // Fallback: prova formato LibreTranslate-compatibile (una stringa alla volta)
      if (err instanceof Error && err.message?.includes('RateLimit')) throw err;

      clientLogger.warn(`[ModelWiz] Batch fallito, provo singolarmente: ${err instanceof Error ? err.message : String(err)}`, 'TRANSLATE');
      for (const text of batch) {
        try {
          const res = await fetch(`${modelwizUrl}/api/translate`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ q: text, source: srcLang, target: tgtLang }),
            signal: AbortSignal.timeout(30000),
          });
          if (!res.ok) throw new Error(`ModelWiz ${res.status}`);
          const data = await res.json();
          allTranslations.push(data.translatedText || data.translation || data.text || text);
        } catch {
          allTranslations.push(text); // Fallback: testo originale
        }
      }
    }
  }

  return allTranslations;
}

/**
 * Il modello che il provider Ollama generico usa per tradurre: quello scelto
 * dall'utente, altrimenti uno adatto alla localizzazione, altrimenti il primo
 * che sa generare testo. Da quando «ollama» è primo nella catena gratuita, un
 * modello di visione (llava) o di embedding scelto a caso tradurrebbe tutto.
 */
export function pickOllamaModel(available: string[], preferred?: string): string {
  if (preferred) {
    const match = available.find(n => n.startsWith(preferred));
    if (match) return match;
  }
  const NOT_FOR_TEXT = /llava|bakllava|moondream|vision|embed|minilm|bge-|clip/i;
  const textModels = available.filter(n => !NOT_FOR_TEXT.test(n));
  const specialized = textModels.find(n => n.includes('tower') || n.includes('aya') || n.includes('qwen') || n.includes('llama3'));
  return specialized || textModels[0] || available[0];
}

/** Ollama Generico — qualsiasi modello installato in Ollama (llama3, mistral, towerinstruct, qwen, ecc.) */
async function translateWithOllamaGeneric(
  _apiKey: string,
  opts: TranslateOptions
): Promise<string[]> {
  const srcLang = opts.sourceLanguage || 'en';
  const tgtLang = opts.targetLanguage || 'it';
  const keys = getApiKeys();
  const preferredModel = keys.ollamaModel;

  // Trova modello disponibile
  let selectedModel = '';
  try {
    const tagsRes = await ollamaFetch('/api/tags', { method: 'GET', timeoutMs: 3000 });
    if (!tagsRes.ok) throw new Error('Ollama non raggiungibile');
    const tagsData = await tagsRes.json();
    const available = (tagsData.models || []).map((m: { name: string }) => m.name) as string[];
    if (available.length === 0) throw new Error('Nessun modello Ollama installato');

    selectedModel = pickOllamaModel(available, preferredModel);
  } catch (err: unknown) {
    blockProvider('ollama', false); // Cooldown
    throw err;
  }

  // Pre-processing: proteggi tag HTML/XML/RichText per non romperli durante la traduzione (critico per GameStringer)
  const TAG_REGEX = /<\/?[a-zA-Z][^>]*\/?>/g;
  const UNREAL_CLOSE_REGEX = /<\/>/g;
  const protectTags = (text: string): { cleaned: string; tags: Map<string, string> } => {
    const tags = new Map<string, string>();
    let counter = 0;
    let cleaned = text.replace(TAG_REGEX, (match) => {
      const placeholder = `[[T${counter}]]`;
      tags.set(placeholder, match);
      counter++;
      return placeholder;
    });
    cleaned = cleaned.replace(UNREAL_CLOSE_REGEX, () => {
      const placeholder = `[[T${counter}]]`;
      tags.set(placeholder, '</>');
      counter++;
      return placeholder;
    });
    return { cleaned, tags };
  };

  const restoreTags = (text: string, tags: Map<string, string>): string => {
    let result = text;
    for (const [placeholder, original] of tags) {
      result = result.replace(placeholder, original);
    }
    return result;
  };

  const systemPrompt = `You are an expert video game localizer. Translate from ${srcLang} to ${tgtLang}.
Rules:
- Output ONLY the translation. No explanations, no notes, no markdown blocks.
- Maintain the original tone and context.
- Keep UI terms concise (e.g., "Play" -> "Gioca", "Settings" -> "Impostazioni").
- PRESERVE ALL placeholders like [[T0]], {0}, %s, %d EXACTLY. Do not translate them.
${opts.glossaryHint ? `\nGlossary/Lore:\n${opts.glossaryHint}` : ''}
${opts.context ? `\nContext: ${opts.context}` : ''}`;

  const results: string[] = [];

  // Se l'utente ha richiesto la pipeline agentica (QA LLM) ed è disponibile Ollama
  if (opts.useAgenticPipeline) {
    clientLogger.debug(`[Ollama] Eseguo Pipeline Agentica (Traduttore + QA) su ${opts.texts.length} testi...`);
    const results: string[] = [];
    
    // La pipeline agentica va stringa per stringa per garantire il QA individuale
    for (const text of opts.texts) {
      if (!text.trim() || text.length <= 1) {
        results.push(text);
        continue;
      }
      
      const { translation } = await AgenticTranslator.translate({
        text,
        sourceLanguage: srcLang,
        targetLanguage: tgtLang,
        context: opts.context,
        maxAttempts: 3
      });
      
      results.push(translation);
    }
    
    return results;
  }

  // null = nessuna risposta (tempo scaduto o errore)
  const translateOne = async (text: string, timeoutMs: number): Promise<string | null> => {
    // 1. Proteggi i tag
    TAG_REGEX.lastIndex = 0;
    const hasTags = TAG_REGEX.test(text) || text.includes('</>');
    TAG_REGEX.lastIndex = 0;
    const { cleaned: inputText, tags } = hasTags ? protectTags(text) : { cleaned: text, tags: new Map<string, string>() };

    // Se il modello è TowerInstruct, usa il suo formato nativo per risultati migliori
    const isTower = selectedModel.includes('tower');
    const messages = isTower 
      ? [{ role: 'user', content: `Translate the following text from ${srcLang} into ${tgtLang}.\n${srcLang}: ${inputText}\n${tgtLang}:` }]
      : [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: inputText }
        ];

    try {
      const res = await ollamaFetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: selectedModel,
          messages,
          stream: false,
          // I modelli che ragionano (qwen3.5) spendono tutto num_predict nel
          // ragionamento e rispondono vuoto: la stringa torna invariata e la
          // catena scivola su HY-MT. I modelli che non ragionano lo ignorano.
          think: false,
          options: { ...buildOllamaOptions({ temperature: 0.1 }), num_predict: Math.max(256, inputText.length * 3) },
        }),
        timeoutMs,
      });

      if (!res.ok) throw new Error(`Ollama ${res.status}`);
      const data = await res.json();
      
      let translated = data?.message?.content?.trim() || text;
      // Pulisci output errati frequenti nei LLM minori
      translated = translated.replace(/^(Translation|Traduzione|Output)\s*:\s*/i, '').replace(/^["']|["']$/g, '');
      
      // 2. Ripristina i tag
      if (hasTags) {
        translated = restoreTags(translated, tags);
      }
      
      return translated;
    } catch (err: unknown) {
      clientLogger.warn(`[Ollama] Errore traduzione stringa: ${String(err)}`, 'TRANSLATE');
      return null;
    }
  };

  // Traduciamo le stringhe in parallelo controllato (batch di 3 per non sovraccaricare Ollama)
  const BATCH_SIZE = 3;
  const answers: (string | null)[] = [];
  for (let i = 0; i < opts.texts.length; i += BATCH_SIZE) {
    answers.push(...await Promise.all(opts.texts.slice(i, i + BATCH_SIZE).map(text => translateOne(text, 60000))));
  }

  // Un modello più grande della scheda video a volte supera i 60 secondi: le righe
  // rimaste indietro si ritentano da sole e con più tempo (DREAD FLATS, 23/12/2026,
  // 7 righe su 52 perse così). Due silenzi di fila: Ollama è fermo, si smette.
  let silent = 0;
  for (let i = 0; i < answers.length && silent < 2; i++) {
    if (answers[i] !== null) continue;
    answers[i] = await translateOne(opts.texts[i], 180000);
    silent = answers[i] === null ? silent + 1 : 0;
  }
  answers.forEach((a, i) => {
    if (a === null) opts.onUnanswered?.(i);
    results.push(a ?? opts.texts[i]);
  });

  return results;
}

/** Lingva Translate — gratis, nessuna API key, proxy Google Translate */
async function translateWithLingva(
  _apiKey: string,
  opts: TranslateOptions
): Promise<string[]> {
  const srcLang = opts.sourceLanguage || 'en';
  const tgtLang = opts.targetLanguage || 'it';
  const results: string[] = [];
  let failures = 0;
  
  // In Tauri la fetch del browser verso lingva.ml è bloccata da CORS (la pagina d'errore
  // non porta header CORS) → instradiamo la GET via comando Rust `fetch_url_content`
  // (reqwest lato backend, nessun vincolo CORS). Fuori da Tauri si usa la fetch del browser.
  const lingvaGet = async (url: string): Promise<{ ok: boolean; status: number; translation?: string }> => {
    if (isTauri()) {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const body = await invoke<string>('fetch_url_content', { url });
        const data = JSON.parse(body);
        return { ok: true, status: 200, translation: data?.translation };
      } catch (e) {
        // fetch_url_content ritorna Err "HTTP <code> per <url>" sui non-2xx (404/429)
        const m = String(e).match(/HTTP (\d+)/);
        return { ok: false, status: m ? parseInt(m[1], 10) : 0 };
      }
    }
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return { ok: false, status: res.status };
    const data = await res.json();
    return { ok: true, status: 200, translation: data?.translation };
  };

  const MAX_TEXT_LEN = 500;
  for (const text of opts.texts) {
    // Lingva usa GET con testo nel path — skip stringhe con char problematici
    if (/[{}|<>\/]/.test(text) || text.includes('://') || text.includes('%')) {
      results.push(text); // usa originale per stringhe problematiche
      continue;
    }
    const truncated = text.length > MAX_TEXT_LEN ? text.slice(0, MAX_TEXT_LEN) : text;
    const url = `https://lingva.ml/api/v1/${srcLang}/${tgtLang}/${encodeURIComponent(truncated)}`;
    try {
      const r = await lingvaGet(url);
      if (!r.ok) {
        if (r.status === 429) {
          blockProvider('lingva', false);
          throw new Error('RateLimit');
        }
        // 404 su singola stringa: usa originale, continua
        results.push(text);
        failures++;
        continue;
      }
      const translated = r.translation || truncated;
      results.push(text.length > MAX_TEXT_LEN ? translated + text.slice(MAX_TEXT_LEN) : translated);
    } catch (err: unknown) {
      const errObj = err instanceof Error ? err : null;
      if (errObj?.message === 'RateLimit') throw err;
      // CORS o network error (es. 429 senza CORS headers) → rate limit
      if (errObj?.message?.includes('CORS') || errObj?.message?.includes('Failed to fetch') || errObj?.name === 'TypeError') {
        blockProvider('lingva', false);
        throw new Error('RateLimit');
      }
      // Timeout o errore singolo: usa originale
      results.push(text);
      failures++;
    }
  }
  // Se TUTTE falliscono, blocca provider
  if (failures === opts.texts.length) {
    blockProvider('lingva', false);
    throw new Error('Lingva: tutte le stringhe fallite');
  }
  return results;
}

/** NLLB-200 (Meta) — 200 lingue via HuggingFace Inference API (gratuito) */
async function translateWithNLLB(
  _key: string,
  opts: TranslateOptions
): Promise<string[]> {
  const tgtLang = NLLB_LANG_MAP[opts.targetLanguage] || NLLB_LANG_MAP[opts.targetLanguage?.split('-')[0] || ''];
  const srcLang = NLLB_LANG_MAP[opts.sourceLanguage || 'en'] || 'eng_Latn';
  if (!tgtLang) throw new Error(`NLLB: lingua non supportata: ${opts.targetLanguage}`);

  const results: string[] = [];
  for (const text of opts.texts) {
    const res = await fetch(
      'https://api-inference.huggingface.co/models/facebook/nllb-200-distilled-600M',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inputs: text,
          parameters: { src_lang: srcLang, tgt_lang: tgtLang },
        }),
        signal: AbortSignal.timeout(15000),
      }
    );
    if (res.status === 429) throw new Error('RateLimit');
    if (!res.ok) throw new Error(`NLLB ${res.status}`);
    const data = await res.json();
    const translated = Array.isArray(data) ? data[0]?.translation_text : data?.translation_text;
    results.push(translated || text);
  }
  return results;
}

/** LibreTranslate / LTEngine — Self-hosted, privacy-focused, open source
 *  Supporta hosting locale per privacy totale
 *  API: POST /translate {q: "text", source: "en", target: "it"}
 */
async function translateWithLibreTranslate(
  apiKey: string, // Usato come URL base dell'istanza self-hosted
  opts: TranslateOptions
): Promise<string[]> {
  // Default: istanza pubblica libretranslate.de o self-hosted
  const baseUrl = apiKey?.startsWith('http') 
    ? apiKey.replace(/\/$/, '') 
    : 'https://libretranslate.de';
  
  const results: string[] = [];
  const sourceLang = opts.sourceLanguage || 'auto';
  
  for (const text of opts.texts) {
    try {
      const res = await fetch(`${baseUrl}/translate`, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        body: JSON.stringify({
          q: text,
          source: sourceLang,
          target: opts.targetLanguage,
          format: 'text',
          alternatives: 0,
        }),
        signal: AbortSignal.timeout(10000),
      });
      
      if (res.status === 429) {
        throw new Error('RateLimit');
      }
      if (!res.ok) {
        throw new Error(`LibreTranslate ${res.status}`);
      }
      
      const data = await res.json();
      const translated = data?.translatedText || data?.translated_text || text;
      results.push(translated);
    } catch (err) {
      clientLogger.warn(`[LibreTranslate] Failed for text: ${err}`);
      results.push(text);
    }
  }
  
  return results;
}

/** Azure Custom Translator — Domain-specific translation with custom models
 *  Supporta modelli personalizzati addestrati su domini specifici (gaming, medico, tecnico)
 *  Richiede: endpoint, subscription key, e opzionalmente category (modello custom)
 */
async function translateWithAzureCustom(
  apiKey: string,
  opts: TranslateOptions
): Promise<string[]> {
  // Parse apiKey as JSON: { endpoint: string, key: string, category?: string }
  let config: { endpoint: string; key: string; category?: string };
  try {
    config = JSON.parse(apiKey);
  } catch {
    // Fallback: treat as simple key with default endpoint
    config = {
      endpoint: 'https://api.cognitive.microsofttranslator.com',
      key: apiKey,
      category: undefined,
    };
  }

  const { endpoint, key, category } = config;
  const region = opts.sourceLanguage || 'global';
  
  const results: string[] = [];
  const targetLang = opts.targetLanguage.toLowerCase().split('-')[0];
  const sourceLang = (opts.sourceLanguage || 'en').toLowerCase().split('-')[0];

  for (const text of opts.texts) {
    try {
      const url = new URL('/translate', endpoint);
      url.searchParams.append('api-version', '3.0');
      url.searchParams.append('from', sourceLang);
      url.searchParams.append('to', targetLang);
      
      // Category indica il modello custom (es: "generalnn" per neural, o ID modello custom)
      if (category) {
        url.searchParams.append('category', category);
      }

      const res = await fetch(url.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Ocp-Apim-Subscription-Key': key,
          'Ocp-Apim-Subscription-Region': region,
        },
        body: JSON.stringify([{ text }]),
        signal: AbortSignal.timeout(15000),
      });

      if (res.status === 429) {
        throw new Error('RateLimit');
      }
      if (!res.ok) {
        throw new Error(`Azure ${res.status}`);
      }

      const data = await res.json();
      const translated = data?.[0]?.translations?.[0]?.text || text;
      results.push(translated);
    } catch (err) {
      clientLogger.warn(`[Azure Custom] Failed: ${err}`);
      results.push(text);
    }
  }

  return results;
}

/** Wrapper for getAutoProviderChain that passes PROVIDER_MAP and keys */
export function getAutoProviderChain(targetLanguage: string, gameGenre?: GameGenre): string[] {
  const keys = getApiKeys();
  return _getAutoProviderChain(targetLanguage, gameGenre, PROVIDER_MAP as unknown as Record<string, { getKey: (keys: Record<string, string>) => string; isBlocked: () => boolean; needsKey: boolean }>, keys as unknown as Record<string, string>);
}


/** Mappa nome provider → funzione + blocked flag */
const PROVIDER_MAP: Record<string, {
  getKey: (keys: ReturnType<typeof getApiKeys>) => string;
  fn: (key: string, opts: TranslateOptions) => Promise<string[]>;
  isBlocked: () => boolean;
  needsKey: boolean;
}> = {
  gemini: { getKey: (k) => k.gemini, fn: translateWithGemini, isBlocked: () => isProviderBlocked('gemini'), needsKey: true },
  'gemini-3.1': { getKey: (k) => k.gemini, fn: translateWithGemini31FlashLite, isBlocked: () => isProviderBlocked('gemini-3.1'), needsKey: true },
  groq: { getKey: (k) => k.groq, fn: translateWithGroq, isBlocked: () => isProviderBlocked('groq'), needsKey: true },
  'groq-gptoss': { getKey: (k) => k.groq, fn: translateWithGroqGptOss, isBlocked: () => isProviderBlocked('groq-gptoss'), needsKey: true },
  deepseek: { getKey: (k) => k.deepseek, fn: translateWithDeepSeek, isBlocked: () => isProviderBlocked('deepseek'), needsKey: true },
  openai: { getKey: (k) => k.openai, fn: translateWithOpenAI, isBlocked: () => isProviderBlocked('openai'), needsKey: true },
  anthropic: { getKey: (k) => k.anthropic, fn: translateWithAnthropic, isBlocked: () => isProviderBlocked('anthropic'), needsKey: true },
  'anthropic-claude4': { getKey: (k) => k.anthropic, fn: translateWithAnthropic, isBlocked: () => isProviderBlocked('anthropic'), needsKey: true },
  'anthropic-premium': { getKey: (k) => k.anthropic, fn: translateWithAnthropicPremium, isBlocked: () => isProviderBlocked('anthropic'), needsKey: true },
  mistral: { getKey: (k) => k.mistral, fn: translateWithMistral, isBlocked: () => isProviderBlocked('mistral'), needsKey: true },
  cohere: { getKey: (k) => k.cohere, fn: translateWithCohere, isBlocked: () => isProviderBlocked('cohere'), needsKey: true },
  together: { getKey: (k) => k.together, fn: translateWithTogether, isBlocked: () => isProviderBlocked('together'), needsKey: true },
  fireworks: { getKey: (k) => k.fireworks, fn: translateWithFireworks, isBlocked: () => isProviderBlocked('fireworks'), needsKey: true },
  openrouter: { getKey: (k) => k.openrouter, fn: translateWithOpenRouter, isBlocked: () => isProviderBlocked('openrouter'), needsKey: true },
  cerebras: { getKey: (k) => k.cerebras, fn: translateWithCerebras, isBlocked: () => isProviderBlocked('cerebras'), needsKey: true },
  deepl: { getKey: (k) => k.deepl, fn: translateWithDeepL, isBlocked: () => isProviderBlocked('deepl'), needsKey: true },
  'deepl-voice': { getKey: (k) => k.deepl, fn: translateWithDeepLVoice, isBlocked: () => isProviderBlocked('deepl-voice'), needsKey: true },
  qwen: { getKey: (k) => k.qwen, fn: translateWithQwen, isBlocked: () => isProviderBlocked('qwen'), needsKey: true },
  mymemory: { getKey: () => 'free', fn: translateWithMyMemory, isBlocked: () => isProviderBlocked('mymemory'), needsKey: false },
  lingva: { getKey: () => 'free', fn: translateWithLingva, isBlocked: () => isProviderBlocked('lingva'), needsKey: false },
  translategemma: { getKey: () => 'free', fn: translateWithTranslateGemma, isBlocked: () => isProviderBlocked('translategemma'), needsKey: false },
  hymt: { getKey: () => 'free', fn: translateWithHYMT, isBlocked: () => isProviderBlocked('hymt'), needsKey: false },
  ollama: { getKey: () => 'free', fn: translateWithOllamaGeneric, isBlocked: () => isProviderBlocked('ollama'), needsKey: false },
  lmstudio: { getKey: () => 'free', fn: translateWithLMStudio, isBlocked: () => isProviderBlocked('lmstudio'), needsKey: false },
  modelwiz: { getKey: (k) => k.modelwiz || 'free', fn: translateWithModelWiz, isBlocked: () => isProviderBlocked('modelwiz'), needsKey: false },
  nllb: { getKey: () => 'free', fn: translateWithNLLB, isBlocked: () => isProviderBlocked('nllb'), needsKey: false },
  libretranslate: { getKey: (k) => k.libretranslate || 'https://libretranslate.de', fn: translateWithLibreTranslate, isBlocked: () => isProviderBlocked('libretranslate'), needsKey: false },
  azure: { getKey: (k) => k.azure, fn: translateWithAzureCustom, isBlocked: () => isProviderBlocked('azure'), needsKey: true },
};

/** Info requisito mancante per un provider */
export interface ProviderRequirement {
  provider: string;
  label: string;
  issue: 'ollama_offline' | 'ollama_no_model' | 'no_api_key';
  severity: 'critical' | 'warning'; // critical = primo nella chain, warning = fallback
  message: string;
  fixSteps: string[];
  links: { label: string; url: string }[];
}


/** Controlla requisiti mancanti per un preset chain */
export async function checkChainRequirements(presetId: ChainPreset): Promise<ProviderRequirement[]> {
  const preset = CHAIN_PRESETS.find(p => p.id === presetId);
  if (!preset) return [];

  const keys = getApiKeys();
  const warnings: ProviderRequirement[] = [];

  // Check Ollama per provider locali
  const ollamaProviders = preset.providers.filter(p => OLLAMA_PROVIDERS.includes(p));
  let ollamaOnline = false;

  if (ollamaProviders.length > 0) {
    try {
      const res = await ollamaFetch('/api/tags', { timeoutMs: 2000 });
      if (res.ok) {
        ollamaOnline = true;
        const data = await res.json();
        const installedModels = (data.models || []).map((m: { name: string }) => m.name?.toLowerCase() || '');

        // Check modelli installati
        for (const prov of ollamaProviders) {
          const idx = preset.providers.indexOf(prov);
          const hasModel = prov === 'translategemma'
            ? installedModels.some((m: string) => m.includes('translategemma'))
            : installedModels.some((m: string) => m.includes('hy-mt') || m.includes('hunyuan'));
          if (!hasModel) {
            warnings.push({
              provider: prov,
              label: PROVIDER_LABELS[prov] || prov,
              issue: 'ollama_no_model',
              severity: idx === 0 ? 'critical' : 'warning',
              message: `Modello ${prov === 'translategemma' ? 'translategemma' : 'HY-MT1.5'} non installato in Ollama`,
              fixSteps: [
                'Vai in Settings → Ollama Manager',
                `Premi "Pull" su ${prov === 'translategemma' ? 'translategemma' : 'HY-MT 1.5 7B (consigliato) o 1.8B'}`,
                'Attendi il download (~2-4 GB)',
              ],
              links: [
                { label: 'Ollama Models', url: 'https://ollama.com/library' },
              ],
            });
          }
        }
      }
    } catch {
      // Ollama offline
    }

    if (!ollamaOnline) {
      for (const prov of ollamaProviders) {
        const idx = preset.providers.indexOf(prov);
        warnings.push({
          provider: prov,
          label: PROVIDER_LABELS[prov] || prov,
          issue: 'ollama_offline',
          severity: idx === 0 ? 'critical' : 'warning',
          message: 'Ollama non è in esecuzione — i modelli locali non funzioneranno',
          fixSteps: [
            '1. Installa Ollama da ollama.com',
            '2. Avvia Ollama (icona nel system tray)',
            `3. Scarica il modello: ollama pull ${prov === 'translategemma' ? 'translategemma' : 'ali6parmak/hy-mt1.5:1.8b'}`,
          ],
          links: [
            { label: 'Scarica Ollama', url: 'https://ollama.com/download' },
            { label: 'Guida installazione', url: 'https://ollama.com' },
          ],
        });
      }
    }
  }

  // Check API keys per provider a pagamento
  for (const provName of preset.providers) {
    const info = PROVIDER_MAP[provName];
    if (!info || !info.needsKey) continue;

    const key = info.getKey(keys);
    if (!key) {
      const idx = preset.providers.indexOf(provName);
      const keyUrl = API_KEY_URLS[provName];
      warnings.push({
        provider: provName,
        label: PROVIDER_LABELS[provName] || provName,
        issue: 'no_api_key',
        severity: idx <= 2 ? 'critical' : 'warning',
        message: `API key mancante per ${PROVIDER_LABELS[provName] || provName}`,
        fixSteps: [
          `1. Vai su ${keyUrl || 'il sito del provider'}`,
          '2. Crea un account / accedi',
          '3. Genera una API key',
          '4. Incollala in Impostazioni → Traduzione',
        ],
        links: [
          ...(keyUrl ? [{ label: 'Ottieni API Key', url: keyUrl }] : []),
          { label: 'Impostazioni', url: '/settings' },
        ],
      });
    }
  }

  return warnings;
}

/** Controlla se almeno un provider della catena attiva è disponibile */
export function hasAvailableProviders(targetLang?: string): { available: boolean; providers: string[] } {
  if (getActiveChainPreset() === 'auto' && targetLang) {
    const chain = getAutoProviderChain(targetLang);
    return { available: chain.length > 0, providers: chain };
  }
  const keys = getApiKeys();
  const preset = CHAIN_PRESETS.find(p => p.id === getActiveChainPreset()) || CHAIN_PRESETS[2];
  const available: string[] = [];
  for (const name of preset.providers) {
    const info = PROVIDER_MAP[name];
    if (!info) continue;
    if (info.isBlocked()) continue;
    const key = info.getKey(keys);
    if (info.needsKey && !key) continue;
    available.push(name);
  }
  return { available: available.length > 0, providers: available };
}

/**
 * Traduzione con fallback automatico basato sul chain preset attivo.
 * Default: balanced (Gemini → DeepSeek → Groq → OpenAI → MyMemory → Lingva)
 */
export async function translateWithFallback(
  opts: TranslateOptions,
  preferWebApis: boolean = false
): Promise<TranslateResult> {
  // Voci di menu note: la traduzione è già decisa, al modello vanno solo le altre.
  const menuTerms = menuTermTranslations(opts.texts, opts.sourceLanguage, opts.targetLanguage, opts.glossaryHint);
  if (menuTerms.size > 0) {
    const rest = opts.texts.map((_, i) => i).filter(i => !menuTerms.has(i));
    const translations = opts.texts.map((t, i) => menuTerms.get(i) ?? t);
    if (rest.length === 0) return { translations, provider: 'menu-terms', success: true };
    const res = await translateRemaining({ ...opts, texts: rest.map(i => opts.texts[i]) }, preferWebApis);
    rest.forEach((at, i) => { translations[at] = res.translations[i] ?? opts.texts[at]; });
    return {
      ...res,
      translations,
      ...(res.rejectedIndexes ? { rejectedIndexes: res.rejectedIndexes.map(i => rest[i]) } : {}),
      ...(res.unansweredIndexes ? { unansweredIndexes: res.unansweredIndexes.map(i => rest[i]) } : {}),
    };
  }
  return translateRemaining(opts, preferWebApis);
}

async function translateRemaining(
  opts: TranslateOptions,
  preferWebApis: boolean
): Promise<TranslateResult> {
  opts = withStoredCustomPrompt(opts);

  // Auto-inject TM RAG context se non già presente (lazy import per evitare circular dep)
  if (!opts.tmContext && opts.texts.length > 0 && opts.texts.length <= 50) {
    try {
      const { translationMemory } = await import('@/lib/translation-memory');
      await translationMemory.initialize(opts.sourceLanguage || 'en', opts.targetLanguage);
      const tmCtx = translationMemory.getRelevantTMContext(opts.texts, {
        maxPerText: 2,
        maxTotal: Math.min(10, opts.texts.length * 2),
        gameIdFilter: opts.gameId
      });
      if (tmCtx) {
        opts = { ...opts, tmContext: tmCtx };
        clientLogger.debug(`[TM-RAG] Auto-iniettate traduzioni simili nel prompt (${opts.texts.length} testi)`);
      }
    } catch {
      // TM non disponibile — procedi senza
    }
  }

  // Semantic RAG: retrieval semantico su TM + glossario via embeddings Ollama locali.
  // Additivo al blocco keyword sopra: cattura parafrasi/tono/concetti che il
  // matching esatto non vede. Fail-open: senza Ollama o modello embedding → no-op.
  if (opts.semanticRag !== 'off' && opts.texts.length > 0 && opts.texts.length <= 50) {
    try {
      const { getSemanticContext } = await import('./semantic-retriever');
      const semCtx = await getSemanticContext({
        texts: opts.texts,
        sourceLang: opts.sourceLanguage || 'en',
        targetLang: opts.targetLanguage,
        gameId: opts.gameId,
        existingContext: opts.tmContext,
      });
      if (semCtx) {
        opts = { ...opts, tmContext: `${opts.tmContext || ''}${semCtx}` };
        clientLogger.debug('[Semantic-RAG] Contesto semantico iniettato nel prompt');
      }
    } catch {
      // Retrieval semantico non disponibile — procedi senza
    }
  }

  // Auto-lookup shared TM Network for pre-translated strings
  if (opts.texts.length > 0 && opts.texts.length <= 100) {
    try {
      const { lookupSharedTM, getTMNetworkConfig } = await import('@/lib/tm-network');
      const tmConfig = getTMNetworkConfig();
      if (tmConfig.enabled && tmConfig.pullOnTranslate) {
        const shared = await lookupSharedTM(
          opts.texts,
          opts.sourceLanguage || 'en',
          opts.targetLanguage,
          undefined // gameAppId — could be passed via opts in future
        );
        if (shared.size > 0) {
          // Pre-fill translations from network — remaining texts go to AI
          const prefilled = new Map(shared);
          const remainingTexts = opts.texts.filter(t => !prefilled.has(t));
          if (remainingTexts.length === 0) {
            // All texts found in shared TM — return directly
            return {
              translations: opts.texts.map(t => prefilled.get(t)?.targetText || t),
              provider: 'tm-network',
              success: true,
            };
          }
          // Inject shared TM context for remaining texts
          const sharedContext = Array.from(shared.values())
            .slice(0, 10)
            .map(e => `"${e.sourceText}" → "${e.targetText}"`)
            .join('\n');
          if (sharedContext && !opts.tmContext) {
            opts = { ...opts, tmContext: `[Community TM]\n${sharedContext}` };
          }
          clientLogger.debug(`[TM-Network] ${shared.size}/${opts.texts.length} testi trovati nel network condiviso`);
        }
      }
    } catch {
      // TM Network non disponibile — procedi normalmente
    }
  }

  const keys = getApiKeys();
  const preset = CHAIN_PRESETS.find(p => p.id === getActiveChainPreset()) || CHAIN_PRESETS[2]; // balanced default

  const providers: Array<{ name: string; key: string; fn: (key: string, opts: TranslateOptions) => Promise<string[]> }> = [];
  const skipped: string[] = [];
  // Perché ogni provider non ha tradotto: serve solo se falliscono tutti.
  const failures: string[] = [];

  // Auto-select: costruisci chain dinamica per lingua/genere.
  // Prima lo storico di sessione (success/unchanged), poi il benchmark qualità
  // data-driven (QA score aggregati per coppia lingua+genere), che ha l'ultima
  // parola quando ci sono abbastanza campioni.
  const providerList = getActiveChainPreset() === 'auto'
    ? applyBenchmarkOrder(
        applyQualityHistory(getAutoProviderChain(opts.targetLanguage, opts.gameGenre), opts.targetLanguage),
        opts.sourceLanguage || 'auto',
        opts.targetLanguage,
        opts.gameGenre
      )
    : preset.providers;

  for (const providerName of providerList) {
    const info = PROVIDER_MAP[providerName];
    if (!info) { skipped.push(providerName); continue; }
    if (info.isBlocked()) { skipped.push(providerName); failures.push(`${providerName}: in pausa dopo un errore`); continue; }
    const key = info.getKey(keys);
    if (info.needsKey && !key) { skipped.push(providerName); failures.push(`${providerName}: senza chiave`); continue; }
    providers.push({ name: providerName, key, fn: info.fn });
  }

  // Riordina: API web veloci prima dei modelli locali lenti
  if (preferWebApis) {
    const WEB_APIS = new Set(['mymemory', 'lingva']);
    const LOCAL_SLOW = new Set(['hymt', 'translategemma', 'ollama']);
    providers.sort((a, b) => {
      const aWeb = WEB_APIS.has(a.name) ? 0 : LOCAL_SLOW.has(a.name) ? 2 : 1;
      const bWeb = WEB_APIS.has(b.name) ? 0 : LOCAL_SLOW.has(b.name) ? 2 : 1;
      return aWeb - bWeb;
    });
  }

  // Rileva lingua effettiva del batch per saltare provider web con lingua sbagliata
  const declaredLang = opts.sourceLanguage || 'en';
  const detectedLang = detectBatchLanguage(opts.texts);
  const langMismatch = detectedLang && detectedLang !== declaredLang;
  if (langMismatch) {
    // Rimuovi provider lang-sensitive (traduttori web che non auto-detectano)
    const removed: string[] = [];
    const filtered = providers.filter(p => {
      if (LANG_SENSITIVE_PROVIDERS.has(p.name)) { removed.push(p.name); return false; }
      return true;
    });
    if (removed.length > 0 && filtered.length > 0) {
      clientLogger.debug(`[translateWithFallback] Lingua rilevata: ${detectedLang} (dichiarata: ${declaredLang}) → skip ${removed.join(', ')}`);
      providers.length = 0;
      providers.push(...filtered);
    }
  }

  // Pre-flight: skip Lingva se il batch ha troppe stringhe con char problematici ({}, %, etc.)
  // Lingva le skippa individualmente ma il batch risulta >70% invariate → spreco tempo
  const LINGVA_PROBLEMATIC = /[{}|<>\/]|:\/\/|%/;
  const problematicCount = opts.texts.filter(t => LINGVA_PROBLEMATIC.test(t)).length;
  const problematicRatio = problematicCount / opts.texts.length;
  if (problematicRatio > 0.5) {
    const beforeLen = providers.length;
    const filteredNoLingva = providers.filter(p => p.name !== 'lingva');
    if (filteredNoLingva.length > 0 && filteredNoLingva.length < beforeLen) {
      clientLogger.debug(`[translateWithFallback] ${problematicCount}/${opts.texts.length} stringhe con placeholder → skip lingva`);
      providers.length = 0;
      providers.push(...filteredNoLingva);
    }
  }

  clientLogger.debug(`[translateWithFallback] ${getActiveChainPreset()}: [${providers.map(p => p.name).join(', ')}] (${providers.length}/${providerList.length})${skipped.length ? ` | skipped: ${skipped.length}` : ''}`);

  for (const provider of providers) {
    const MAX_RETRIES = 3;
    let retries = 0;
    let lastErr: unknown = null;
    
    while (retries <= MAX_RETRIES) {
      try {
        const unanswered: number[] = [];
        let translations = await provider.fn(provider.key, { ...opts, onUnanswered: i => unanswered.push(i) });
        if (translations.length > 0) {
          // Validazione: se il provider ha restituito meno traduzioni degli input,
          // completa con i testi originali per evitare stringhe mancanti
          if (translations.length < opts.texts.length) {
            clientLogger.warn(`[translateWithFallback] ${provider.name}: ricevute ${translations.length}/${opts.texts.length} traduzioni, padding con originali`);
            translations = [
              ...translations,
              ...opts.texts.slice(translations.length),
            ];
          }
          // Check: se la maggior parte delle traduzioni è identica all'input → provider non ha tradotto
          const unchanged = translations.filter((t, i) => t.trim() === opts.texts[i]?.trim()).length;
          const unchangedRatio = unchanged / translations.length;
          if (unchangedRatio > 0.7 && providers.length > 1) {
            clientLogger.warn(`[translateWithFallback] ⚠️ ${provider.name}: ${unchanged}/${translations.length} invariate (${Math.round(unchangedRatio * 100)}%) — provo prossimo provider`);
            recordProviderQuality(provider.name, opts.targetLanguage, unchangedRatio, false);
            failures.push(`${provider.name}: testo restituito invariato`);
            break; // esce dal retry loop, passa al prossimo provider
          }
          recordProviderQuality(provider.name, opts.targetLanguage, unchangedRatio, true);
          clearProviderFailures(provider.name);
          clientLogger.debug(`[translateWithFallback] ✅ ${provider.name}: ${translations.length} traduzioni, ${translations.length - unchanged} modificate (es: "${opts.texts[0]?.substring(0, 40)}" → "${translations[0]?.substring(0, 40)}")`);

          // Pipeline auto-correttiva (write → reflect → refine): un secondo passaggio
          // dello STESSO provider critica le stringhe a rischio (glossario, contesto,
          // placeholder, tono) e le riscrive. Selettiva di default, fail-open.
          // Chiamata SEMPRE: con reflection 'off' maybeReflect salta il critico LLM
          // ma esegue comunque l'auto-fix deterministico dei placeholder (gratuito),
          // così la protezione tag/variabili è garantita su ogni percorso.
          let reflectionStats: { candidates: number; refined: number; repaired?: number } | undefined;
          {
            try {
              const outcome = await maybeReflect(
                {
                  texts: opts.texts,
                  translations,
                  sourceLanguage: opts.sourceLanguage,
                  targetLanguage: opts.targetLanguage,
                  context: opts.context,
                  glossaryHint: opts.glossaryHint,
                  gameId: opts.gameId,
                  mode: opts.reflection,
                },
                provider.name,
                provider.key
              );
              // Applica se la riflessione ha prodotto candidati OPPURE se l'auto-fix
              // dei placeholder ha riparato almeno una stringa (protezione garantita).
              if (outcome.candidates > 0 || outcome.repaired > 0) {
                translations = outcome.translations;
                reflectionStats = {
                  candidates: outcome.candidates,
                  refined: outcome.refined,
                  repaired: outcome.repaired,
                };
              }
            } catch (e: unknown) {
              clientLogger.warn(`[Reflection] Passaggio saltato per errore: ${String(e)}`);
            }
          }

          // Ultimo controllo prima del gioco: eco del prompt e segnaposto
          // inventati tornano all'originale (DREAD FLATS, 10/12/2026).
          const sane = rejectBrokenTranslations(opts.texts, translations);
          if (sane.rejected > 0) {
            clientLogger.warn(`[translateWithFallback] ${provider.name}: ${sane.rejected}/${translations.length} traduzioni rotte (prompt o segnaposto) → originale`);
            translations = sane.translations;
          }

          // Il critico può averne tradotta qualcuna: quella non manca più.
          const silent = unanswered.filter(i => translations[i] === opts.texts[i]);
          return { translations, provider: provider.name, success: true, reflection: reflectionStats, ...(sane.rejected > 0 ? { rejectedIndexes: sane.rejectedIndexes } : {}), ...(silent.length > 0 ? { unansweredIndexes: silent } : {}) };
        }
        break;
      } catch (err: unknown) {
        lastErr = err;
        const errMsg = err instanceof Error ? err.message : String(err);
        
        if (errMsg === 'RateLimit' && retries < MAX_RETRIES) {
          const isFree = FREE_PROVIDERS.has(provider.name);
          if (isFree) {
            // Provider gratuiti: quota giornaliera, retry inutile → skip subito
            clientLogger.warn(`[translateWithFallback] ${provider.name} rate-limited (free) → skip`);
            failures.push(`${provider.name}: limite di richieste`);
            blockProvider(provider.name, false);
            break;
          }
          const delay = Math.pow(2, retries) * 2000; // 2s, 4s, 8s
          clientLogger.warn(`[translateWithFallback] ${provider.name} rate-limited, retry ${retries + 1}/${MAX_RETRIES} in ${delay}ms`);
          await sleep(delay);
          retries++;
          continue;
        }
        
        clientLogger.warn(`[translateWithFallback] ${provider.name} failed: ${String(err)}`, 'TRANSLATE');
        failures.push(`${provider.name}: ${errMsg === 'RateLimit' ? 'limite di richieste' : errMsg.slice(0, 160)}`);
        const isFreeProvider = FREE_PROVIDERS.has(provider.name);
        // ⚠️ Un guasto di RETE non è una colpa del provider (14/08/2026: DNS di
        // casa giù → Gemini «bloccato permanentemente per errore fatale», e a
        // rete tornata la sessione non lo riprovava più). Rete → cooldown breve.
        const isNetworkError = /dns error|Host sconosciuto|tcp connect|error trying to connect|Impossibile stabilire la connessione|ETIMEDOUT|ECONNREFUSED|ENOTFOUND|Ollama non raggiungibile|timed? ?out/i.test(errMsg);
        if (isNetworkError) {
          blockProvider(provider.name, false, 'rete non raggiungibile');
        } else if (errMsg === 'RateLimit' || errMsg === 'ContentTooLarge' || isFreeProvider) {
          // Rate-limit/payload o provider gratuito: cooldown temporaneo (mai blocco permanente)
          blockProvider(provider.name, false);
        } else {
          // Errore fatale (402, 404, auth) su provider a pagamento: blocco permanente
          blockProvider(provider.name, true);
        }
        break;
      }
    }
    
    // Se dopo tutti i retry è ancora RateLimit, cooldown lungo (5 min) — quota chiaramente esaurita
    if (lastErr instanceof Error && lastErr.message === 'RateLimit' && retries >= MAX_RETRIES) {
      clientLogger.warn(`[translateWithFallback] ${provider.name} in cooldown lungo dopo ${MAX_RETRIES} retry`);
      // Forza cooldown 5 min indipendentemente dal tipo di provider
      const unblockAt = Date.now() + 300000;
      setCooldown(provider.name, unblockAt);
      clientLogger.warn(`[Session] ${provider.name} in cooldown 300s (retry esauriti)`);
    }
  }

  // Nessun provider disponibile, ritorna originali. È un esito GESTITO (success:false +
  // testi originali): il chiamante decide come mostrarlo (la live OCR mostra l'originale,
  // il batch conteggia gli errori). Quindi warn, non error → niente rosso in console su
  // fallimenti transitori dei provider gratuiti, frequenti nella traduzione live.
  const reason = recordChainFailure(failures);
  clientLogger.warn(`[translateWithFallback] ⚠️ Nessun provider riuscito: ${opts.texts.length} stringhe NON tradotte (restituite come originali). ${reason}`);
  return { translations: opts.texts, provider: 'none', success: false, error: reason };
}

/**
 * Traduzione singola con fallback
 */
export async function translateSingleWithFallback(
  text: string,
  targetLanguage: string,
  sourceLanguage?: string,
  context?: string,
  tmContext?: string
): Promise<{ translated: string; provider: string }> {
  const result = await translateWithFallback({
    texts: [text],
    targetLanguage,
    sourceLanguage,
    context,
    tmContext,
  });
  return {
    translated: result.translations[0] || text,
    provider: result.provider,
  };
}

/**
 * Traduzione leggera per messaggi di chat — usa API gratuite (no API key) con fallback multipli.
 * Ordine: MyMemory → Lingva (mirror multipli) → provider configurati dall'utente.
 */
export async function translateChatMessage(
  text: string,
  targetLanguage: string,
  sourceLanguage?: string,
): Promise<{ translated: string; provider: string }> {
  const tgtCode = LANG_TO_CODE[targetLanguage] || targetLanguage.toLowerCase().slice(0, 2);
  const srcCode = sourceLanguage ? (LANG_TO_CODE[sourceLanguage] || sourceLanguage.toLowerCase().slice(0, 2)) : 'auto';

  const truncated = text.slice(0, 500);

  // GET CORS-aware: nel webview Tauri la fetch del browser verso le API di traduzione
  // esterne è bloccata da CORS → instradiamo la GET via comando Rust `fetch_url_content`
  // (reqwest lato backend, nessun vincolo CORS). Fuori da Tauri si usa la fetch del browser.
  const getJson = async (url: string, timeoutMs: number): Promise<unknown | null> => {
    try {
      if (isTauri()) {
        const { invoke } = await import('@tauri-apps/api/core');
        const body = await invoke<string>('fetch_url_content', { url });
        return JSON.parse(body);
      }
      const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  };

  // 1. MyMemory — gratuito, nessuna API key (5000 char/giorno)
  try {
    const langPair = `${srcCode === 'auto' ? 'autodetect' : srcCode}|${tgtCode}`;
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(truncated)}&langpair=${langPair}`;
    const data = await getJson(url, 8000) as { responseData?: { translatedText?: string }; responseStatus?: number } | null;
    const translated = data?.responseData?.translatedText;
    if (translated && translated !== truncated && data?.responseStatus === 200) {
      return { translated, provider: 'mymemory' };
    }
  } catch {
    // MyMemory non disponibile
  }

  // 2. Lingva — prova mirror multipli
  const lingvaHosts = ['lingva.ml', 'lingva.thedaviddelta.com', 'translate.plausibility.cloud'];
  for (const host of lingvaHosts) {
    const encoded = encodeURIComponent(truncated);
    const data = await getJson(`https://${host}/api/v1/${srcCode}/${tgtCode}/${encoded}`, 6000) as { translation?: string } | null;
    if (data?.translation && data.translation !== truncated) {
      return { translated: data.translation, provider: 'lingva' };
    }
  }

  // 3. Fallback: provider configurati dall'utente (OpenAI, Claude, DeepL, Ollama...)
  try {
    return await translateSingleWithFallback(text, targetLanguage, sourceLanguage, 'Chat message');
  } catch {
    // Nessun provider disponibile
  }

  throw new Error('Traduzione non disponibile. Riprova tra qualche secondo.');
}

/**
 * Traduzione con fallback + batching automatico.
 * Splitta testi in chunk di maxBatch per evitare 413/payload too large.
 * Esegue fino a PARALLEL_BATCHES batch in parallelo per velocità.
 */
export async function translateWithFallbackBatched(
  opts: TranslateOptions,
  maxBatch: number = 20,
  onProgress?: (done: number, total: number) => void,
  preferWebApis: boolean = false
): Promise<TranslateResult> {
  const { texts, ...rest } = opts;
  if (texts.length <= maxBatch) {
    return translateWithFallback(opts, preferWebApis);
  }
  
  const PARALLEL_BATCHES = 3; // Batch concorrenti
  const allTranslations: string[] = new Array(texts.length);
  let lastProvider = 'none';
  let anySuccess = false;
  let lastError: string | undefined;
  let doneCount = 0;
  // Righe rimandate all'originale dal controllo finale, con l'indice nell'intero elenco.
  const rejectedIndexes: number[] = [];
  const unansweredIndexes: number[] = [];
  
  // Prepara tutti i chunk con il loro indice originale
  const chunks: { index: number; start: number; texts: string[] }[] = [];
  for (let i = 0; i < texts.length; i += maxBatch) {
    chunks.push({ index: chunks.length, start: i, texts: texts.slice(i, i + maxBatch) });
  }
  
  clientLogger.debug(`[Batched] Inizio traduzione: ${texts.length} stringhe in ${chunks.length} batch da ${maxBatch} (${PARALLEL_BATCHES} paralleli)`);
  
  // Esegui batch in gruppi paralleli
  for (let g = 0; g < chunks.length; g += PARALLEL_BATCHES) {
    if (opts.shouldStop?.()) break;
    const group = chunks.slice(g, g + PARALLEL_BATCHES);
    const groupResults = await Promise.all(
      group.map(async (chunk, idx) => {
        // Delay sfalsato tra batch nello stesso gruppo per evitare burst
        if (idx > 0) await sleep(800 * idx);
        return translateWithFallback({ ...rest, texts: chunk.texts }, preferWebApis);
      })
    );
    
    // Inserisci risultati nella posizione corretta
    for (let j = 0; j < group.length; j++) {
      const chunk = group[j];
      const result = groupResults[j];
      for (let k = 0; k < result.translations.length; k++) {
        allTranslations[chunk.start + k] = result.translations[k];
      }
      for (const r of result.rejectedIndexes ?? []) rejectedIndexes.push(chunk.start + r);
      for (const r of result.unansweredIndexes ?? []) unansweredIndexes.push(chunk.start + r);
      if (result.success) {
        anySuccess = true;
        lastProvider = result.provider;
      } else {
        lastError = result.error;
        clientLogger.warn(`[Batched] ⚠️ Batch ${chunk.index + 1}/${chunks.length} FALLITO — stringhe non tradotte`);
      }
      doneCount += chunk.texts.length;
    }
    onProgress?.(Math.min(doneCount, texts.length), texts.length);
    
    // Delay tra gruppi paralleli per evitare rate-limit
    if (g + PARALLEL_BATCHES < chunks.length) {
      await sleep(1500);
    }
  }
  
  // Riempi eventuali buchi (safety net)
  for (let i = 0; i < allTranslations.length; i++) {
    if (allTranslations[i] === undefined) allTranslations[i] = texts[i];
  }
  
  return {
    translations: allTranslations, provider: lastProvider, success: anySuccess, error: anySuccess ? undefined : lastError,
    ...(rejectedIndexes.length > 0 ? { rejectedIndexes } : {}),
    ...(unansweredIndexes.length > 0 ? { unansweredIndexes } : {}),
  };
}

// ═══════════════════════════════════════════════════════════════════
// MULTI-LLM COMPARISON SYSTEM
// Invia la stessa traduzione a N provider in parallelo,
// un giudice (euristico + opzionale LLM) sceglie la migliore.
// ═══════════════════════════════════════════════════════════════════

/** Risultato di un singolo candidato */
export interface ComparisonCandidate {
  provider: string;
  label: string;
  translations: string[];
  score: number;
  scoreDetails: {
    lengthSimilarity: number;
    noArtifacts: number;
    punctuation: number;
    noUntranslated: number;
    llmScore: number | null;
  };
  timeMs: number;
  error?: string;
}

/** Risultato completo del confronto */
export interface ComparisonResult {
  winner: ComparisonCandidate;
  candidates: ComparisonCandidate[];
  translations: string[];
  provider: string;
  success: boolean;
  comparisonTimeMs: number;
  judgeUsed: 'heuristic' | 'llm' | 'heuristic+llm';
}

/** Configurazione Multi-LLM Comparison */
export interface ComparisonConfig {
  enabled: boolean;
  maxCandidates: number;        // Quanti provider usare (default: 3)
  useLlmJudge: boolean;         // Usa LLM per giudicare (più preciso ma costa)
  llmJudgeProvider: string;     // Provider per il giudice LLM
  timeoutMs: number;            // Timeout per singolo provider
}

const DEFAULT_COMPARISON_CONFIG: ComparisonConfig = {
  enabled: false,
  maxCandidates: 3,
  useLlmJudge: false,
  llmJudgeProvider: 'gemini',
  timeoutMs: 15000,
};

let comparisonConfig: ComparisonConfig = { ...DEFAULT_COMPARISON_CONFIG };

/** Carica configurazione da localStorage */
export function loadComparisonConfig(): ComparisonConfig {
  try {
    const settings = JSON.parse(localStorage.getItem('gameStringerSettings') || '{}');
    const saved = settings?.translation?.comparison;
    if (saved) {
      comparisonConfig = { ...DEFAULT_COMPARISON_CONFIG, ...saved };
    }
  } catch {}
  return comparisonConfig;
}

/** Salva configurazione in localStorage */
export function saveComparisonConfig(config: Partial<ComparisonConfig>): void {
  comparisonConfig = { ...comparisonConfig, ...config };
  try {
    const settings = JSON.parse(localStorage.getItem('gameStringerSettings') || '{}');
    if (!settings.translation) settings.translation = {};
    settings.translation.comparison = comparisonConfig;
    localStorage.setItem('gameStringerSettings', JSON.stringify(settings));
  } catch {}
}

/** Getter per config corrente */
export function getComparisonConfig(): ComparisonConfig {
  return { ...comparisonConfig };
}

/** Controlla se la comparison è attiva */
export function isComparisonEnabled(): boolean {
  return comparisonConfig.enabled;
}

/**
 * Scoring euristico per una traduzione (0-100)
 * Valuta qualità senza bisogno di un LLM
 */
function heuristicScore(
  original: string,
  translated: string,
  targetLanguage: string
): { total: number; lengthSimilarity: number; noArtifacts: number; punctuation: number; noUntranslated: number } {
  let lengthSimilarity = 0;
  let noArtifacts = 0;
  let punctuation = 0;
  let noUntranslated = 0;

  // 1. Similarità lunghezza (max 25 punti)
  // Traduzioni buone hanno lunghezza simile all'originale (±50%)
  const ratio = translated.length / Math.max(original.length, 1);
  if (ratio >= 0.5 && ratio <= 2.0) {
    lengthSimilarity = 25 - Math.abs(1 - ratio) * 20;
  } else {
    lengthSimilarity = Math.max(0, 10 - Math.abs(1 - ratio) * 5);
  }

  // 2. Assenza di artefatti (max 25 punti)
  // Penalizza JSON, markdown, spiegazioni, tag non voluti
  noArtifacts = 25;
  if (translated.includes('```')) noArtifacts -= 15;
  if (translated.includes('"translatedText"')) noArtifacts -= 20;
  if (translated.match(/^\[[\s\S]*\]$/)) noArtifacts -= 10;
  if (translated.match(/^\{[\s\S]*\}$/)) noArtifacts -= 15;
  if (translated.toLowerCase().includes('here is the translation')) noArtifacts -= 15;
  if (translated.toLowerCase().includes('translation:')) noArtifacts -= 10;
  if (translated.startsWith('"') && translated.endsWith('"')) noArtifacts -= 3;
  noArtifacts = Math.max(0, noArtifacts);

  // 3. Punteggiatura preservata (max 25 punti)
  // Verifica che punteggiatura finale sia coerente
  punctuation = 25;
  const origEnds = original.match(/[.!?…。！？]$/);
  const transEnds = translated.match(/[.!?…。！？]$/);
  if (origEnds && !transEnds) punctuation -= 10;
  if (!origEnds && transEnds) punctuation -= 5;
  // Verifica variabili preservate
  const origVars = original.match(/\{[^}]+\}|%[sd]|\$\d+/g) || [];
  const transVars = translated.match(/\{[^}]+\}|%[sd]|\$\d+/g) || [];
  if (origVars.length !== transVars.length) punctuation -= 15;
  punctuation = Math.max(0, punctuation);

  // 4. Non tradotto / testo identico (max 25 punti)
  noUntranslated = 25;
  // Se originale e traduzione sono identici (e lingua diversa), probabilmente non è stato tradotto
  if (translated.trim().toLowerCase() === original.trim().toLowerCase() && targetLanguage !== 'en') {
    noUntranslated = 0;
  }
  // Se contiene troppo testo identico all'originale
  const origWords = original.toLowerCase().split(/\s+/).filter(w => w.length > 3);
  if (origWords.length > 2) {
    const untranslatedCount = origWords.filter(w => translated.toLowerCase().includes(w)).length;
    const untranslatedRatio = untranslatedCount / origWords.length;
    if (untranslatedRatio > 0.8) noUntranslated = 5;
    else if (untranslatedRatio > 0.5) noUntranslated = 15;
  }

  const total = Math.round(lengthSimilarity + noArtifacts + punctuation + noUntranslated);

  return {
    total: Math.max(0, Math.min(100, total)),
    lengthSimilarity: Math.round(lengthSimilarity),
    noArtifacts: Math.round(noArtifacts),
    punctuation: Math.round(punctuation),
    noUntranslated: Math.round(noUntranslated),
  };
}

/**
 * Giudice LLM — chiede a un LLM di scegliere la traduzione migliore
 * Ritorna indice del vincitore (0-based)
 */
async function llmJudge(
  original: string,
  candidates: { provider: string; translation: string }[],
  targetLanguage: string
): Promise<{ winnerIndex: number; scores: number[] }> {
  const keys = getApiKeys();
  const judgeProvider = comparisonConfig.llmJudgeProvider;
  const info = PROVIDER_MAP[judgeProvider];

  if (!info) {
    return { winnerIndex: 0, scores: candidates.map(() => 50) };
  }

  const key = info.getKey(keys);
  if (info.needsKey && !key) {
    return { winnerIndex: 0, scores: candidates.map(() => 50) };
  }

  const candidateList = candidates
    .map((c, i) => `[${i + 1}] (${c.provider}): "${c.translation}"`)
    .join('\n');

  const judgePrompt = `You are a translation quality judge. Given the original text and ${candidates.length} translation candidates to ${targetLanguage}, rate each on a scale of 0-100 and pick the best one.

ORIGINAL: "${original}"

CANDIDATES:
${candidateList}

Evaluate based on: accuracy, naturalness, preservation of tone/style, no artifacts.
Reply ONLY with a JSON object: {"winner": <1-based index>, "scores": [<score1>, <score2>, ...]}`;

  try {
    const result = await info.fn(key, {
      texts: [judgePrompt],
      targetLanguage: 'en',
      sourceLanguage: 'en',
    });

    const responseText = result[0] || '';
    const jsonMatch = responseText.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      const winnerIdx = Math.max(0, Math.min(candidates.length - 1, (parsed.winner || 1) - 1));
      const scores = Array.isArray(parsed.scores) ? parsed.scores.map(Number) : candidates.map(() => 50);
      return { winnerIndex: winnerIdx, scores };
    }
  } catch (err: unknown) {
    clientLogger.warn(`[Multi-LLM Judge] LLM judge failed: ${String(err)}`, 'TRANSLATE');
  }

  return { winnerIndex: 0, scores: candidates.map(() => 50) };
}

/**
 * MULTI-LLM COMPARISON — Traduzione parallela con N provider + giudizio
 */
export async function translateWithComparison(
  opts: TranslateOptions
): Promise<ComparisonResult> {
  opts = withStoredCustomPrompt(opts);
  const startTime = Date.now();
  const keys = getApiKeys();
  const preset = CHAIN_PRESETS.find(p => p.id === getActiveChainPreset()) || CHAIN_PRESETS[2];

  // Seleziona i provider disponibili
  const availableProviders: Array<{ name: string; key: string; fn: (key: string, opts: TranslateOptions) => Promise<string[]> }> = [];

  for (const providerName of preset.providers) {
    const info = PROVIDER_MAP[providerName];
    if (!info) continue;
    if (info.isBlocked()) continue;
    const key = info.getKey(keys);
    if (info.needsKey && !key) continue;
    availableProviders.push({ name: providerName, key, fn: info.fn });
  }

  // Prendi i primi N provider
  const maxCandidates = Math.min(comparisonConfig.maxCandidates, availableProviders.length);

  if (maxCandidates === 0) {
    return {
      winner: { provider: 'none', label: '-', translations: opts.texts, score: 0, scoreDetails: { lengthSimilarity: 0, noArtifacts: 0, punctuation: 0, noUntranslated: 0, llmScore: null }, timeMs: 0 },
      candidates: [],
      translations: opts.texts,
      provider: 'none',
      success: false,
      comparisonTimeMs: Date.now() - startTime,
      judgeUsed: 'heuristic',
    };
  }

  const selectedProviders = availableProviders.slice(0, maxCandidates);

  // Invio parallelo con timeout
  const promises = selectedProviders.map(async (provider) => {
    const provStart = Date.now();
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), comparisonConfig.timeoutMs);

      const translations = await Promise.race([
        provider.fn(provider.key, opts),
        new Promise<string[]>((_, reject) =>
          setTimeout(() => reject(new Error('Timeout')), comparisonConfig.timeoutMs)
        ),
      ]);

      clearTimeout(timeout);

      return {
        provider: provider.name,
        label: PROVIDER_LABELS[provider.name] || provider.name,
        translations,
        timeMs: Date.now() - provStart,
        error: undefined as string | undefined,
      };
    } catch (err: unknown) {
      return {
        provider: provider.name,
        label: PROVIDER_LABELS[provider.name] || provider.name,
        translations: [] as string[],
        timeMs: Date.now() - provStart,
        error: err instanceof Error ? err.message : 'Unknown error',
      };
    }
  });

  const results = await Promise.allSettled(promises);

  // Raccogli i candidati riusciti
  const candidates: ComparisonCandidate[] = [];

  for (const result of results) {
    if (result.status === 'fulfilled' && result.value.translations.length > 0 && !result.value.error) {
      const val = result.value;
      // Score euristico per la prima stringa tradotta
      const hScore = heuristicScore(
        opts.texts[0] || '',
        val.translations[0] || '',
        opts.targetLanguage
      );

      candidates.push({
        provider: val.provider,
        label: val.label,
        translations: val.translations,
        score: hScore.total,
        scoreDetails: {
          lengthSimilarity: hScore.lengthSimilarity,
          noArtifacts: hScore.noArtifacts,
          punctuation: hScore.punctuation,
          noUntranslated: hScore.noUntranslated,
          llmScore: null,
        },
        timeMs: val.timeMs,
      });
    } else if (result.status === 'fulfilled' && result.value.error) {
      candidates.push({
        provider: result.value.provider,
        label: result.value.label,
        translations: [],
        score: 0,
        scoreDetails: { lengthSimilarity: 0, noArtifacts: 0, punctuation: 0, noUntranslated: 0, llmScore: null },
        timeMs: result.value.timeMs,
        error: result.value.error,
      });
    }
  }

  // Benchmark qualità: registra il QA score di OGNI provider confrontato
  // (locale per l'Auto-Select data-driven + invio opt-in per il benchmark
  // pubblico). Fail-open, non blocca mai il confronto.
  try {
    for (const c of candidates) {
      if (c.error || typeof c.score !== 'number') continue;
      const sample = {
        provider: c.provider,
        sourceLang: opts.sourceLanguage || 'auto',
        targetLang: opts.targetLanguage,
        genre: opts.gameGenre ?? null,
        score: c.score,
      };
      recordQaSample(sample);
      void reportBenchmarkSample(sample);
    }
  } catch { /* fail-open: la telemetria non deve mai rompere il confronto */ }

  // Se nessun candidato riuscito, fallback
  if (candidates.filter(c => !c.error).length === 0) {
    clientLogger.warn('[Multi-LLM] Nessun candidato riuscito, fallback a translateWithFallback');
    const fallback = await translateWithFallback(opts);
    return {
      winner: { provider: fallback.provider, label: PROVIDER_LABELS[fallback.provider] || fallback.provider, translations: fallback.translations, score: 50, scoreDetails: { lengthSimilarity: 12, noArtifacts: 12, punctuation: 12, noUntranslated: 12, llmScore: null }, timeMs: Date.now() - startTime },
      candidates,
      translations: fallback.translations,
      provider: fallback.provider,
      success: fallback.success,
      comparisonTimeMs: Date.now() - startTime,
      judgeUsed: 'heuristic',
    };
  }

  // Giudice LLM opzionale
  let judgeUsed: 'heuristic' | 'llm' | 'heuristic+llm' = 'heuristic';
  const successCandidates = candidates.filter(c => !c.error);

  if (comparisonConfig.useLlmJudge && successCandidates.length >= 2) {
    try {
      const judgeResult = await llmJudge(
        opts.texts[0] || '',
        successCandidates.map(c => ({ provider: c.label, translation: c.translations[0] || '' })),
        opts.targetLanguage
      );

      // Integra score LLM (peso 40%) con euristico (peso 60%)
      for (let i = 0; i < successCandidates.length; i++) {
        const llmScore = judgeResult.scores[i] || 50;
        successCandidates[i].scoreDetails.llmScore = llmScore;
        successCandidates[i].score = Math.round(successCandidates[i].score * 0.6 + llmScore * 0.4);
      }

      judgeUsed = 'heuristic+llm';
      clientLogger.debug(`[Multi-LLM] Giudice LLM applicato, vincitore index: ${judgeResult.winnerIndex}`);
    } catch (err: unknown) {
      clientLogger.warn(`[Multi-LLM] Giudice LLM fallito, uso solo euristico: ${String(err)}`, 'TRANSLATE');
    }
  }

  // Ordina per score decrescente
  const sorted = [...successCandidates].sort((a, b) => b.score - a.score);
  const winner = sorted[0];

  clientLogger.debug(
    `[Multi-LLM] Confronto completato: ${successCandidates.length}/${selectedProviders.length} candidati | ` +
    `Vincitore: ${winner.label} (${winner.score}pts) | ` +
    `Tempo: ${Date.now() - startTime}ms | Giudice: ${judgeUsed}`
  );

  return {
    winner,
    candidates: [...candidates].sort((a, b) => b.score - a.score),
    translations: winner.translations,
    provider: winner.provider,
    success: true,
    comparisonTimeMs: Date.now() - startTime,
    judgeUsed,
  };
}

let comparisonConfigLoaded = false;

/**
 * Traduzione smart — usa comparison se attiva, altrimenti fallback normale
 */
export async function translateSmart(
  opts: TranslateOptions
): Promise<TranslateResult & { comparison?: ComparisonResult }> {
  // Lazy load config da localStorage alla prima chiamata
  if (!comparisonConfigLoaded) {
    try { loadComparisonConfig(); } catch {}
    comparisonConfigLoaded = true;
  }
  if (comparisonConfig.enabled) {
    const result = await translateWithComparison(opts);
    return {
      translations: result.translations,
      provider: result.provider,
      success: result.success,
      comparison: result,
    };
  }
  return translateWithFallback(opts);
}

/**
 * Traduzione singola smart
 */
export async function translateSingleSmart(
  text: string,
  targetLanguage: string,
  sourceLanguage?: string,
  context?: string
): Promise<{ translated: string; provider: string; comparison?: ComparisonResult }> {
  const result = await translateSmart({
    texts: [text],
    targetLanguage,
    sourceLanguage,
    context,
  });
  return {
    translated: result.translations[0] || text,
    provider: result.provider,
    comparison: result.comparison,
  };
}

