'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Play, Square, Scan, Monitor, ArrowRight, Loader2, RefreshCw, Settings2, ChevronDown, ChevronUp, Layers, Image as ImageIcon, Upload, Clipboard, X, Copy } from 'lucide-react';
import { invoke } from '@/lib/tauri-api';
import { toast } from 'sonner';
import { useOcrHotkey } from '@/hooks/use-global-hotkeys';
import { useTranslation } from '@/lib/i18n';
import { VlmTranslator } from '@/lib/ocr/vlm-translator';
import { translateSingleSmart, translateWithFallback } from '@/lib/ai/ai-translate-direct';
import { clientLogger } from '@/lib/client-logger';
import { ollamaFetch } from '@/lib/ai/ollama-http';
import { autoPickable, pickInstalledModel } from '@/lib/ai/ollama-model-name';
import { TARGET_LANGUAGES } from '@/lib/translation/target-languages';
import { isOcrLanguageMissing, isGameTitleText, toOverlayTexts, OCR_OVERLAY_TEXTS_EVENT } from '@/lib/ocr-overlay-payload';

// Niente `confidence`: Windows OCR non la fornisce (il backend mandava 0.9 fisso).
interface DetectedText {
  text: string;
  translated?: string | null;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

interface OcrConfig {
  language: string;
  target_language: string;
  capture_interval_ms: number;
  region: { x: number; y: number; width: number; height: number } | null;
  target_window: number | null;
}

const translationCache = new Map<string, string>();
const pendingTranslations = new Set<string>();

interface WindowInfo {
  hwnd: number;
  title: string;
  class_name: string;
}

const SOURCE_LANGUAGES = [
  { code: 'ja', name: '日本語', flag: '🇯🇵' },
  { code: 'en', name: 'English', flag: '🇬🇧' },
  { code: 'zh-Hans', name: '中文', flag: '🇨🇳' },
  { code: 'ko', name: '한국어', flag: '🇰🇷' },
];

// Etichetta del traduttore scelto, mostrata nel piè di pagina: prima c'era
// scritto fisso «Traduzioni con Gemini AI» anche col traduttore gratuito.
const OCR_PROVIDER_LABEL_KEYS = {
  libre: 'ocrTranslator.lingvaOption',
  ollama: 'ocrTranslator.ollamaOption',
  vlm: 'ocrTranslator.ollamaVlm',
  gemini: 'ocrTranslator.geminiOption',
} as const;

export default function OcrTranslatorPage() {
  const { t } = useTranslation();
  const [isRunning, setIsRunning] = useState(false);
  const [detectedTexts, setDetectedTexts] = useState<DetectedText[]>([]);
  const [config, setConfig] = useState<OcrConfig>({
    language: 'ja',
    target_language: 'it',
    capture_interval_ms: 500,
    region: null,
    target_window: null,
  });
  const [windows, setWindows] = useState<WindowInfo[]>([]);

  useEffect(() => {
    const saved = localStorage.getItem('gameStringerSettings');
    if (saved) {
      try {
        const s = JSON.parse(saved);
        if (s.translation?.defaultTargetLang) {
          setConfig(prev => ({ ...prev, target_language: s.translation.defaultTargetLang }));
        }
        // Usa il modello Ollama configurato (non l'hardcoded 'deepseek-ocr').
        const cfgModel = s.translation?.ollamaModel;
        if (cfgModel) setOllamaModel(cfgModel);
        // Provider OCR: ricorda l'ultima scelta; in assenza, se Ollama è configurato
        // parti da lì (evita di cadere sulla catena cloud che senza chiavi fallisce).
        const savedProvider = localStorage.getItem('ocrProvider') as 'libre' | 'ollama' | 'vlm' | 'gemini' | null;
        if (savedProvider) setOcrProvider(savedProvider);
        else if (cfgModel) setOcrProvider('ollama');
      } catch {}
    }
  }, []);
  const [isTranslating, setIsTranslating] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [translationError, setTranslationError] = useState<string | null>(null);
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [ocrProvider, setOcrProvider] = useState<'libre' | 'ollama' | 'vlm' | 'gemini'>('libre');
  // L'autostart gira in una closure del primo render: legge il provider da qui,
  // non dallo stato, che lì resterebbe fermo a 'libre'.
  const ocrProviderRef = useRef(ocrProvider);
  // Nome del gioco dal deep-link: il suo titolo/logo a schermo non si traduce.
  const gameNameRef = useRef<string | null>(null);
  useEffect(() => { ocrProviderRef.current = ocrProvider; }, [ocrProvider]);

  // Ctrl+Alt+Q (tasto di emergenza in Rust) ha già fermato OCR e overlay.
  useEffect(() => {
    let off: (() => void) | undefined;
    import('@tauri-apps/api/event').then(({ listen }) =>
      listen('ocr-panic-stop', () => { setIsRunning(false); setOverlayOpen(false); }),
    ).then(fn => { off = fn; }).catch(() => {});
    return () => off?.();
  }, []);
  const [ollamaModel, setOllamaModel] = useState('deepseek-ocr');
  const [lastTranslationTime, setLastTranslationTime] = useState(0);
  const [overlayOpen, setOverlayOpen] = useState(false);
  // Screenshot static mode
  const [mode, setMode] = useState<'live' | 'screenshot'>('live');
  const [screenshotSrc, setScreenshotSrc] = useState<string | null>(null);
  const [screenshotTexts, setScreenshotTexts] = useState<{ original: string; translated: string }[]>([]);
  const [screenshotProcessing, setScreenshotProcessing] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleHotkeyCapture = useCallback(async () => {
    if (!isRunning) {
      toggleOcr();
    }
  }, [isRunning]);
  
  useOcrHotkey(handleHotkeyCapture);

  useEffect(() => {
    invoke<boolean>('is_ocr_running').then(setIsRunning).catch(() => {});
    loadWindows();
    // Carica traduzioni salvate all'avvio
    invoke<number>('load_ocr_translations').then(count => {
      if (count > 0) {
        clientLogger.debug(`[OCR] Caricate ${count} traduzioni salvate`);
        toast.success(`Caricate ${count} traduzioni salvate`);
      }
    }).catch(() => {});
  }, []);

  const loadWindows = async () => {
    try {
      const wins = await invoke<WindowInfo[]>('list_capture_windows');
      setWindows(wins);
    } catch {}
  };

  // L'overlay copre l'area che l'OCR legge — regione, finestra del gioco o
  // monitor principale — perché le coordinate dei testi sono relative a quella.
  const openOverlay = async (cfg: OcrConfig) => {
    await invoke('toggle_ocr_overlay', { show: true, region: cfg.region });
    setOverlayOpen(true);
    // Il VLM cattura lo schermo (capture_screen_region), non la finestra:
    // le sue coordinate sono relative al monitor, non alla finestra del gioco.
    if (cfg.target_window && ocrProviderRef.current !== 'vlm') {
      await invoke('position_overlay_on_window', { hwnd: cfg.target_window });
    }
  };

  // ── Auto-routing dalla pagina del gioco (RPG Maker classico) ──
  // Deep-link: /ocr-translator?game=<nome>&src=ja&tgt=it&autostart=1
  // Pre-seleziona la finestra del gioco e, se autostart, avvia OCR + overlay.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const gameName = sp.get('game');
    gameNameRef.current = gameName;
    if (!gameName) return;
    const src = sp.get('src');
    const tgt = sp.get('tgt');
    const auto = sp.get('autostart') === '1';
    let cancelled = false;

    (async () => {
      const wins = await invoke<WindowInfo[]>('list_capture_windows').catch(() => [] as WindowInfo[]);
      if (cancelled) return;
      setWindows(wins);

      const norm = (s: string) => s.toLowerCase().trim();
      const g = norm(gameName);
      // Unreal titola la finestra col nome interno o con un nome localizzato
      // (DREAD FLATS → «凶寓»): se il titolo non combacia, ma c'è una sola
      // finestra di classe UnrealWindow, è quella del gioco.
      const unrealWins = wins.filter(w => w.class_name === 'UnrealWindow');
      const match =
        wins.find(w => norm(w.title).includes(g)) ||
        wins.find(w => w.title.length > 3 && g.includes(norm(w.title))) ||
        (unrealWins.length === 1 ? unrealWins[0] : undefined);

      const nextCfg: OcrConfig = {
        language: src || 'ja',
        target_language: tgt || 'it',
        capture_interval_ms: 500,
        region: null,
        target_window: match ? match.hwnd : null,
      };
      setConfig(prev => ({ ...prev, ...nextCfg }));

      if (!match) {
        toast.info(`Avvia ${gameName}, poi premi Play per la traduzione live`);
        return;
      }
      if (!auto) return;

      try {
        // Come in toggleOcr: il VLM non usa il loop OCR di Windows, e un
        // language pack mancante non deve bloccarne l'avvio.
        if (ocrProviderRef.current !== 'vlm') {
          await invoke('start_ocr_translator', { config: nextCfg });
        }
        setIsRunning(true);
        toast.success(t('ocrTranslator.liveOcrStarted'));
        try {
          await openOverlay(nextCfg);
        } catch (e: unknown) {
          // overlay opzionale
          clientLogger.warn('[OCR] Overlay non aperto', e);
        }
      } catch (e: unknown) {
        toast.error(isOcrLanguageMissing(e)
          ? t('ocrTranslator.languagePackMissing').replace('{lang}', nextCfg.language)
          : `OCR: ${e}`);
      }
    })();

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const translateWithAi = async (text: string): Promise<string | null> => {
    if (translationCache.has(text)) return translationCache.get(text) || null;
    if (pendingTranslations.has(text)) return null;
    
    // Throttling: max 1 richiesta ogni 500ms
    const now = Date.now();
    if (now - lastTranslationTime < 500) {
      return null;
    }
    setLastTranslationTime(now);
    
    pendingTranslations.add(text);
    clientLogger.debug('[OCR] Traduzione con provider:', ocrProvider);
    try {
      // Per Ollama con deepseek-ocr, usa l'endpoint locale
      const viaOllama = async (): Promise<string | null> => {
        // Il modello predefinito (deepseek-ocr) spesso non c'è: se manca,
        // prendi translategemma o il primo modello installato.
        let model = ollamaModel;
        const tags = await ollamaFetch('/api/tags', { method: 'GET', timeoutMs: 3000 });
        if (tags.ok) {
          const installed: string[] = ((await tags.json()).models || []).map((m: { name: string }) => m.name);
          model = pickInstalledModel(installed, ollamaModel) ?? pickInstalledModel(installed, 'translategemma') ?? autoPickable(installed)[0] ?? ollamaModel;
        }
        const ollamaResponse = await ollamaFetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model,
            messages: [
              { role: 'system', content: 'You are a translator. Translate the following text accurately. Reply ONLY with the translation.' },
              { role: 'user', content: `Translate from ${config.language} to ${config.target_language}: "${text}"` }
            ],
            stream: false
          })
        });
        if (ollamaResponse.ok) {
          const data = await ollamaResponse.json();
          const translated = data.message?.content?.trim();
          if (translated) {
            translationCache.set(text, translated);
            setTranslationError(null);
            return translated;
          }
        }
        return null;
      };

      if (ocrProvider === 'ollama') return await viaOllama();
      
      // 'libre' = traduzione gratuita: vai DIRETTO ai provider web (MyMemory/Lingva)
      // con priorità (preferWebApis), senza passare dalla catena cloud che senza chiavi
      // prova prima i provider a pagamento (skippati) ed è lenta/inaffidabile.
      if (ocrProvider === 'libre') {
        const r = await translateWithFallback(
          { texts: [text], targetLanguage: config.target_language, sourceLanguage: config.language },
          true,
        );
        if (r.success && r.translations[0] && r.translations[0] !== text) {
          translationCache.set(text, r.translations[0]);
          setTranslationError(null);
          return r.translations[0];
        }
        // MyMemory/Lingva giù o a quota: se Ollama è acceso, usa quello.
        const local = await viaOllama().catch(() => null);
        if (local) return local;
        setTranslationError('Traduzione gratuita non disponibile (MyMemory/Lingva irraggiungibili o quota esaurita). Usa Ollama o configura una chiave API.');
        return null;
      }

      const result = await translateSingleSmart(
        text,
        config.target_language,
        config.language
      );

      if (result?.translated) {
        translationCache.set(text, result.translated);
        setTranslationError(null);
        return result.translated;
      } else {
        setTranslationError('Translation failed — check API key or provider settings');
      }
    } catch (e: unknown) {
      clientLogger.error('[OCR] error traduzione:', e);
      setTranslationError(`Error: ${e}`);
    } finally {
      pendingTranslations.delete(text);
    }
    return null;
  };

  // Loop VLM: Se VLM è attivo, cattura l'immagine dal backend e mandala a Ollama
  useEffect(() => {
    if (!isRunning || ocrProvider !== 'vlm') return;
    
    let isProcessing = false;
    const interval = setInterval(async () => {
      if (isProcessing) return;
      isProcessing = true;
      try {
        // 1. Cattura l'immagine da Rust
        const capture = await invoke<{width: number, height: number, image_data: string}>('capture_screen_region', { region: config.region });
        if (capture && capture.image_data) {
          // Il PNG arriva gia' codificato dal backend: la conversione a mano
          // in canvas copiava l'alpha di GDI (che vale zero) e produceva
          // immagini invisibili.
          const base64 = capture.image_data;
          
          setIsTranslating(true);
          // 3. Passa al VLM
          const translated = await VlmTranslator.translateImage({
            imageBase64: base64,
            sourceLanguage: config.language,
            targetLanguage: config.target_language,
            context: 'game_ui'
          });
          
          if (translated) {
            // Sostituisce i testi rilevati con un singolo blocco grande dal VLM
            setDetectedTexts([{
              text: 'Immagine analizzata (VLM)',
              translated: translated,
              x: 50,
              y: 50,
              width: capture.width - 100,
              height: capture.height - 100
            }]);
            setTranslationError(null);
          }
        }
      } catch (e: unknown) {
        clientLogger.error('[VLM Loop] Errore:', e);
        setTranslationError((e as Error).message || String(e));
      } finally {
        setIsTranslating(false);
        isProcessing = false;
      }
    }, Math.max(3000, config.capture_interval_ms)); // I VLM sono pesanti, min 3s

    return () => clearInterval(interval);
  }, [isRunning, ocrProvider, config.language, config.target_language, config.region, config.capture_interval_ms]);

  // Ascolto Eventi Nativi Tauri invece del Polling (Risparmio CPU)
  useEffect(() => {
    if (!isRunning || ocrProvider === 'vlm') return;
    
    let unlisten: (() => void) | null = null;
    
    const setupListener = async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        unlisten = await listen<DetectedText[]>('ocr_text_detected', async (event) => {
          const texts = event.payload;
          
          // Prima la memoria, poi si sceglie cosa tradurre: prima si prendevano
          // sempre i primi 3 testi (già in memoria) e «DREAD FLATS: Continued»,
          // più in basso, non veniva mai tradotto. Senza lettere (versioni,
          // numeri) non c'è niente da tradurre.
          texts.forEach(t => {
            if (isGameTitleText(t.text, gameNameRef.current)) {
              t.translated = null;
              return;
            }
            if (!t.translated && translationCache.has(t.text)) {
              t.translated = translationCache.get(t.text) || null;
            }
          });
          const untranslated = texts.filter(t => !t.translated && t.text.length > 2 && /\p{L}/u.test(t.text) && !isGameTitleText(t.text, gameNameRef.current));
          if (untranslated.length > 0) {
            setIsTranslating(true);
            // Una alla volta (translateWithAi scarta le chiamate a meno di 500ms),
            // a caso: un testo che fallisce sempre non blocca gli altri.
            const t = untranslated[Math.floor(Math.random() * untranslated.length)];
            const translated = await translateWithAi(t.text);
            if (translated) t.translated = translated;
            setIsTranslating(false);
          }
          
          setDetectedTexts(texts);
        });
      } catch (e: unknown) {
        clientLogger.warn('[OCR] Impossibile setup event listener Tauri', e);
      }
    };
    
    setupListener();
    
    return () => {
      if (unlisten) unlisten();
    };
  }, [isRunning, ocrProvider, config.language, config.target_language, geminiApiKey]);

  // L'overlay ascolta `ocr-translations`: senza questo invio si apriva e
  // restava vuoto. Vale anche per il VLM, che riempie detectedTexts da sé.
  useEffect(() => {
    if (!overlayOpen) return;
    (async () => {
      try {
        const { emit } = await import('@tauri-apps/api/event');
        await emit(OCR_OVERLAY_TEXTS_EVENT, toOverlayTexts(detectedTexts));
      } catch (e: unknown) {
        clientLogger.warn('[OCR] Invio testi all\'overlay non riuscito', e);
      }
    })();
  }, [detectedTexts, overlayOpen]);

  const toggleOcr = async () => {
    try {
      if (isRunning) {
        await invoke('stop_ocr_translator');
        await invoke('toggle_ocr_overlay', { show: false }).catch(() => {});
        setOverlayOpen(false);
        // Salva traduzioni quando si ferma l'OCR
        const saved = await invoke<number>('save_ocr_translations');
        setIsRunning(false);
        setDetectedTexts([]);
        if (saved > 0) {
          toast.success(`Salvate ${saved} nuove traduzioni`);
        } else {
          toast.info(t('ocrTranslator.stopCapture'));
        }
      } else {
        // Il VLM cattura e legge da sé: il loop OCR di Windows lavorerebbe a
        // vuoto, e un language pack mancante non deve bloccarlo.
        if (ocrProvider !== 'vlm') {
          await invoke('start_ocr_translator', { config });
        }
        setIsRunning(true);
        toast.success(t('ocrTranslator.startCapture'));
        // Senza overlay le traduzioni restano solo in questa pagina, dietro il
        // gioco: aprirlo con l'avvio, come fa già il deep-link di String it.
        try {
          await openOverlay(config);
        } catch (e: unknown) {
          clientLogger.warn('[OCR] Overlay non aperto', e);
        }
      }
    } catch (e: unknown) {
      toast.error(isOcrLanguageMissing(e)
        ? t('ocrTranslator.languagePackMissing').replace('{lang}', config.language)
        : `Error: ${e}`);
    }
  };

  // ─── Screenshot Static Mode Handlers ─────────────────────────
  const processScreenshot = useCallback(async (imageDataUrl: string) => {
    setScreenshotSrc(imageDataUrl);
    setScreenshotTexts([]);
    setScreenshotProcessing(true);
    try {
      // Import Tesseract OCR
      const { recognizeText } = await import('@/lib/ocr/ocr-service');
      const ocrLangMap: Record<string, string> = { ja: 'jpn', en: 'eng', 'zh-Hans': 'chi_sim', ko: 'kor' };
      const ocrLang = (ocrLangMap[config.language] || 'eng') as import('@/lib/ocr/ocr-service').OCRLanguage;
      const ocrResult = await recognizeText(imageDataUrl, ocrLang);
      
      if (!ocrResult.lines || ocrResult.lines.length === 0) {
        toast.error(t('common.nessunTestoRilevatoNelloScreenshot'));
        setScreenshotProcessing(false);
        return;
      }

      // Filter lines with decent confidence
      const lines = ocrResult.lines
        .filter(l => l.text.trim().length > 1 && l.confidence > 40)
        .map(l => l.text.trim());

      // Translate each line
      const results: { original: string; translated: string }[] = [];
      for (const line of lines) {
        try {
          const tr = await translateSingleSmart(line, config.target_language, config.language);
          results.push({ original: line, translated: tr?.translated || '...' });
        } catch {
          results.push({ original: line, translated: '(errore traduzione)' });
        }
      }
      setScreenshotTexts(results);
      toast.success(`${results.length} righe estratte e tradotte`);
    } catch (e: unknown) {
      toast.error(`OCR errore: ${e}`);
    }
    setScreenshotProcessing(false);
  }, [config.language, config.target_language]);

  const handleFileDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (file && file.type.startsWith('image/')) {
      const reader = new FileReader();
      reader.onload = () => processScreenshot(reader.result as string);
      reader.readAsDataURL(file);
    }
  }, [processScreenshot]);

  const handleFileSelect = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file && file.type.startsWith('image/')) {
      const reader = new FileReader();
      reader.onload = () => processScreenshot(reader.result as string);
      reader.readAsDataURL(file);
    }
  }, [processScreenshot]);

  const handlePaste = useCallback(async () => {
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imageType = item.types.find(t => t.startsWith('image/'));
        if (imageType) {
          const blob = await item.getType(imageType);
          const reader = new FileReader();
          reader.onload = () => processScreenshot(reader.result as string);
          reader.readAsDataURL(blob);
          return;
        }
      }
      toast.error(t('common.nessunaImmagineNegliAppunti'));
    } catch {
      toast.error(t('common.impossibileLeggereGliAppuntiUsaIlPulsanteUpload'));
    }
  }, [processScreenshot]);

  const copyAllTranslations = useCallback(() => {
    const text = screenshotTexts.map(t => t.translated).join('\n');
    navigator.clipboard.writeText(text);
    toast.success(t('common.traduzioniCopiate'));
  }, [screenshotTexts]);

  const _srcLang = SOURCE_LANGUAGES.find(l => l.code === config.language);
  const _tgtLang = TARGET_LANGUAGES.find(l => l.code === config.target_language);
  const _selectedWindow = windows.find(w => w.hwnd === config.target_window);

  return (
    <div className="p-4 max-w-4xl mx-auto space-y-3 animate-fade-in">
      {/* Hero Header */}
      <div className="relative overflow-hidden rounded-xl bg-gradient-to-br from-noir-600 via-noir-600 to-noir-600 animate-shimmer p-3 shadow-xl shadow-noir-900/50">
        <div className="absolute top-0 right-0 w-32 h-32 bg-white/10 rounded-full blur-2xl -translate-y-1/2 translate-x-1/2" />
        <div className="relative flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-black/30 rounded-lg shadow-lg shadow-black/40 border border-white/10">
              <Scan className={`h-6 w-6 text-white ${isRunning ? 'animate-pulse' : ''}`} />
            </div>
            <div>
              <h1 className="text-lg font-bold text-white drop-shadow-[0_2px_4px_rgba(0,0,0,0.5)]">
                {t('ocrTranslator.titleLabel')}</h1>
              <p className="text-white/70 text-2xs drop-shadow-[0_1px_2px_rgba(0,0,0,0.5)]">
                {t('ocrTranslator.subtitle')}
              </p>
            </div>
          </div>
          <div className="hidden md:flex items-center gap-2">
            {isRunning && (
              <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-green-500/30 border border-green-400/30">
                <div className="w-2 h-2 rounded-full bg-green-400 animate-pulse" />
                <span className="text-sm font-medium text-white">{t('ocrTranslator.active')}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Mode Tabs */}
      <div className="flex gap-1 p-1 rounded-lg bg-noir-800/50 border border-noir-700/50">
        <button onClick={() => setMode('live')} className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-md text-sm font-medium transition-all ${mode === 'live' ? 'bg-rouge-600 text-white shadow-lg' : 'text-noir-400 hover:text-white hover:bg-noir-700/50'}`}>
          <Monitor className="h-4 w-4" />{t('ocrTranslator.liveCapture')}</button>
        <button onClick={() => setMode('screenshot')} className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-md text-sm font-medium transition-all ${mode === 'screenshot' ? 'bg-rouge-600 text-white shadow-lg' : 'text-noir-400 hover:text-white hover:bg-noir-700/50'}`}>
          <ImageIcon className="h-4 w-4" />{t('ocrTranslator.screenshot')}</button>
      </div>

      {/* Screenshot Static Mode */}
      {mode === 'screenshot' && (
        <div className="space-y-3">
          {/* Language selectors for screenshot mode */}
          <Card className="border border-dashed border-muted-foreground/20">
            <CardContent className="p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                <span className="flex items-center justify-center w-6 h-6 rounded-full bg-gradient-to-br from-noir-500 to-noir-500 text-white text-xs font-bold shadow-md">1</span>
                {t('ocrTranslator.languages')}</div>
              <div className="flex items-center gap-2 pl-8">
                <select className="flex-1 h-9 px-3 rounded-lg border bg-background text-sm" value={config.language} onChange={(e) => setConfig({...config, language: e.target.value})}>
                  {SOURCE_LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.flag} {l.name}</option>)}
                </select>
                <ArrowRight className="h-4 w-4 text-noir-400" />
                <select className="flex-1 h-9 px-3 rounded-lg border bg-background text-sm" value={config.target_language} onChange={(e) => setConfig({...config, target_language: e.target.value})}>
                  {TARGET_LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.flag} {l.name}</option>)}
                </select>
              </div>
            </CardContent>
          </Card>

          {/* Drop zone */}
          <div
            className={`rounded-xl border-2 border-dashed p-8 text-center transition-all ${screenshotSrc ? 'border-noir-500/40 bg-noir-900/10' : 'border-noir-600/40 hover:border-noir-500/40 hover:bg-noir-900/5'}`}
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleFileDrop}
          >
            {screenshotProcessing ? (
              <div className="flex flex-col items-center gap-3">
                <Loader2 className="h-10 w-10 animate-spin text-noir-400" />
                <p className="text-sm text-noir-300">{t('ocrTranslator.analyzing')}</p>
              </div>
            ) : screenshotSrc ? (
              <div className="space-y-3">
                <div className="relative inline-block">
                  <img src={screenshotSrc} alt={t('ocrTranslator.screenshot')} className="max-h-[300px] rounded-lg border border-noir-700 mx-auto" />
                  <button onClick={() => { setScreenshotSrc(null); setScreenshotTexts([]); }} className="absolute -top-2 -right-2 p-1 rounded-full bg-red-500 text-white hover:bg-red-400">
                    <X className="h-3 w-3" />
                  </button>
                </div>
                <p className="text-2xs text-noir-500">{t('ocrTranslator.dragToReplace')}</p>
              </div>
            ) : (
              <div className="space-y-3">
                <ImageIcon className="h-12 w-12 text-noir-500 mx-auto" />
                <p className="text-sm text-noir-300">{t('ocrTranslator.dragScreenshot')}</p>
                <p className="text-2xs text-noir-500">{t('ocrTranslator.or')}</p>
                <div className="flex items-center justify-center gap-2">
                  <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleFileSelect} />
                  <Button variant="outline" size="sm" className="gap-1.5 text-xs" onClick={() => fileInputRef.current?.click()}>
                    <Upload className="h-3.5 w-3.5" />{t('ocrTranslator.upload')}</Button>
                  <Button variant="outline" size="sm" className="gap-1.5 text-xs" onClick={handlePaste}>
                    <Clipboard className="h-3.5 w-3.5" />{t('ocrTranslator.paste')}</Button>
                </div>
              </div>
            )}
          </div>

          {/* Screenshot results */}
          {screenshotTexts.length > 0 && (
            <Card className="border border-noir-800/30">
              <CardContent className="p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Scan className="h-4 w-4 text-noir-400" />
                    <span className="text-sm font-medium text-white">{screenshotTexts.length}  {t('ocrTranslator.linesExtracted')}</span>
                  </div>
                  <Button variant="outline" size="sm" className="gap-1.5 text-xs" onClick={copyAllTranslations}>
                    <Copy className="h-3 w-3" />{t('ocrTranslator.copyAll')}</Button>
                </div>
                <ScrollArea className="max-h-[400px]">
                  <div className="space-y-1.5">
                    {screenshotTexts.map((text, i) => (
                      <div key={i} className="flex gap-3 p-2.5 rounded-lg bg-noir-800/40 border border-noir-700/30 hover:bg-noir-800/60 transition-colors">
                        <div className="flex-1 min-w-0">
                          <p className="text-2xs text-noir-500 mb-0.5">{t('ocrTranslator.original')}</p>
                          <p className="text-xs text-noir-300">{text.original}</p>
                        </div>
                        <ArrowRight className="h-3 w-3 text-noir-400 mt-4 shrink-0" />
                        <div className="flex-1 min-w-0">
                          <p className="text-2xs text-emerald-500 mb-0.5">{t('common.traduzione')}</p>
                          <p className="text-xs text-emerald-300">{text.translated}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* Setup Card - Semplificato (Live mode only) */}
      {mode === 'live' && (<>
      <Card className="border border-dashed border-muted-foreground/20">
        <CardContent className="p-4 space-y-4">
          {/* Step 1: Lingue */}
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm font-medium text-foreground">
              <span className="flex items-center justify-center w-6 h-6 rounded-full bg-gradient-to-br from-noir-500 to-noir-500 text-white text-xs font-bold shadow-md">1</span>
              {t('ocrTranslator.chooseLanguages')}
            </div>
            <div className="flex items-center gap-2 pl-8">
              <select 
                className="flex-1 h-9 px-3 rounded-lg border bg-background text-sm hover:border-noir-500/50 transition-colors"
                value={config.language}
                onChange={(e) => setConfig({...config, language: e.target.value})}
                disabled={isRunning}
              >
                {SOURCE_LANGUAGES.map(l => (
                  <option key={l.code} value={l.code}>{l.flag} {l.name}</option>
                ))}
              </select>
              <div className="p-1.5 rounded-full bg-noir-500/10"><ArrowRight className="h-4 w-4 text-noir-400" /></div>
              <select 
                className="flex-1 h-9 px-3 rounded-lg border bg-background text-sm hover:border-noir-500/50 transition-colors"
                value={config.target_language}
                onChange={(e) => setConfig({...config, target_language: e.target.value})}
                disabled={isRunning}
              >
                {TARGET_LANGUAGES.map(l => (
                  <option key={l.code} value={l.code}>{l.flag} {l.name}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Step 2: Finestra */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                <span className="flex items-center justify-center w-6 h-6 rounded-full bg-gradient-to-br from-noir-500 to-noir-500 text-white text-xs font-bold shadow-md">2</span>
                {t('ocrTranslator.selectGameWindow')}
              </div>
              <Button variant="ghost" size="sm" onClick={loadWindows} disabled={isRunning}>
                <RefreshCw className="h-4 w-4" />
              </Button>
            </div>
            <div className="pl-8 space-y-2">
              <select 
                className="w-full h-9 px-3 rounded-lg border bg-background text-sm hover:border-noir-500/50 transition-colors"
                value={config.target_window ?? ''}
                onChange={(e) => setConfig({...config, target_window: e.target.value ? Number(e.target.value) : null})}
                disabled={isRunning}
              >
                <option value="">🖥️ {t('ocrTranslator.fullScreen')}</option>
                {windows.map((w, i) => (
                  <option key={`${w.hwnd}-${i}`} value={w.hwnd}>
                    🎮 {w.title.length > 50 ? w.title.slice(0, 50) + '...' : w.title}
                  </option>
                ))}
              </select>
              <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/20 text-xs text-amber-400">
                <span className="text-sm mt-0.5">⚠️</span>
                <div>
                  <span className="font-medium">{t('ocrTranslator.fullscreenWarning')}:</span> {t('ocrTranslator.fullscreenWarningDesc')}
                </div>
              </div>
            </div>
          </div>

          {/* Opzioni avanzate (collassabili) */}
          <div className="pl-8">
            <button 
              onClick={() => setShowAdvanced(!showAdvanced)}
              className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-noir-400 transition-colors"
            >
              <Settings2 className="h-3.5 w-3.5" />
              {t('ocrTranslator.advancedOptions')}
              {showAdvanced ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            </button>
            
            {showAdvanced && (
              <div className="mt-3 p-4 rounded-lg bg-muted/30 space-y-4">
                {/* Provider Traduzione */}
                <div>
                  <div className="text-xs mb-2 text-muted-foreground">{t('ocrTranslator.aiProvider')}</div>
                  <select 
                    className="w-full h-9 px-2 rounded-lg border bg-background text-sm"
                    value={ocrProvider}
                    onChange={(e) => {
                      const v = e.target.value as "gemini" | "libre" | "ollama" | "vlm";
                      setOcrProvider(v);
                      try { localStorage.setItem('ocrProvider', v); } catch {}
                    }}
                    disabled={isRunning}
                  >
                    <option value="libre">🌐 {t('ocrTranslator.lingvaOption')}</option>
                    <option value="ollama">🦙 {t('ocrTranslator.ollamaOption')} ({ollamaModel}  {t('ocrTranslator.localeSuffix')}</option>
                    <option value="vlm">👁️ {t('ocrTranslator.ollamaVlm')}</option>
                    <option value="gemini">✨ {t('ocrTranslator.geminiOption')}</option>
                  </select>
                  {ocrProvider === 'vlm' && (
                    <div className="mt-2 text-2xs text-amber-400 bg-amber-500/10 p-2 rounded">
                      <strong>{t('ocrTranslatorPage.notaVlm')}</strong> {t('ocrTranslator.vlmDesc')}</div>
                  )}
                </div>
                
                {/* Gemini API Key */}
                <form onSubmit={(e) => e.preventDefault()}>
                  <label className="text-xs text-muted-foreground mb-2 block">
                    {t('ocrTranslator.geminiApiKey')} 
                    <a href="https://aistudio.google.com/apikey" target="_blank" className="text-noir-400 hover:underline ml-1">{t('ocrTranslator.getForFree')}</a>
                  </label>
                  <input 
                    type="password"
                    placeholder={t('ocrTranslator.geminiKeyPh')}
                    value={geminiApiKey}
                    onChange={(e) => setGeminiApiKey(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border bg-background text-sm"
                    disabled={isRunning}
                    autoComplete="off"
                  />
                </form>
                <div>
                  <div className="flex justify-between text-xs mb-2">
                    <span>{t('ocrTranslator.scanInterval')}</span>
                    <span className="font-mono">{config.capture_interval_ms}{t('ocrTranslator.msUnit')}</span>
                  </div>
                  <input 
                    type="range" min="200" max="2000" step="100"
                    value={config.capture_interval_ms}
                    onChange={(e) => setConfig({...config, capture_interval_ms: Number(e.target.value)})}
                    disabled={isRunning}
                    className="w-full accent-noir-500"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Step 3: Avvia */}
          <div>
            <Button 
              onClick={toggleOcr}
              size="default"
              className={`w-full h-11 text-sm font-medium shadow-lg transition-all ${isRunning ? 'bg-gradient-to-r from-red-500 to-rouge-500 hover:from-red-600 hover:to-rouge-600 shadow-red-500/25' : 'bg-gradient-to-r from-noir-600 to-noir-600 hover:from-noir-500 hover:to-noir-500 shadow-noir-500/25'}`}
            >
              {isRunning ? (
                <>
                  <Square className="h-4 w-4 mr-2" />
                  {t('ocrTranslator.stopCapture')}
                </>
              ) : (
                <>
                  <Play className="h-4 w-4 mr-2" />
                  {t('ocrTranslator.startTranslation')}
                </>
              )}
            </Button>
            <div className="flex items-center justify-between mt-2">
              <span className="text-2xs text-muted-foreground">
                {t('ocrTranslator.shortcut')}: <kbd className="px-1 py-0.5 rounded bg-muted text-2xs">{t('ocrTranslatorPage.ctrlshiftt')}</kbd>
              </span>
              <Button 
                onClick={async () => {
                  try {
                    if (overlayOpen) {
                      await invoke('toggle_ocr_overlay', { show: false });
                      setOverlayOpen(false);
                      toast.success(t('ocrTranslator.overlayClosed'));
                    } else {
                      await openOverlay(config);
                      toast.success(t('ocrTranslator.overlayOpened'));
                    }
                  } catch (e: unknown) {
                    toast.error(`error overlay: ${e}`);
                  }
                }}
                variant="ghost"
                size="sm"
                className="h-7 text-xs text-noir-400 hover:bg-noir-500/10"
                disabled={!isRunning}
              >
                <Layers className="h-3 w-3 mr-1" />
                {t('ocrTranslator.overlay')}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* results */}
      {(isRunning || detectedTexts.length > 0) && (
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <Monitor className="h-4 w-4 text-noir-400" />
                <span className="font-medium">{t('ocrTranslator.detectedTexts')}</span>
                {isTranslating && <Loader2 className="h-4 w-4 animate-spin text-noir-400" />}
              </div>
              <div className="flex items-center gap-3 text-sm">
                <span className="text-muted-foreground">{detectedTexts.length} {t('ocrTranslator.detected')}</span>
                <span className="text-green-500">{detectedTexts.filter(tx => tx.translated).length} {t('ocrTranslator.translated')}</span>
              </div>
            </div>
            
            {translationError && (
              <div className="mb-4 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-sm text-red-400">
                {translationError}
              </div>
            )}
            
            <ScrollArea className="h-[300px]">
              {detectedTexts.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full py-12 text-muted-foreground">
                  <Scan className="h-10 w-10 mb-3 animate-pulse opacity-30" />
                  <p className="text-sm">{t('ocrTranslator.waitingForText')}</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {detectedTexts.map((text, i) => (
                    <div key={i} className="p-3 rounded-lg border bg-card/50 hover:bg-muted/30 transition-colors">
                      <p className="text-sm text-muted-foreground">{text.text}</p>
                      {text.translated && (
                        <p className="text-sm text-green-400 mt-1 flex items-center gap-1">
                          <ArrowRight className="h-3 w-3" />
                          {text.translated}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </ScrollArea>
          </CardContent>
        </Card>
      )}
      </>)}

      {/* Info */}
      <p className="text-center text-2xs text-muted-foreground">
        💡 {t('ocrTranslator.footerInfo')} • {t(OCR_PROVIDER_LABEL_KEYS[ocrProvider])}
      </p>
    </div>
  );
}




