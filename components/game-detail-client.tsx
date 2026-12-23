
'use client';

import { useState, useEffect, useRef, useCallback } from 'react';

import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { invoke } from '@/lib/tauri-api';
import { PreflightError } from '@/lib/string-it/preflight';
import { fetchTranslationPlan, findMethod, methodAfterRuntime, ocrTranslatorHref, resolveEngine, type MethodId, type TranslationPlan } from '@/lib/string-it/plan';
import { StringItPlan, skipReasonKey } from '@/components/game-detail/string-it-plan';

import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import {
  Gamepad2, Settings, Search, Play, Loader2, Database,
  ArrowLeft, Languages, Sparkles, Image as ImageIcon, Cpu, Globe, Clock, Brain, ChevronDown, Film, Wrench, ShieldCheck
} from 'lucide-react';
import { matchWhitelist, type PublisherWhitelist } from '@/lib/social/publisher-whitelist';
import publisherWhitelistData from '@/data/publisher-whitelist.json';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { LanguageFlags, getCountryCode } from '@/components/ui/language-flags';
import { mergeGameLanguages, hasTargetLanguage, parseStoreLanguages, resolveLanguagePresence } from '@/components/game-detail/target-language';
import { LanguageSourceLeds } from '@/components/game-detail/language-source-leds';
import { ollamaArgs } from '@/lib/ai/ollama-endpoint';
import { activityHistory } from '@/lib/activity-history';
import { useTranslation } from '@/lib/i18n';
import { useProgress } from '@/components/progress/progress-provider';
import { CoverPicker } from '@/components/cover-picker';
import { HltbStats } from '@/components/hltb-stats';
import { toast } from 'sonner';
import { GspackExportDialog, GspackImportDialog } from '@/components/gspack-dialog';

// AudioPatcher import removed — not currently used
import { GameMakerTranslator } from '@/components/gamemaker-translator';
import { clientLogger } from '@/lib/client-logger';
import { translateWithFallback, translateWithFallbackBatched, getChainFailureSince } from '@/lib/ai/ai-translate-direct';
import { unityStaticExecutor, unrealLanguageTableExecutor } from '@/lib/string-it/executors/static-tables';
import { outcomeReason } from '@/lib/string-it/executors/types';
import { ENGINE_PAGE_ROUTES, engineMatches } from '@/lib/string-it/route';
import type { DisplayHint } from '@/lib/string-it/display-hint';
import type { SamplePair } from '@/lib/string-it/sample';
import { appendEntry, linkAction, loadLatestRunResult, loadRunResult, recordingToast, saveRunResult, summarizePlan, type RunCounts, type RunResult } from '@/lib/string-it/run-log';
import { StringItResultPanel } from '@/components/game-detail/string-it-result-panel';
import { snapshotGameFolder } from '@/lib/string-it/restore';
import { projectService } from '@/lib/services/translation-projects';
import { gamePathKey } from '@/lib/game-path';
import { hendrixExecutor, hendrixLanguageName } from '@/lib/string-it/executors/hendrix';
import { godotExecutor } from '@/lib/string-it/executors/godot';
import { renpyExecutor } from '@/lib/string-it/executors/renpy';
import { danganronpaExecutor } from '@/lib/string-it/executors/danganronpa';
import { xunityExecutor } from '@/lib/string-it/executors/xunity';
import { tyranoExecutor } from '@/lib/string-it/executors/tyrano';
import { visionaireExecutor } from '@/lib/string-it/executors/visionaire';
import { requestDanganronpaStop } from '@/lib/danganronpa-translate';
import { BackendPicker } from '@/components/translation/backend-picker';
import { ChainPresetPicker } from '@/components/translation/chain-preset-picker';
import { getChainPreset, setChainPreset, type ChainPreset } from '@/lib/translation/chain-presets';
import { getTranslationBackend, getGlobalTranslationBackend, setTranslationBackend, migrateLegacyBackendChoice, BACKEND_ENGINES, type BackendEngine, type TranslationBackend } from '@/lib/translation-backend';
import { runRpgmakerTranslation } from '@/lib/rpgmaker-translate';
import { startHeroTracking } from '@/lib/hero-job-tracking';
import { withRunPresence, reportRunProgress } from '@/lib/run-presence';
import { loadDescription, saveDescription, pauseDescriptions, descriptionsPaused } from '@/lib/description-cache';
import {
  reportCompatStep, newCompatRunId, compatGameKey, setPendingBootCheck,
  classifyCompatError, maybeOfferCompatOptIn, type CompatGameRef,
} from '@/lib/compat-telemetry';
import { reportCrash } from '@/lib/crash-reporter';
import { decidePatchOutcome, type PatchOutcome } from '@/lib/translation/patch-outcome';
import {
  planRuntimeFallback,
  buildRunReport,
  summarizeRunReport,
  runReportWroteToGame,
  runtimeStepFor,
  type RunReport,
  type FallbackCause,
} from '@/lib/translation/runtime-fallback';
import { TARGET_LANGUAGES as CANONICAL_TARGET_LANGUAGES } from '@/lib/translation/target-languages';
import { LANG_TO_CODE } from '@/lib/translation/language-mappings';
import { useWarmIndex } from '@/hooks/use-warm-index';
import {
  ScreenshotGallery,
  ScreenshotLightbox,
  AutoTranslateStepper,
  CommunityTranslationsBanner,
  GameUpdateBanner,
  GameToolsPanel,
  UnrealLocalizationPanel,
  UnityAssetsPanel,
  CompatCard,
  FontCheckCard,
  GmGlyphCard,
} from '@/components/game-detail';

// Game interface based on mock data structure
interface Game {
  id: string;
  title: string;
  description: string;
  coverUrl?: string;
  platform: string;
  storeId?: string | number;
  engine?: string;
  installPath?: string;
  executablePath?: string;
  isInstalled?: boolean;
  is_installed?: boolean; // Alternative naming
  detectedFiles?: string[];
  lastScanned?: Date | string;
  createdAt?: Date;
  updatedAt?: Date;
  appid?: number;
  name?: string;
  shortDescription?: string;
  headerImage?: string;
  headerUrl?: string; // Alternative naming
  heroUrl?: string;
  coverImage?: string; // Alternative naming
  screenshots?: { id?: number; path_thumbnail: string; path_full: string }[];
  movies?: string[];
  metacritic?: { score: number; url?: string } | null;
  achievements?: { total: number; highlighted?: { name: string; path: string }[] } | null;
  background?: string;
  website?: string;
  legalNotice?: string;
  legal_notice?: string; // Alternative naming
  recommendations?: number | { total: number } | null;
  developers?: string[];
  publishers?: string[];
  releaseDate?: string | { coming_soon: boolean; date: string };
  release_date?: string | { coming_soon: boolean; date: string } | null; // Alternative naming
  genres?: (string | {id?: string; description: string})[];
  categories?: string[];
  supportedLanguages?: string;
  supported_languages?: string; // Alternative naming
  pcRequirements?: { minimum?: string; recommended?: string } | null;
  pc_requirements?: { minimum?: string; recommended?: string } | null; // Alternative naming
  isFree?: boolean;
  is_free?: boolean; // Alternative naming
  dlc?: number[] | null;
  executableName?: string;
  install_dir?: string; // Alternative naming
  source?: string;
  detailedDescription?: string;
  aboutGame?: string;
  playtime_forever?: number;
}

/** Riferimento cross-utente del gioco per la telemetria di compatibilità. */
function compatRefFor(game: Game): CompatGameRef {
  const name = game.title || game.name || 'Unknown Game';
  return {
    key: compatGameKey(game.appid ?? game.id, name),
    appId: typeof game.appid === 'number' && game.appid > 0 ? game.appid : null,
    name,
    store: typeof game.source === 'string' ? game.source : null,
  };
}

/** Separatore fra le stringhe concatenate in una sola richiesta di traduzione. */
/** Le lingue che lo store dichiara per il gioco, senza tag HTML né asterischi. */
function storeLanguages(game: Game | null | undefined): string[] {
  return parseStoreLanguages(game?.supported_languages) ?? [];
}

const SEP_TRADUZIONE = '\n||||\n';

/**
 * Traduce un gruppo di stringhe in una sola chiamata, dimezzando il gruppo e
 * ritentando quando la richiesta è troppo grande.
 *
 * `translate_text_simple` è una **GET**: il testo viaggia nella query string,
 * quindi il limite è sulla LUNGHEZZA COMPLESSIVA, non sul numero di stringhe.
 * Con dialoghi lunghi un batch da 15 sfonda il limite e il server risponde 414.
 * Prima il backend si limitava a dire «batch troppo grande, riducilo» e nessuno
 * riduceva niente: l'intero gruppo finiva fra i falliti.
 *
 * Ritorna un array **della stessa lunghezza dell'input**, con `null` dove la
 * traduzione non è arrivata. Il `null` è deliberato: restituire l'originale
 * renderebbe di nuovo un fallimento indistinguibile da un successo, ed è
 * esattamente il difetto che ha prodotto un .pak di 811 stringhe inglesi
 * annunciato come «Patch installata».
 */
async function traduciConSplit(testi: string[], lang: string): Promise<(string | null)[]> {
  if (testi.length === 0) return [];
  try {
    const res = await invoke<{ translated_text?: string }>('translate_text_simple', {
      text: testi.join(SEP_TRADUZIONE),
      targetLang: lang,
    });
    const parts = res?.translated_text ? res.translated_text.split(SEP_TRADUZIONE) : [];
    // Meno pezzi del previsto = il servizio ha troncato: trattalo come "troppo
    // grande" e lascia che il ramo di sotto dimezzi, invece di buttare via metà
    // gruppo silenziosamente.
    if (parts.length < testi.length && testi.length > 1) {
      throw new Error(`risposta incompleta: ${parts.length}/${testi.length} pezzi`);
    }
    return testi.map((_, i) => parts[i]?.trim() || null);
  } catch (err) {
    const msg = String(err);
    const troppoGrande = msg.includes('414') || /too long|incompleta/i.test(msg);
    if (troppoGrande && testi.length > 1) {
      const meta = Math.ceil(testi.length / 2);
      const a = await traduciConSplit(testi.slice(0, meta), lang);
      const b = await traduciConSplit(testi.slice(meta), lang);
      return [...a, ...b];
    }
    clientLogger.error(`[traduzione] gruppo di ${testi.length} non tradotto:`, msg);
    return testi.map(() => null);
  }
}

/**
 * Motori che String it! non traduce da solo ma che hanno una pagina dedicata.
 * Come per Godot, String it! li instrada lì con un messaggio onesto: prima
 * passavano dal workflow generico, che su questi motori finiva quasi sempre
 * con «nessuna stringa è entrata nel gioco».
 * `engine` e `tool` sono nomi propri: entrano nei testi tradotti come {engine}/{tool}.
 */

export default function GameDetailPage() {
  const { t, language } = useTranslation();
  const progress = useProgress();
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  
  // Read gameId from path params (dev) or query params (Tauri static export)
  const [gameId, setGameId] = useState<string>(() => {
    const pathId = params.id as string;
    if (pathId) return pathId;
    if (typeof window !== 'undefined') {
      return new URLSearchParams(window.location.search).get('id') || '';
    }
    return '';
  });

  // Sync gameId when searchParams change (client-side navigation)
  useEffect(() => {
    const newId = searchParams.get('id') || (params.id as string) || '';
    if (newId && newId !== gameId) {
      setGameId(newId);
      setGame(null);
      setIsLoading(true);
      setImageError(false);
      gameDataLoadedRef.current = null; // allow re-fetch
    }
  }, [searchParams, params.id]);

  const [game, setGame] = useState<Game | null>(null);
  const [_translations, setTranslations] = useState<{id: string; gameId: string; filePath: string; status: string; confidence: number; timestamp: string}[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);
  const [dlcGames, setDlcGames] = useState<Record<string, unknown>[]>([]);
  const [_steamDetails, setSteamDetails] = useState<unknown>(null);
  const [imageError, setImageError] = useState(false);

  const [isInstallingPatch, setIsInstallingPatch] = useState(false);
  const [patchStatus, setPatchStatus] = useState<{success: boolean, message: string} | null>(null);
  // Piano di String it: metodi ordinati + anti-cheat, calcolato da Rust.
  const [translationPlan, setTranslationPlan] = useState<TranslationPlan | null>(null);
  // Lo stesso piano per una corsa di String it già partita: la corsa vede lo
  // stato del render in cui è nata, quindi un piano arrivato dopo lo legge qui.
  const translationPlanRef = useRef<TranslationPlan | null>(null);
  // Quando è partito l'ultimo String it: i fallimenti AI precedenti non lo riguardano.
  const autoTranslateStartedAtRef = useRef(0);
  const storePlan = (plan: TranslationPlan | null) => {
    translationPlanRef.current = plan;
    setTranslationPlan(plan);
  };
  const [engineInfo, setEngineInfo] = useState<{
    engine: string;
    can_patch: boolean;
    patch_tool: string | null;
    patch_description: string | null;
    source?: string | null;
    tips?: string[] | null;
  } | null>(null);
  const [isDetectingEngine, setIsDetectingEngine] = useState(false);
  
  // Editor traduzioni XUnity
  const [_translationSearch, _setTranslationSearch] = useState('');

  // Lightbox screenshot (indice per navigazione)
  const [selectedScreenshotIndex, setSelectedScreenshotIndex] = useState<number | null>(null);

  // GsPack export/import dialogs
  const [showGspackExport, setShowGspackExport] = useState(false);
  const [showGspackImport, setShowGspackImport] = useState(false);

  // Descrizione tradotta in italiano
  const [translatedDescription, setTranslatedDescription] = useState<string | null>(null);

  // HowLongToBeat
  const [_hltbData, setHltbData] = useState<{found: boolean; main?: number; main_extra?: number; completionist?: number; url?: string} | null>(null);
  const [_isLoadingHltb, setIsLoadingHltb] = useState(false);
  
  // SteamGridDB fallback image
  const [fallbackImage, setFallbackImage] = useState<string | null>(null);
  const [isCoverPickerOpen, setIsCoverPickerOpen] = useState(false);

  // FMV detection (rileva automaticamente se il gioco contiene file video FMV)
  const [fmvInfo, setFmvInfo] = useState<{ isFmvGame: boolean; totalFiles: number; totalSizeMB: number; formats: string[] } | null>(null);

  // Lingue rilevate dai file di localizzazione del gioco (offline, qualsiasi store/engine).
  const [detectedLanguages, setDetectedLanguages] = useState<string[]>([]);

  // ═══ TARGET LANGUAGE (lingua traduzione, indipendente dalla lingua UI) ═══
  const TARGET_LANGUAGES = CANONICAL_TARGET_LANGUAGES.map(l => ({
    code: l.code,
    label: l.name,
    flag: l.flag,
  }));
  const [targetLang, setTargetLang] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('gs_target_lang') || language || 'it';
    }
    return language || 'it';
  });
  // Strumenti avanzati: chiusi di default. String it! basta per il caso normale.
  const [showAdvancedTools, setShowAdvancedTools] = useState(false);
  const [showLangPicker, setShowLangPicker] = useState(false);
  const langPickerRef = useRef<HTMLDivElement>(null);
  // Onboarding "primo gioco": all'arrivo da ?firstGame=1 evidenzia e porta in vista
  // il CTA "String it!" per accorciare il time-to-wow (highlight guidato, non avvio auto).
  const stringItBtnRef = useRef<HTMLButtonElement>(null);
  const stringItRef = useRef<(() => void) | null>(null);
  const [pendingStringIt, setPendingStringIt] = useState(false);
  // Esito dell'ultima corsa di String it (pannello persistente sotto il bottone).
  const [lastRun, setLastRun] = useState<RunResult | null>(null);
  useEffect(() => {
    setLastRun(gameId ? loadRunResult(gameId) : null);
    if (!gameId) return;
    let alive = true;
    // Il referto su disco sopravvive al ripristino e ai dati del browser cancellati.
    // Si applica solo se nel frattempo non è partita una corsa più recente.
    loadLatestRunResult(gameId).then(run => {
      if (alive && run) setLastRun(prev => (prev && prev.startedAt > run.startedAt ? prev : run));
    });
    return () => { alive = false; };
  }, [gameId]);
  const [highlightStringIt, setHighlightStringIt] = useState(false);
  const firstGameHandledRef = useRef(false);

  // Gate anti-pirateria: conferma una-tantum di possedere una copia legale del
  // gioco, richiesta prima della PRIMA traduzione. Persistita in localStorage.
  const [legalGateOpen, setLegalGateOpen] = useState(false);
  // Avviso «il gioco ha già questa lingua»: aperto da handleStringIt, e
  // superato una volta sola dal suo pulsante «Traduci comunque».
  const [langPresentGateOpen, setLangPresentGateOpen] = useState(false);
  const langPresentAckRef = useRef(false);
  const isLegalCopyAcked = () => {
    try {
      return localStorage.getItem('gamestringer_legal_copy_ack') === '1';
    } catch {
      return false;
    }
  };

  // Onboarding: quando si arriva dal flusso "primo gioco" (?firstGame=1), evidenzia
  // e porta in vista il pulsante "String it!". Guidato, non avvia da solo la traduzione.
  useEffect(() => {
    if (firstGameHandledRef.current) return;
    if (searchParams.get('firstGame') !== '1') return;
    if (!game || !game.isInstalled) return; // aspetta che il gioco sia caricato
    firstGameHandledRef.current = true;
    setHighlightStringIt(true);
    const scrollT = setTimeout(() => {
      stringItBtnRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 300);
    const clearT = setTimeout(() => setHighlightStringIt(false), 6000);
    // Ripulisce il parametro così un refresh non ri-attiva l'evidenza (senza navigazione).
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('firstGame');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    } catch { /* no-op */ }
    return () => { clearTimeout(scrollT); clearTimeout(clearT); };
  }, [game, searchParams]);

  // Arrivo da "String it!" premuto nella libreria (?stringit=1): l'utente ha già
  // cliccato String it, quindi qui lo si AVVIA davvero (prima si limitava a far
  // pulsare il bottone e serviva un secondo clic). Il flusso passa comunque dai
  // suoi gate (copia legale, lingua già presente, P.T.): sono la risposta al clic.
  useEffect(() => {
    if (firstGameHandledRef.current) return;
    if (searchParams.get('stringit') !== '1') return;
    if (!game) return;
    firstGameHandledRef.current = true;
    setHighlightStringIt(true);
    setPendingStringIt(true);
    const scrollT = setTimeout(() => {
      stringItBtnRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 300);
    const clearT = setTimeout(() => setHighlightStringIt(false), 6000);
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('stringit');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    } catch { /* no-op */ }
    return () => { clearTimeout(scrollT); clearTimeout(clearT); };
  }, [game, searchParams]);

  // ═══ Pre-indicizzazione semantica del gioco aperto ═══
  const { run: runWarmIndex, indexing: warmIndexing, progress: warmProgress } = useWarmIndex();
  const runGameWarmIndex = useCallback(async () => {
    const gameKey = game?.id || (game?.appid ? String(game.appid) : null) || gameId;
    // detect_languages_from_files restituisce NOMI inglesi ("English", "Czech"),
    // ordinati alfabeticamente: vanno ricondotti a codici ISO. Se il gioco ha
    // l'inglese si parte da li' (sorgente quasi sempre corretta), altrimenti si
    // prende la prima lingua rilevata che sappiamo mappare.
    const sourceLang = detectedLanguages.includes('English')
      ? 'en'
      : (detectedLanguages.map(n => LANG_TO_CODE[n]).find(Boolean) ?? 'en');
    const res = await runWarmIndex({ sourceLang, targetLang, gameId: gameKey });

    if (!res.ok) {
      toast.error(t('semanticIndex.unavailable'));
      return;
    }
    if (res.empty) {
      toast.info(t('semanticIndex.emptyTm'));
      return;
    }
    const glPart = res.glTotal > 0 ? ` · ${t('semanticIndex.glossaryLabel')}: ${res.glIndexed}/${res.glTotal}` : '';
    const lorePart = (res.loreTotal > 0 || res.loreIndexed > 0)
      ? ` · ${t('semanticIndex.loreLabel')}: ${res.loreIndexed}/${res.loreTotal}`
      : '';
    toast.success(
      `${t('semanticIndex.doneLabel')}: ${res.tmIndexed}/${res.tmTotal} ${t('semanticIndex.vectors')}${glPart}${lorePart}`
    );
  }, [runWarmIndex, game, gameId, detectedLanguages, targetLang, t]);
  const currentFlag = TARGET_LANGUAGES.find(l => l.code === targetLang) || TARGET_LANGUAGES[0];

  // Persist targetLang
  useEffect(() => {
    localStorage.setItem('gs_target_lang', targetLang);
  }, [targetLang]);

  // Close lang picker on click outside
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (langPickerRef.current && !langPickerRef.current.contains(e.target as Node)) {
        setShowLangPicker(false);
      }
    };
    if (showLangPicker) document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showLangPicker]);

  // Auto-Translate one-click flow
  const [autoTranslateActive, setAutoTranslateActive] = useState(false);
  // "busy" = una traduzione è in corso (feedback pulsante + guard anti-doppio-click su TUTTI i motori).
  // "active" = mostra il pannello stepper (Ren'Py + path generico). Separati per non mostrare pannelli vuoti.
  const [autoTranslateBusy, setAutoTranslateBusy] = useState(false);
  const [autoTranslateProgress, setAutoTranslateProgress] = useState<string>('');
  const [_autoTranslateStep, setAutoTranslateStep] = useState(0);
  const [autoTranslateSteps, setAutoTranslateSteps] = useState<{label: string, status: 'pending' | 'running' | 'done' | 'error' | 'skipped', detail?: string}[]>([]);
  const [autoTranslateError, setAutoTranslateError] = useState<string | null>(null);
  const [autoTranslateResult, setAutoTranslateResult] = useState<{
    successRate: number;
    duration: number;
    deliverables: number;
    errors: number;
    engine: string;
    targetLang: string;
    stringsTranslated: number;
    stringsTotal: number;
    /**
     * Verifica dell'EFFETTO (post-translation-truth): il gioco è stato
     * cambiato davvero? La prova è il contatore del patcher (`stringsWritten`),
     * non l'esistenza dei file — vedi la correzione del 29/07/2026 nel punto
     * in cui questo oggetto viene costruito. Il verde si dichiara solo se
     * verified > 0; altrimenti il wizard mostra un avviso.
     */
    verification?: {
      checked: number;      // deliverable che pretendono di aver cambiato il gioco
      verified: number;     // quanti reggono alla controprova
      missing: string[];    // percorsi dichiarati ma assenti
      verifiedNames: string[]; // nomi confermati (da mostrare all'utente)
      stringsWritten: number;  // stringhe realmente scritte nei file del gioco
      stringsTotal?: number;   // stringhe trovate, quando il percorso le misura
      runtimeOnly: boolean;    // traduzione a runtime (BepInEx): niente da scrivere
    };
    /** Stringhe non scritte, per causa, quando il percorso le conta (UI-01). */
    byCause?: RunCounts['byCause'];
  } | null>(null);

  // Pre-computed translation strategy (populated on page load)
  const [translationStrategy, setTranslationStrategy] = useState<{
    engine: string;
    method: 'unity' | 'unreal' | 'gamemaker' | 'visionaire' | 'tyranoscript' | 'rpgmaker' | 'wolfrpg' | 'renpy' | 'godot' | 'hendrix' | 'generic';
    detail: string;
    fileCount: number;
    stringCount: number;
    ready: boolean;
  } | null>(null);
  const strategyComputedRef = useRef<string | null>(null);

  // Motore AI per la pipeline Ren'Py: cloud (chiavi API delle Impostazioni)
  // oppure Ollama locale. Fino all'08/08/2026 questa scelta esisteva SOLO come
  // chiave localStorage senza UI, e infatti la run notturna su Scarlet Hollow è
  // finita sul locale mentre credevamo di usare il cloud. Si legge dopo il
  // mount (localStorage non esiste in SSR) e si passa SEMPRE esplicita a
  // runRenpyTranslation, così il pulsante e il codice non possono divergere.
  const [renpyBackend, setRenpyBackend] = useState<TranslationBackend>('ollama');
  useEffect(() => { setRenpyBackend(getTranslationBackend('renpy')); }, []);
  const changeRenpyBackend = (v: TranslationBackend) => {
    setRenpyBackend(v);
    setTranslationBackend('renpy', v);
  };

  // Stessa cosa per Danganronpa: il ramo cloud c'è dal 10/08 e senza pulsante
  // sarebbe nato già irraggiungibile, cioè ripetendo esattamente l'errore che
  // il commento qui sopra descrive. Su DR1 la scelta pesa più che altrove:
  // sono 47.999 stringhe, quindi «gratis ma lento» contro «a pagamento ma
  // scritto in italiano vero» è una decisione che deve prendere l'utente.
  const [dr1Backend, setDr1Backend] = useState<TranslationBackend>('ollama');
  useEffect(() => { setDr1Backend(getTranslationBackend('danganronpa')); }, []);
  const changeDr1Backend = (v: TranslationBackend) => {
    setDr1Backend(v);
    setTranslationBackend('danganronpa', v);
  };

  // Preset costo/qualità: la scelta gemella di BackendPicker, e con lo stesso
  // difetto risolto lo stesso modo. I dieci preset esistono dal 2026 e la
  // pipeline li usa davvero, ma l'unico selettore vivo stava in /binary-patcher
  // — pagina fuori da ogni menu, raggiungibile solo dopo una scansione fallita.
  // Il default resta `balanced`, che si descrive da sé come «miglior rapporto
  // qualità/prezzo»: chi non tocca niente ottiene quello che otteneva prima.
  const [chainPreset, setChainPresetChoice] = useState<ChainPreset>('balanced');
  useEffect(() => { setChainPresetChoice(getChainPreset()); }, []);
  const changeChainPreset = (v: ChainPreset) => {
    setChainPresetChoice(v);
    setChainPreset(v); // persiste su localStorage e azzera i blocchi provider
  };

  // Visionaire e Tyrano: il ramo cloud c'era dal 07/08, ma il backend veniva
  // DEDOTTO («c'è una API key? allora cloud»). Avere una chiave non significa
  // volerla spendere su questo gioco, e non c'era modo di forzare il locale.
  // Ora leggono la scelta come tutti gli altri.
  const [visBackendChoice, setVisBackendChoice] = useState<TranslationBackend>('ollama');
  const [tyBackendChoice, setTyBackendChoice] = useState<TranslationBackend>('ollama');
  // Hendrix e RPG Maker: gli ultimi due senza picker (15/08). RPG Maker aveva
  // il ramo cloud dal 14/08 ma onorava solo il default globale; Hendrix
  // ignorava la scelta del tutto.
  const [hxBackendChoice, setHxBackendChoice] = useState<TranslationBackend>('ollama');
  const [rpgBackendChoice, setRpgBackendChoice] = useState<TranslationBackend>('ollama');
  useEffect(() => {
    // prima la migrazione una-tantum (chi aveva una API key otteneva il cloud
    // per deduzione: quella deduzione diventa una scelta scritta), poi si legge
    migrateLegacyBackendChoice();
    setVisBackendChoice(getTranslationBackend('visionaire'));
    setTyBackendChoice(getTranslationBackend('tyrano'));
    setHxBackendChoice(getTranslationBackend('hendrix'));
    setRpgBackendChoice(getTranslationBackend('rpgmaker'));
  }, []);
  const changeVisBackend = (v: TranslationBackend) => {
    setVisBackendChoice(v);
    setTranslationBackend('visionaire', v);
  };
  const changeTyBackend = (v: TranslationBackend) => {
    setTyBackendChoice(v);
    setTranslationBackend('tyrano', v);
  };
  const changeHxBackend = (v: TranslationBackend) => {
    setHxBackendChoice(v);
    setTranslationBackend('hendrix', v);
  };
  const changeRpgBackend = (v: TranslationBackend) => {
    setRpgBackendChoice(v);
    setTranslationBackend('rpgmaker', v);
  };

  // Lotto di prova: traduce poche stringhe ma genera comunque i file tl/, così
  // si VEDE il risultato in gioco prima di impegnare un copione intero (su
  // Scarlet Hollow: 83.489 stringhe, ~4M token). Volutamente NON persistito —
  // se restasse acceso tra un avvio e l'altro, qualcuno crederebbe di aver
  // tradotto tutto il gioco avendone tradotto duecento righe.
  const RENPY_TEST_BATCH_SIZE = 200;
  const [renpyTestBatch, setRenpyTestBatch] = useState(false);

  // STOP Ren'Py: nessuno stato locale e nessun pulsante in pagina. La
  // richiesta va a `requestRenpyStop` (chiave stabile sul path) e il pulsante
  // è l'Annulla del widget di progresso GLOBALE, passato via startHeroTracking
  // — vedi il commento in hero-job-tracking.ts. Un pulsante di pagina sparisce
  // quando l'utente torna in libreria, mentre la run continua a spendere:
  // esattamente il difetto che aveva la prima versione di questo Stop.
  const stopRenpyRun = () => {
    // Si rilegge il path QUI, al momento del click: il narrowing di `game`
    // non entra nelle closure (stessa nota dell'onCancel di Visionaire).
    const p = game?.installPath;
    if (!p) return;
    import('@/lib/renpy-translate')
      .then(m => m.requestRenpyStop(p))
      .then(() => toast.info(t('translationBackend.stopping')))
      .catch(() => {});
  };

  // Migliora con AI — traduce le stringhe catturate da XUnity con Ollama
  const [isAiUpgrading, setIsAiUpgrading] = useState(false);
  const [aiUpgradeProgress, setAiUpgradeProgress] = useState<{current: number, total: number} | null>(null);

  // UABEA — Unity Assets panel
  const [uabeaStatus, setUabeaStatus] = useState<{installed: boolean; path?: string} | null>(null);
  const [assetsFiles, setAssetsFiles] = useState<{file_name: string; path: string; size_bytes: number}[]>([]);
  const [isDownloadingUabea, setIsDownloadingUabea] = useState(false);
  const [showAssetsPanel, setShowAssetsPanel] = useState(false);

  // Game Update Tracker
  const [updateStatus, setUpdateStatus] = useState<{
    current_build_id: string;
    known_build_id: string;
    update_detected: boolean;
    patch_intact: boolean;
    patch_type: string;
    patch_details: string[];
    message: string;
  } | null>(null);
  const [isDismissingUpdate, setIsDismissingUpdate] = useState(false);
  const [isUntrackingGame, setIsUntrackingGame] = useState(false);
  
  // P.T. confirmation dialog
  
  // Ref guards per StrictMode — traccia quale gameId è stato caricato
  const gameDataLoadedRef = useRef<string | null>(null);
  const sideEffectsRunRef = useRef<string | null>(null);

  // Unreal Engine Patcher
  const [_unrealPatchStatus, setUnrealPatchStatus] = useState<{
    installed: boolean;
    version: string;
    target_language: string;
    translations_count: number;
    last_used: string | null;
  } | null>(null);

  // Client-side engine detection fallback (nome gioco → engine)
  const detectEngineByName = (name: string): string | null => {
    const n = name.toLowerCase();
    const db: [string[], string][] = [
      // FromSoftware (prima per evitare falsi positivi)
      [['elden ring','dark souls','sekiro','bloodborne','armored core vi','armored core 6',"demon's souls"], 'FromSoftware Engine'],
      [['nier automata','nier replicant','bayonetta','metal gear rising','astral chain','vanquish'], 'Platinum Engine'],
      [['grand theft auto','gta v','gta iv','red dead redemption','max payne 3'], 'RAGE Engine'],
      [['call of duty','warzone','modern warfare','black ops','vanguard'], 'IW Engine'],
      [['hitman','world of assassination'], 'Glacier Engine'],
      [['dying light','dead island','call of juarez'], 'C-Engine (Techland)'],
      [['final fantasy xv','forspoken'], 'Luminous Engine'],
      [['dishonored 2','deathloop'], 'Void Engine'],
      [['resident evil village','resident evil 4 remake','resident evil 2 remake','devil may cry 5','monster hunter rise','monster hunter wilds','street fighter 6'], 'RE Engine'],
      [['resident evil 5','resident evil 6',"dragon's dogma",'monster hunter world','devil may cry 4'], 'MT Framework'],
      [["assassin's creed",'watch dogs','for honor','prince of persia'], 'Anvil Engine'],
      [['horizon zero dawn','horizon forbidden west','death stranding'], 'Decima'],
      [['metal gear solid v','pro evolution soccer'], 'FOX Engine'],
      [['the division','mario + rabbids','star wars outlaws'], 'Snowdrop'],
      // Grandi engine
      [['hollow knight','cuphead','subnautica','valheim','among us','fall guys','phasmophobia','lethal company','rimworld','slay the spire','cult of the lamb','vampire survivors','beat saber','escape from tarkov','cities skylines','kerbal space program','ori and','7 days to die','outer wilds','inscryption','balatro','ultrakill','ghostrunner','dredge','dave the diver','tarkov','genshin impact','dead cells','enter the gungeon','risk of rain','spiritfarer','tunic','unpacking'], 'Unity'],
      [['fortnite','borderlands','bioshock','rocket league','dead by daylight','ark survival','pubg','deep rock galactic','hogwarts legacy','black myth wukong','lies of p','satisfactory','stray','sifu','valorant','ready or not','the finals','palworld','tekken','guilty gear strive','final fantasy vii remake','tales of arise','kingdom hearts 3','outlast','sons of the forest'], 'Unreal Engine'],
      [['half-life: alyx','dota 2','counter-strike 2','deadlock'], 'Source 2'],
      [['half-life 2','counter-strike','portal','team fortress 2','left 4 dead',"garry's mod",'the stanley parable','apex legends'], 'Source Engine'],
      [['fallout 4','fallout 76','skyrim','starfield'], 'Creation Engine'],
      [['battlefield','need for speed','fifa','ea sports fc','star wars battlefront','dead space remake','dragon age'], 'Frostbite'],
      [['crysis','hunt showdown','kingdom come deliverance','star citizen'], 'CryEngine'],
      [['cyberpunk 2077','witcher 3'], 'REDengine'],
      [['doom','quake','wolfenstein','evil within'], 'id Tech'],
      [['celeste','stardew valley','terraria','hades','bastion','transistor','fez'], 'MonoGame/FNA'],
      [['undertale','deltarune','hyper light drifter','hotline miami','katana zero','decarnation'], 'GameMaker'],
      [['omori','to the moon','oneshot','corpse party','yume nikki','lisa the painful'], 'RPG Maker'],
      [['doki doki literature club','ddlc','va-11 hall-a','katawa shoujo'], "Ren'Py"],
      [['cassette beasts','brotato','dome keeper'], 'Godot'],
      [['metro exodus','metro last light','metro 2033'], '4A Engine'],
    ];
    for (const [names, engine] of db) {
      if (names.some(g => n.includes(g))) return engine;
    }
    return null;
  };

  // ⚠️ Per mostrare il selettore Locale/Online di Danganronpa NON si può usare
  //    `translationStrategy.method`: quell'union (r.422) non contempla
  //    'danganronpa'/'spike', quindi DR1 finisce su 'generic' e il pulsante
  //    non comparirebbe MAI — cioè il ramo cloud nascerebbe irraggiungibile,
  //    lo stesso difetto che stiamo chiudendo. Si usa lo STESSO criterio del
  //    dispatch in startAutoTranslate, che è l'unico che riconosce il motore.
  const isDanganronpa = /spike|danganronpa/.test(
    (game?.engine || engineInfo?.engine || (game ? detectEngineByName(game.name || game.title || '') : '') || '').toLowerCase()
  );

  // Il motore su cui decidono TUTTI i rami di String it: quello letto dai file
  // del gioco (piano) batte quello dedotto dal nome. Un solo punto, invece di
  // ricalcolarlo in ogni ramo.
  const currentEngine = (): string => resolveEngine(
    translationPlanRef.current,
    game?.engine || engineInfo?.engine || (game ? detectEngineByName(game.name || game.title || '') : '') || '',
  );

  // Piano di traduzione: si ricalcola quando cambia la cartella o il motore noto.
  const planPath = game?.installPath;
  const planHint = game?.engine || engineInfo?.engine || '';
  useEffect(() => {
    if (!planPath) { storePlan(null); return; }
    let cancelled = false;
    fetchTranslationPlan(planPath, planHint)
      .then(plan => { if (!cancelled) storePlan(plan); })
      .catch((e: unknown) => {
        clientLogger.warn('[StringIt] piano non disponibile:', String(e));
        if (!cancelled) storePlan(null);
      });
    return () => { cancelled = true; };
  }, [planPath, planHint]);

  // Rileva motore quando il gioco è caricato
  const detectEngine = async () => {
    if (!game) return;
    
    setIsDetectingEngine(true);
    try {
      const result = await invoke<{
        engine: string;
        can_patch: boolean;
        patch_tool: string | null;
        patch_description: string | null;
      }>('detect_engine_for_game', {
        gameName: game.name || game.title,
        installPath: game.installPath || null
      });
      setEngineInfo(result);
      // ⭐ «Unknown» è una STRINGA TRUTHY: salvandola in `game.engine`, ogni
      //    `game.engine || engineInfo?.engine || detectEngineByName(...)` si
      //    ferma su di essa e il fallback per nome non viene MAI provato.
      //    Un «non so» si propaga così come se fosse un motore riconosciuto —
      //    ed è metà del caso Scarlet Hollow (l'altra metà era la cache a 24h).
      //    Si scrive solo un esito VERO; un non-esito lascia il campo vuoto,
      //    che è la sua rappresentazione onesta.
      const engineNoto = result.engine && result.engine.trim() !== ''
        && result.engine.toLowerCase() !== 'unknown' ? result.engine : '';
      setGame(prev => prev ? { ...prev, engine: engineNoto } : null);
    } catch {
      // Fallback client-side: detection per nome
      const gameName = game.name || game.title;
      const fallbackEngine = detectEngineByName(gameName);
      if (fallbackEngine) {
        setEngineInfo({
          engine: fallbackEngine,
          can_patch: false,
          patch_tool: null,
          patch_description: null,
        });
        setGame(prev => prev ? { ...prev, engine: fallbackEngine } : null);
      }
    } finally {
      setIsDetectingEngine(false);
    }
  };

  // Rileva le lingue supportate dal gioco analizzandone i file di localizzazione.
  useEffect(() => {
    const path = game?.installPath;
    if (!path) { setDetectedLanguages([]); return; }
    let cancelled = false;
    (async () => {
      try {
        const langs = await invoke<string[]>('detect_languages_from_files', { gamePath: path });
        if (!cancelled) setDetectedLanguages(Array.isArray(langs) ? langs : []);
      } catch (e: unknown) {
        if (!cancelled) clientLogger.debug('[LangScan] rilevamento lingue da file fallito:', String(e));
      }
    })();
    return () => { cancelled = true; };
  }, [game?.installPath]);

  // Pre-compute translation strategy on page load (engine + files + method)
  const computeTranslationStrategy = async () => {
    if (!game?.installPath) return;
    const gameKey = game.id || game.appid?.toString() || gameId;
    if (strategyComputedRef.current === gameKey) return;
    strategyComputedRef.current = gameKey;

    const detectedEngine = game.engine || engineInfo?.engine || detectEngineByName(game.name || game.title || '') || '';
    const eng = detectedEngine.toLowerCase();

    try {
      if (eng.includes('hendrix')) {
        // Hendrix_Localization: RPG Maker MV/MZ con game_messages.csv (colonna lingua)
        try {
          const h = await invoke<{ languages?: string[]; unique_strings?: number; plugin_enabled?: boolean }>('detect_hendrix_game', { gamePath: game.installPath });
          setTranslationStrategy({
            engine: detectedEngine || 'Hendrix Localization',
            method: 'hendrix',
            detail: `game_messages.csv — ${h?.unique_strings ?? 0} stringhe uniche${h?.plugin_enabled ? '' : ' (plugin da abilitare)'}`,
            fileCount: 1,
            stringCount: h?.unique_strings || 0,
            ready: true,
          });
        } catch {
          setTranslationStrategy({ engine: detectedEngine || 'Hendrix Localization', method: 'hendrix', detail: 'Hendrix Localization rilevato', fileCount: 1, stringCount: 0, ready: true });
        }
      } else if (eng.includes('gamemaker') || eng.includes('game maker')) {
        // GameMaker: check for .jn files or data.win
        try {
          const gmInfo = await invoke<{has_language_files?: boolean; language_file_count?: number; translatable_strings?: number; is_yyc?: boolean; string_source?: string}>('gm_scan_data_win', { gamePath: game.installPath });
          setTranslationStrategy({
            engine: detectedEngine || 'GameMaker',
            method: 'gamemaker',
            // "coppie lang/*.json" per la fonte JSON (Deltarune-style), ".jn" per Undertale-style
            detail: gmInfo?.has_language_files
              ? `${gmInfo.language_file_count} ${gmInfo.string_source === 'language_json' ? 'coppie lang/*.json' : 'file .jn'} — ${gmInfo.translatable_strings} stringhe`
              : gmInfo?.is_yyc
                ? `YYC EXE — ${gmInfo.translatable_strings} stringhe`
                : `data.win — ${gmInfo.translatable_strings} stringhe`,
            fileCount: gmInfo?.language_file_count || 1,
            stringCount: gmInfo?.translatable_strings || 0,
            ready: true,
          });
        } catch {
          setTranslationStrategy({ engine: detectedEngine || 'GameMaker', method: 'gamemaker', detail: 'GameMaker rilevato', fileCount: 0, stringCount: 0, ready: true });
        }
      } else if (eng.includes('unity')) {
        // ⛔ PRIMA: detail hardcoded «BepInEx + XUnity AutoTranslator» per OGNI
        //    Unity, Mono o IL2CPP che fosse. Eppure `check_game_engine`
        //    (unity_patcher.rs:1196) calcola già `is_il2cpp` guardando
        //    GameAssembly.dll + i metadata, e compone perfino il messaggio
        //    giusto per i due casi: l'informazione nasceva in Rust, attraversava
        //    il confine Tauri e moriva sul filo, perché NESSUNO dei call-site la
        //    leggeva e questa pagina non chiamava affatto quel comando.
        //    Per l'utente la differenza è sostanziale: su Mono i testi si possono
        //    tradurre nei file, su IL2CPP sono dentro i binari e l'unica via è
        //    il runtime — sapere quale dei due si ha in mano cambia cosa aspettarsi.
        try {
          const uCheck = await invoke<{
            is_il2cpp: boolean; engine_name: string; has_bepinex: boolean; has_xunity: boolean;
          }>('check_game_engine', { gamePath: game.installPath });
          setTranslationStrategy({
            engine: uCheck.engine_name || detectedEngine,   // contiene già «(Mono)» o «(IL2CPP)»
            method: 'unity',
            detail: uCheck.is_il2cpp
              ? t('gameDetail.unityIl2cppDetail')
              : t('gameDetail.unityMonoDetail'),
            fileCount: 0, stringCount: 0, ready: true,
          });
        } catch {
          // il comando può fallire su percorsi non leggibili: si resta sul
          // messaggio generico, ma senza fingere di sapere quale runtime sia
          setTranslationStrategy({ engine: detectedEngine, method: 'unity', detail: t('gameDetail.unityUnknownRuntime'), fileCount: 0, stringCount: 0, ready: true });
        }
      } else if (eng.includes('unreal')) {
        try {
          const locStatus = await invoke<{has_gs_pak?: boolean; translated_entries?: number; has_locres?: boolean; locres_count?: number; total_entries?: number}>('get_unreal_localization_status', { gamePath: game.installPath });
          setTranslationStrategy({
            engine: detectedEngine,
            method: 'unreal',
            // `has_locres` è vero appena esiste una cartella Paks/, contenuto
            // ignoto: prometteva «traduzione AI disponibile» mentre due righe
            // sotto il pannello diceva «non espone testi estraibili» (visto su
            // The Skin Stapler, 19/08/2026). Si annuncia solo ciò che è stato
            // contato davvero; con la sola Paks/ si dichiara il motore e basta.
            detail: locStatus?.has_gs_pak ? `Patch attiva — ${locStatus.translated_entries} stringhe` : (locStatus?.locres_count ?? 0) > 0 ? `.locres trovati — traduzione AI disponibile` : 'Unreal Engine rilevato',
            fileCount: locStatus?.locres_count || 0,
            stringCount: locStatus?.total_entries || 0,
            ready: true,
          });
        } catch {
          setTranslationStrategy({ engine: detectedEngine, method: 'unreal', detail: 'Unreal Engine rilevato', fileCount: 0, stringCount: 0, ready: true });
        }
      } else if (eng.includes('visionaire')) {
        try {
          const visInfo = await invoke<{total_strings?: number; version?: string; file_count?: number}>('scan_vis_strings', { gamePath: game.installPath });
          setTranslationStrategy({
            engine: detectedEngine || 'Visionaire Studio',
            method: 'visionaire',
            detail: (visInfo?.total_strings ?? 0) > 0
              ? `${visInfo?.version} — ${visInfo?.total_strings} stringhe in game.veb`
              : `${visInfo?.version || 'VIS5'} — scansione al click`,
            fileCount: visInfo?.file_count || 0,
            stringCount: visInfo?.total_strings || 0,
            ready: true,
          });
        } catch {
          setTranslationStrategy({ engine: detectedEngine || 'Visionaire Studio', method: 'visionaire', detail: 'Visionaire rilevato — scansione al click', fileCount: 0, stringCount: 0, ready: true });
        }
      } else if (eng.includes('tyrano') || eng.includes('nw.js') || eng.includes('electron')) {
        // TyranoScript / NW.js / Electron: detect app.asar or app/ folder
        try {
          const tyranoInfo = await invoke<{ total_strings?: number; script_files?: string[]; engine_variant?: string }>('detect_tyrano_game', { gamePath: game.installPath });
          setTranslationStrategy({
            engine: detectedEngine || 'TyranoScript',
            method: 'tyranoscript',
            detail: (tyranoInfo?.total_strings ?? 0) > 0
              ? `${tyranoInfo.script_files?.length || 0} file .ks — ${tyranoInfo.total_strings} stringhe`
              : `${tyranoInfo?.engine_variant || 'TyranoScript'} — ${tyranoInfo?.script_files?.length || 0} file .ks`,
            fileCount: tyranoInfo?.script_files?.length || 0,
            stringCount: tyranoInfo?.total_strings || 0,
            ready: true,
          });
        } catch {
          setTranslationStrategy({ engine: detectedEngine || 'TyranoScript', method: 'tyranoscript', detail: 'TyranoScript/NW.js rilevato', fileCount: 0, stringCount: 0, ready: true });
        }
      } else if (eng.includes('rpg maker') || eng.includes('rpgmaker')) {
        // RPG Maker MV/MZ: JSON-based data files
        try {
          const rpgInfo = await invoke<{ version?: string; data_files?: string[] }>('detect_rpgmaker_game', { gamePath: game.installPath });
          const extraction = await invoke<{ total_count?: number }>('extract_all_rpgmaker_strings', { gamePath: game.installPath });
          setTranslationStrategy({
            engine: detectedEngine || `RPG Maker ${rpgInfo?.version || ''}`.trim(),
            method: 'rpgmaker',
            detail: `${rpgInfo?.version || 'MV/MZ'} — ${rpgInfo?.data_files?.length || 0} file, ${extraction?.total_count || 0} stringhe`,
            fileCount: rpgInfo?.data_files?.length || 0,
            stringCount: extraction?.total_count || 0,
            ready: true,
          });
        } catch {
          setTranslationStrategy({ engine: detectedEngine || 'RPG Maker', method: 'rpgmaker', detail: 'RPG Maker rilevato', fileCount: 0, stringCount: 0, ready: true });
        }
      } else if (eng.includes('wolf') && eng.includes('rpg')) {
        // Wolf RPG Editor
        try {
          const wolfInfo = await invoke<{ encrypted?: boolean; data_files?: string[] }>('detect_wolfrpg_game', { gamePath: game.installPath });
          setTranslationStrategy({
            engine: detectedEngine || 'Wolf RPG',
            method: 'wolfrpg',
            detail: wolfInfo?.encrypted
              ? `Wolf RPG — criptato (${wolfInfo?.data_files?.length || 0} file)`
              : `Wolf RPG — ${wolfInfo?.data_files?.length || 0} file dati`,
            fileCount: wolfInfo?.data_files?.length || 0,
            stringCount: 0,
            ready: true,
          });
        } catch {
          setTranslationStrategy({ engine: detectedEngine || 'Wolf RPG', method: 'wolfrpg', detail: 'Wolf RPG rilevato', fileCount: 0, stringCount: 0, ready: true });
        }
      } else if (eng.includes('ren\'py') || eng.includes('renpy')) {
        // Ren'Py: .rpy script files
        try {
          const scannedFiles = await invoke<string[]>('scan_game_files', { gamePath: game.installPath });
          const rpyFiles = (scannedFiles || []).filter(f => f.toLowerCase().endsWith('.rpy'));
          setTranslationStrategy({
            engine: detectedEngine || "Ren'Py",
            method: 'renpy',
            detail: rpyFiles.length > 0 ? `${rpyFiles.length} file .rpy traducibili` : "Ren'Py rilevato",
            fileCount: rpyFiles.length,
            stringCount: 0,
            ready: true,
          });
        } catch {
          setTranslationStrategy({ engine: detectedEngine || "Ren'Py", method: 'renpy', detail: "Ren'Py rilevato", fileCount: 0, stringCount: 0, ready: true });
        }
      } else if (eng.includes('godot')) {
        // Godot: .tres/.tscn/.translation files
        try {
          const scannedFiles = await invoke<string[]>('scan_game_files', { gamePath: game.installPath });
          const godotFiles = (scannedFiles || []).filter(f => {
            const l = f.toLowerCase();
            return l.endsWith('.tres') || l.endsWith('.tscn') || l.endsWith('.translation') || l.endsWith('.csv');
          });
          setTranslationStrategy({
            engine: detectedEngine || 'Godot',
            method: 'godot',
            detail: godotFiles.length > 0 ? `${godotFiles.length} file traducibili` : 'Godot rilevato',
            fileCount: godotFiles.length,
            stringCount: 0,
            ready: true,
          });
        } catch {
          setTranslationStrategy({ engine: detectedEngine || 'Godot', method: 'godot', detail: 'Godot rilevato', fileCount: 0, stringCount: 0, ready: true });
        }
      } else {
        // Generic: scan for text files
        try {
          const scannedFiles = await invoke<string[]>('scan_game_files', { gamePath: game.installPath });
          const textExts = ['.json', '.csv', '.txt', '.xml', '.po', '.yaml', '.yml', '.ini', '.cfg', '.lang', '.loc', '.strings', '.jn'];
          const textFiles = (scannedFiles || []).filter(f => textExts.some(ext => f.toLowerCase().endsWith(ext)));
          setTranslationStrategy({
            engine: detectedEngine || 'Sconosciuto',
            method: 'generic',
            detail: textFiles.length > 0 ? `${textFiles.length} file di testo traducibili` : 'Scansione file al click',
            fileCount: textFiles.length,
            stringCount: 0,
            ready: true,
          });
        } catch {
          setTranslationStrategy({ engine: detectedEngine || 'Sconosciuto', method: 'generic', detail: 'Traduzione diretta AI', fileCount: 0, stringCount: 0, ready: true });
        }
      }
    } catch {
      setTranslationStrategy({ engine: detectedEngine || 'Sconosciuto', method: 'generic', detail: 'Pronto per traduzione', fileCount: 0, stringCount: 0, ready: true });
    }
  };

  const handleInstallUnityPatch = async (useLocalOllama = false) => {
    if (!game) return;
    
    setIsInstallingPatch(true);
    setPatchStatus(null);
    
    try {
      
      // Trova il path di installazione se non presente
      let installPath = game.installPath;
      if (!installPath) {
        try {
          if (typeof game.appid === 'number' && game.appid > 0) {
            installPath = await invoke<string | null>('find_game_path_by_appid', { appId: game.appid }).catch(() => null) || undefined;
          }
          if (!installPath) {
            installPath = await invoke<string>('find_game_install_path', {
              installDir: game.install_dir || game.name || game.title
            });
          }
        } catch (e: unknown) {
          clientLogger.error('Impossibile trovare cartella gioco:', String(e));
          setPatchStatus({ success: false, message: 'Cartella del gioco non trovata' });
          setIsInstallingPatch(false);
          return false;
        }
      }
      
      // Cerca l'eseguibile principale nella cartella
      let exeName = game.detectedFiles?.find((f: string) => f.endsWith('.exe'));
      clientLogger.debug('[Patch] detectedFiles exe:', String(exeName));
      if (!exeName) {
        try {
          const exeList = await invoke<string[]>('find_executables_in_folder', { folderPath: installPath });
          clientLogger.debug('[Patch] exeList trovati:', String(exeList));
          if (exeList && exeList.length > 0) {
            exeName = exeList[0];
          }
        } catch (e: unknown) {
          clientLogger.warn('[Patch] Impossibile trovare eseguibili, uso nome gioco:', String(e));
        }
      }
      // Fallback al nome del gioco
      if (!exeName) {
        exeName = `${(game.name || game.title || 'Game').replace(/[^a-zA-Z0-9]/g, '')}.exe`;
      }
      
      clientLogger.debug('[Patch] Installazione con:', `gamePath=${installPath}, gameExeName=${exeName}`);

      // Opzione: motore di traduzione locale via Ollama (bridge HTTP ↔ XUnity CustomTranslate)
      let bridgeUrl: string | null = null;
      if (useLocalOllama) {
        try {
          const bridge = await invoke<{ url: string; port: number }>('start_xunity_bridge', {
            port: null,
            model: 'huihui_ai/hy-mt1.5-abliterated:1.8b',
            // Senza questo l'indirizzo di Ollama era cablato nel bridge: chi lo
            // esegue su un'altra porta vedeva lo stato «Attivo» e il gioco
            // restare in inglese, perché stato e traduzione guardavano posti
            // diversi. Vedi lib/ai/ollama-endpoint.ts e issue #49/#52.
            ...ollamaArgs(),
          });
          bridgeUrl = bridge.url;
          clientLogger.debug('[Patch] bridge Ollama avviato:', bridge.url);
        } catch (e: unknown) {
          clientLogger.warn('[Patch] bridge Ollama non avviato, uso Google:', String(e));
        }
      }

      clientLogger.debug('[Patch] Chiamata install_unity_autotranslator...');

      const result = await invoke<{success: boolean; message: string}>('install_unity_autotranslator', {
        gamePath: installPath,
        gameExeName: exeName,
        // Fix issue #47: usa la lingua scelta dall'utente, non 'it' hardcoded
        targetLang: targetLang || language || 'it',
        translationMode: 'google' // seed valido; se Ollama locale ripuntiamo l'endpoint dopo
      });

      clientLogger.debug('[Patch] Risultato:', String(result));

      setPatchStatus({
        success: result.success,
        message: result.message
      });

      if (result.success) {
        clientLogger.debug('[Patch] Installazione completata con successo!');
        // Se richiesto, ripunta XUnity sul bridge Ollama locale (Endpoint=CustomTranslate)
        if (useLocalOllama && bridgeUrl) {
          try {
            await invoke('set_xunity_custom_endpoint', { gamePath: installPath, url: bridgeUrl });
            clientLogger.debug('[Patch] XUnity puntato sul bridge Ollama locale');
          } catch (e: unknown) {
            clientLogger.warn('[Patch] set_xunity_custom_endpoint fallito:', String(e));
          }
        }
        // Traccia attività
        await activityHistory.trackPatch(
          game.name || game.title,
          game.appid?.toString(),
          'Unity AutoTranslator (BepInEx)'
        );
        // Refresh game detected files to see new BepInEx files
        scanGameFiles();
      }
      return result.success;
    } catch (error: unknown) {
      clientLogger.error('Errore installazione patch:', String(error));
      setPatchStatus({
        success: false,
        message: typeof error === 'string' ? error : 'Errore sconosciuto durante l\'installazione'
      });
      return false;
    } finally {
      setIsInstallingPatch(false);
    }
  };

  const _handleUninstallUnityPatch = async () => {
    if (!game?.installPath) return;

    const { confirmDialog } = await import('@/lib/confirm-dialog');
    if (!(await confirmDialog(t('gameDetail.confirmRemoveUnity')))) return;
    
    setIsInstallingPatch(true);
    try {
      const result = await invoke<{success: boolean, message: string}>('remove_unity_patch', {
        gamePath: game.installPath
      });
      
      setPatchStatus(result);
    } catch (error: unknown) {
      clientLogger.error('Errore rimozione patch Unity:', String(error));
      setPatchStatus({
        success: false,
        message: typeof error === 'string' ? error : 'Errore durante la rimozione'
      });
    } finally {
      setIsInstallingPatch(false);
    }
  };

  // === COMMUNITY TRANSLATIONS (gamestranslator.it) ===
  const [communityTranslations, setCommunityTranslations] = useState<Array<{
    id: string; title: string; author: string; state: string; revision: string;
    version: string; steam_app_id: string | null; page_url: string; download_url: string; updated_at: string;
  }>>([]);
  const [communitySearchDone, setCommunitySearchDone] = useState(false);
  const [isInstallingCommunityZip, setIsInstallingCommunityZip] = useState(false);

  const searchCommunityTranslations = async () => {
    if (!game?.title || communitySearchDone) return;
    setCommunitySearchDone(true);
    try {
      const results = await invoke<Array<{
        id: string; title: string; author: string; state: string; revision: string;
        version: string; steam_app_id: string | null; page_url: string; download_url: string; updated_at: string;
      }>>('search_gamestranslator', {
        gameName: game.title,
        steamAppId: game.appid && game.appid > 0 ? String(game.appid) : null,
      });
      if (results?.length) setCommunityTranslations(results);
    } catch (e: unknown) { clientLogger.warn('[GT.it]', String(e)); }
  };

  const installCommunityZip = async () => {
    setIsInstallingCommunityZip(true);
    try {
      const { open: openDialog } = await import('@tauri-apps/plugin-dialog');
      const selected = await openDialog({
        title: 'Seleziona il file ZIP della traduzione',
        filters: [{ name: 'ZIP Archive', extensions: ['zip'] }],
        multiple: false,
      }) as string | null;
      if (!selected) return;

      const engine = game?.engine?.toLowerCase().includes('unreal') ? 'unreal'
        : game?.engine?.toLowerCase().includes('unity') ? 'unity' : 'auto';

      const result = await invoke<{message: string; installed?: string[]}>('install_translation_from_zip', {
        zipPath: selected,
        gamePath: game?.installPath || '',
        engine,
      });
      toast.success(`${result.message} (${result.installed?.length || 0} file)`);
      // Ricarica stato patch dopo installazione
      await loadUpdateStatus();
    } catch (e: unknown) {
      toast.error(typeof e === 'string' ? e : 'Installazione fallita');
    } finally { setIsInstallingCommunityZip(false); }
  };

  // === GAME UPDATE TRACKER ===
  const loadUpdateStatus = async () => {
    if (!game?.installPath || !game?.appid || game.appid <= 0) return;
    try {
      const result = await invoke<{
        current_build_id: string; known_build_id: string; update_detected: boolean;
        patch_intact: boolean; patch_type: string; patch_details: string[]; message: string;
      }>('check_game_update', {
        appId: String(game.appid),
        gamePath: game.installPath,
      });
      setUpdateStatus(result);
      // Prima visita: salva subito il buildid senza mostrare alert
      if (result && !result.known_build_id && result.current_build_id !== 'unknown') {
        await invoke('acknowledge_game_update', {
          appId: String(game.appid),
          buildId: result.current_build_id,
          patchIntact: result.patch_intact,
        });
        setUpdateStatus(prev => prev ? { ...prev, update_detected: false } : prev);
      }
    } catch (e: unknown) { clientLogger.warn('[UpdateTracker]', String(e)); }
  };

  const dismissUpdate = async () => {
    if (!game?.appid || !updateStatus) return;
    setIsDismissingUpdate(true);
    try {
      await invoke('acknowledge_game_update', {
        appId: String(game.appid),
        buildId: updateStatus.current_build_id,
        patchIntact: updateStatus.patch_intact,
      });
      setUpdateStatus(prev => prev ? { ...prev, update_detected: false, known_build_id: prev.current_build_id } : prev);
    } catch (e: unknown) { clientLogger.warn('[UpdateTracker] dismiss:', String(e)); }
    finally { setIsDismissingUpdate(false); }
  };

  const untrackGame = async () => {
    if (!game?.appid) return;
    setIsUntrackingGame(true);
    try {
      await invoke<boolean>('remove_tracked_game', { appId: String(game.appid) });
      setUpdateStatus(null);
      toast.success(t('common.monitoraggioDisattivatoPerQuestoGioco'));
    } catch (e: unknown) {
      clientLogger.warn('[UpdateTracker] untrack:', String(e));
      toast.error(t('common.impossibileDisattivareIlMonitoraggio'));
    } finally {
      setIsUntrackingGame(false);
    }
  };

  // === UNREAL ENGINE LOCALIZATION STATE ===
  const [ueLocStatus, setUeLocStatus] = useState<{
    has_locres: boolean;
    has_gs_pak: boolean;
    gs_pak_path?: string;
    translated_entries: number;
    paks_dir?: string;
    message: string;
  } | null>(null);
  const [isUeAiUpgrading, setIsUeAiUpgrading] = useState(false);
  const [ueAiProgress, setUeAiProgress] = useState<{current: number; total: number} | null>(null);
  const [showUeLocPanel, setShowUeLocPanel] = useState(false);

  const loadUeLocStatus = async () => {
    if (!game?.installPath) return;
    try {
      const s = await invoke<{
        has_locres: boolean; has_gs_pak: boolean; gs_pak_path?: string;
        translated_entries: number; paks_dir?: string; message: string;
      }>('get_unreal_localization_status', { gamePath: game.installPath });
      setUeLocStatus(s);
    } catch (e: unknown) { clientLogger.warn('[UE] localization status:', String(e)); }
  };

  // Migliora con AI per giochi Unreal: extract → Ollama batch → _P.pak
  // Restituisce l'esito: String it! lo usa per non dipingere di verde un
  // fallimento (i pulsanti dei pannelli lo ignorano, a loro bastano i toast).
  type UeUpgradeOutcome = { ok: boolean; changed: number; total: number; pakPath?: string; error?: string; byCause?: RunCounts['byCause'] };
  const upgradeUEWithAI = async (): Promise<UeUpgradeOutcome> => {
    if (!game?.installPath) return { ok: false, changed: 0, total: 0, error: t('common.percorsoDiInstallazioneNonDisponibile') };
    if (isUeAiUpgrading) return { ok: false, changed: 0, total: 0, error: t('heroJob.alreadyRunning') };
    setIsUeAiUpgrading(true);
    setUeAiProgress(null);

    try {
      // targetLang PRIMA di language: `language` è la lingua della UI, non quella
      // scelta col selettore bandierina accanto a String it!. Usando `language`
      // il picker non aveva effetto sulla traduzione Unreal — il gioco veniva
      // tradotto nella lingua dell'interfaccia qualunque cosa scegliesse l'utente.
      const lang = targetLang || language || 'it';
      const _gameName = game.title || game.name || 'Game';

      // 1. Estrai stringhe di localizzazione dal gioco.
      // PRIMA dal container IoStore (.utoc/.ucas, decompressione Oodle): è lì che
      // i giochi UE5 moderni tengono il Game.locres. SOLO se è vuoto/assente si
      // ripiega sui .locres sciolti su disco (extract_unreal_localization), che
      // per un gioco IoStore trova al più qualche .locres di sistema (12 sul gioco di collaudo).
      toast.info(t('common.estrazioneStringheDiLocalizzazioneUnreal'));
      interface UeEntry { namespace: string; key: string; source_hash: string; value: string; }
      let extracted = await invoke<{entries?: UeEntry[]}>('extract_iostore_localization', { gamePath: game.installPath })
        .catch((err) => { clientLogger.warn('[UE AI] IoStore non disponibile, fallback su disco:', String(err)); return null; });

      if (!extracted?.entries?.length) {
        extracted = await invoke<{entries?: UeEntry[]}>('extract_unreal_localization', { gamePath: game.installPath })
          .catch((err) => { clientLogger.error('[UE AI] estrazione da disco fallita:', String(err)); return null; });
      }

      if (!extracted?.entries?.length) {
        toast.error(t('gameDetail.errNoLocStrings'));
        return { ok: false, changed: 0, total: 0, error: t('gameDetail.errNoLocStrings') };
      }

      const entries = extracted.entries;
      const toTranslate = entries.filter(e => e.value && e.value.trim().length > 0);
      const total = toTranslate.length;
      setUeAiProgress({ current: 0, total });

      toast.info(`Trovate ${total} stringhe — traduzione AI in corso...`);

      // 2. Traduci in batch da 15 con la CATENA COMPLETA (translateWithFallback).
      //
      // ⚠️ Prima del 04/08/2026 sera qui girava `traduciConSplit`, che chiama
      // `translate_text_simple`: un solo provider, testi uniti da un separatore
      // e rispezzati. Tre difetti, tutti silenziosi:
      //  1. NIENTE placeholder guard — {variabili}, tag e soprattutto gli A CAPO
      //     reali si perdevano (è il difetto misurato su Greed: 169 → 45), e il
      //     testo usciva dallo schermo;
      //  2. niente catena di fallback: se il provider inciampa, stringa persa;
      //  3. il join/split è fragile proprio sui testi multiriga, cioè i dialoghi.
      // translateWithFallback passa da reflection + autoFixPlaceholders, quindi
      // String it! su Unreal ha ora la stessa qualità del percorso "Traduci Tutto".
      const BATCH = 15;
      const translated: {namespace: string; key: string; source_hash: string; original: string; translated: string}[] = [];
      let falliti = 0;
      // Perché le righe mancanti (UI-01): nessuna risposta, scartata dal controllo
      // finale (eco del prompt, segnaposto inventati) o restituita uguale.
      const byCause: NonNullable<RunCounts['byCause']> = {};
      const addMiss = (c: keyof NonNullable<RunCounts['byCause']>) => { byCause[c] = (byCause[c] ?? 0) + 1; };

      for (let i = 0; i < toTranslate.length; i += BATCH) {
        const batch = toTranslate.slice(i, i + BATCH);
        let parts: (string | null)[] = [];
        let rejected = new Set<number>();
        try {
          const res = await translateWithFallback({
            texts: batch.map(e => e.value),
            targetLanguage: lang,
            sourceLanguage: 'en',
            gameId: game.id || game.appid?.toString() || gameId,
          });
          parts = res?.translations || [];
          rejected = new Set(res?.rejectedIndexes ?? []);
        } catch (err: unknown) {
          clientLogger.error(`[UE AI] batch ${i}: ${String(err)}`);
        }
        batch.forEach((e, idx) => {
          const tr = parts[idx];
          // Una traduzione identica all'originale NON è una traduzione: contala
          // come fallita, così il conteggio finale resta onesto.
          if (!tr || tr === e.value) {
            falliti++;
            addMiss(!tr ? 'incomplete' : rejected.has(idx) ? 'tags' : 'untranslated');
          }
          translated.push({
            namespace: e.namespace,
            key: e.key,
            source_hash: e.source_hash,
            original: e.value,
            translated: tr || e.value,
          });
        });
        setUeAiProgress({ current: Math.min(i + BATCH, total), total });
      }

      // ═══ PROVA DI EFFETTO — prima di impacchettare ═══
      // Una patch identica all'originale si installa benissimo e lascia il gioco
      // in lingua originale, senza un errore: è il fallimento muto. Qui si conta
      // quante stringhe sono DAVVERO cambiate e, se sono troppo poche, si rifiuta
      // di creare il .pak invece di dichiarare un successo che non c'è.
      const cambiate = translated.filter(e => e.translated !== e.original).length;
      if (cambiate === 0) {
        const msg = t('gameDetail.errNoTranslationEffect');
        clientLogger.error(`[UE AI] 0 stringhe cambiate su ${translated.length} (${falliti} fallite): pak NON creato`);
        toast.error(msg, { description: `0/${translated.length} — ${falliti} ${t('common.failed')}` });
        return { ok: false, changed: 0, total: translated.length, error: msg, byCause };
      }
      if (falliti > 0) {
        toast.warning(`${cambiate}/${translated.length} ${t('gameDetail.stringsTranslated')} — ${falliti} ${t('common.failed')}`);
      }

      // 3. Crea _P.pak con traduzioni
      const result = await invoke<{message?: string; pak_path?: string}>('auto_translate_unreal', {
        gamePath: game.installPath,
        translations: translated,
        targetLanguage: lang,
      });

      // 4. La patch non deve nascere e morire nella cartella del gioco
      //    (patch-lifecycle, 04/08/2026): sessione su disco per i re-apply e il
      //    backfill, progetto registrato, stringhe persistite per l'export.
      //    Stesso corredo del percorso "Traduci Tutto". Fail-open: la patch
      //    esiste già, un intoppo qui si logga e basta.
      try {
        const cambiateList = translated.filter(e => e.translated !== e.original);
        await invoke('ensure_directory', { path: `${game.installPath}/GameStringer` });
        await invoke('write_text_file', {
          path: `${game.installPath}/GameStringer/translation_session.json`,
          content: JSON.stringify({
            gameName: game.title || game.name || '',
            gameId: game.id || game.appid?.toString() || gameId || '',
            gamePath: game.installPath,
            sourceLanguage: 'en',
            targetLanguage: lang,
            provider: 'string-it',
            createdAt: new Date().toISOString(),
            totalStrings: translated.length,
            entries: translated.map(e => ({
              namespace: e.namespace,
              key: e.key,
              source_hash: e.source_hash,
              original: e.original,
              translated: e.translated,
            })),
          }, null, 2),
        });

        const pathKey = gamePathKey(game.installPath);
        const proj = await projectService.createOrGetProject({
          gameId: game.id || game.appid?.toString() || gameId || pathKey,
          gameName: game.title || game.name || pathKey,
          gameImage: game.headerImage || game.coverUrl,
          engine: 'Unreal Engine',
          sourceLanguage: 'en',
          targetLanguage: lang,
          gamePathKey: pathKey,
          files: [{ path: game.installPath, name: 'translation_session', type: 'unreal', strings: translated.length }],
        });
        proj.totalStrings = Math.max(proj.totalStrings || 0, translated.length);
        proj.translatedStrings = Math.max(proj.translatedStrings || 0, cambiateList.length);
        proj.progress = proj.totalStrings > 0
          ? Math.min(100, Math.round((proj.translatedStrings / proj.totalStrings) * 100))
          : proj.progress;
        await projectService.saveProject(proj);

        await invoke('save_translation_strings', {
          strings: {
            gameId: proj.gameId,
            sourceLanguage: 'en',
            targetLanguage: lang,
            exportedAt: new Date().toISOString(),
            entries: translated.map(e => ({
              key: e.namespace ? `${e.namespace}::${e.key}` : e.key,
              source: e.original,
              target: e.translated,
              filePath: null,
              context: e.namespace || null,
              status: e.translated !== e.original ? 'translated' : 'pending',
            })),
          },
        });
      } catch (regErr: unknown) {
        clientLogger.warn(`[UE AI] registrazione progetto/sessione fallita: ${String(regErr)}`);
      }

      await loadUeLocStatus();
      toast.success(`✅ ${result?.message || `PAK creato con ${translated.filter(e => e.translated !== e.original).length} stringhe`}`);
      return { ok: true, changed: cambiate, total: translated.length, pakPath: result?.pak_path, ...(falliti > 0 ? { byCause } : {}) };

    } catch (e: unknown) {
      clientLogger.error('[UE AI]', String(e));
      const msg = `Errore traduzione UE: ${String(e) || 'sconosciuto'}`;
      toast.error(msg);
      return { ok: false, changed: 0, total: 0, error: msg };
    } finally {
      setIsUeAiUpgrading(false);
      setUeAiProgress(null);
    }
  };

  // === UNREAL ENGINE PATCHER FUNCTIONS ===
  
  const loadUnrealPatchStatus = async () => {
    if (!game?.installPath) return;
    try {
      const status = await invoke<{
        installed: boolean;
        version: string;
        target_language: string;
        translations_count: number;
        last_used: string | null;
      }>('get_unreal_patch_status', { gamePath: game.installPath });
      setUnrealPatchStatus(status);
    } catch (error: unknown) {
      clientLogger.error('Errore caricamento stato patch Unreal:', String(error));
    }
  };

  const handleInstallUnrealPatch = async () => {
    if (!game?.installPath) return;
    
    setIsInstallingPatch(true);
    setPatchStatus(null);
    
    try {
      const result = await invoke<string>('install_unreal_patch', {
        gamePath: game.installPath,
        config: {
          target_language: 'it',
          source_language: 'en',
          translation_service: 'google',
          cache_enabled: true,
          auto_translate: true
        }
      });
      
      setPatchStatus({ success: true, message: result });
      // Traccia attività
      await activityHistory.trackPatch(
        game.name || game.title,
        game.appid?.toString(),
        'Unreal Engine Translator'
      );
      await loadUnrealPatchStatus();
    } catch (error: unknown) {
      clientLogger.error('Errore installazione patch Unreal:', String(error));
      setPatchStatus({
        success: false,
        message: typeof error === 'string' ? error : 'Errore durante l\'installazione'
      });
    } finally {
      setIsInstallingPatch(false);
    }
  };

  const _handleUninstallUnrealPatch = async () => {
    if (!game?.installPath) return;

    const { confirmDialog } = await import('@/lib/confirm-dialog');
    if (!(await confirmDialog(t('gameDetail.confirmRemoveTranslation')))) return;
    
    try {
      const result = await invoke<string>('uninstall_unreal_patch', {
        gamePath: game.installPath
      });
      
      setPatchStatus({ success: true, message: result });
      setUnrealPatchStatus(null);
    } catch (error: unknown) {
      clientLogger.error('Errore rimozione patch Unreal:', String(error));
      setPatchStatus({
        success: false,
        message: typeof error === 'string' ? error : 'Errore durante la rimozione'
      });
    }
  };

  const _handleLaunchWithTranslator = async () => {
    if (!game?.installPath) return;
    
    try {
      
      // Trova l'eseguibile
      const gameInfo = await invoke<{ executable: string }>('detect_unreal_game', {
        gamePath: game.installPath
      });
      
      const esito = await invoke<string>('launch_with_translator', {
        gamePath: game.installPath,
        executable: gameInfo.executable
      });

      // Traccia avvio gioco
      await activityHistory.trackGameLaunch(
        game.name || game.title,
        game.appid?.toString()
      );

      // Il backend distingue i casi: l'injection per Unreal non è implementata,
      // quindi il gioco parte in lingua originale. Dire «avviato con
      // traduttore!» era falso (corretto il 29/07/2026).
      const senzaTraduttore = String(esito).includes('TRANSLATOR_NON_ATTIVO');
      setPatchStatus({
        success: !senzaTraduttore,
        message: senzaTraduttore
          ? t('unrealWizard.translatorNotActive')
          : t('unrealWizard.launchedWithTranslator'),
      });
    } catch (error: unknown) {
      clientLogger.error('Errore avvio gioco:', String(error));
      const msg = typeof error === 'string' ? error : String(error);
      setPatchStatus({
        success: false,
        // L'anti-cheat non è un errore qualunque: è un rifiuto deliberato, e
        // va spiegato perché altrimenti sembra un difetto nostro.
        message: msg.includes('ANTICHEAT_RILEVATO')
          ? t('unrealWizard.anticheatBlocked')
          : (typeof error === 'string' ? error : 'Errore avvio gioco')
      });
    }
  };



  useEffect(() => {
    clientLogger.debug(`[GameDetail] useEffect triggered — gameId: ${gameId}, ref: ${gameDataLoadedRef.current}, url: ${window.location.search}`);
    if (!gameId) {
      clientLogger.warn('[GameDetail] gameId è vuoto — stop loading');
      setIsLoading(false);
      return;
    }
    if (gameDataLoadedRef.current === gameId) {
      clientLogger.debug('[GameDetail] Skipping fetch — already loaded for gameId:', gameId);
      return;
    }
    gameDataLoadedRef.current = gameId;

    // Safety timeout: se dopo 25s isLoading è ancora true, forza false
    const safetyTimer = setTimeout(() => {
      clientLogger.warn('[GameDetail] Safety timeout raggiunto — forzo isLoading=false');
      setIsLoading(false);
    }, 25000);

    {
      // Timeout wrapper: evita che una singola invoke blocchi tutto
      const safeInvoke = async <T = unknown>(cmd: string, args?: Record<string, unknown>, timeoutMs = 8000): Promise<T | null> => {
        try {
          return await Promise.race([
            invoke<T>(cmd, args),
            new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`Timeout ${cmd} (${timeoutMs}ms)`)), timeoutMs))
          ]);
        } catch (e: unknown) {
          clientLogger.warn(`[GameDetail] ${cmd}: ${String(e)}`);
          return null;
        }
      };

      const fetchGameData = async () => {
        setIsLoading(true);
        try {
          // Leggi parametri dalla URL (passati dalla libreria)
          const urlParams = new URLSearchParams(window.location.search);
          const urlName = urlParams.get('name') ? decodeURIComponent(urlParams.get('name')!) : null;
          const urlInstallDir = urlParams.get('installDir');
          const urlInstalled = urlParams.get('installed') === 'true';
          const urlAppId = urlParams.get('appId');
          
          // Rileva piattaforma dal gameId
          const isEpicGame = gameId.startsWith('epic_');
          const isGogGame = gameId.startsWith('gog_');
          const isOriginGame = gameId.startsWith('origin_');
          const isNonSteamGame = isEpicGame || isGogGame || isOriginGame;
          
          // Leggi parametri aggiuntivi dalla URL
          const urlPlatform = urlParams.get('platform');
          const urlHeaderImage = urlParams.get('headerImage');
          
          // Estrai appId
          let appId: number | null = null;
          if (!isNonSteamGame) {
            if (urlAppId && !isNaN(parseInt(urlAppId))) {
              appId = parseInt(urlAppId);
            } else if (gameId.startsWith('steam_shared_')) {
              appId = parseInt(gameId.replace('steam_shared_', ''));
            } else if (gameId.startsWith('steam_family_')) {
              appId = parseInt(gameId.replace('steam_family_', ''));
            } else if (gameId.startsWith('steam_')) {
              appId = parseInt(gameId.replace('steam_', ''));
            } else {
              const parsed = parseInt(gameId);
              if (!isNaN(parsed)) appId = parsed;
            }
            
            // Fallback: cerca appId dal manifest Steam
            if (!appId && urlInstallDir) {
              const foundAppId = await safeInvoke<number | null>('get_appid_from_install_path', { installPath: urlInstallDir }, 3000);
              if (foundAppId && foundAppId > 0) appId = foundAppId;
            }
          }
          clientLogger.debug(`[GameDetail] appId: ${appId}, gameId: ${gameId}`);
          
          // === FASE 1: Carica Steam API + install path IN PARALLELO (max 8s) ===
          interface SteamApiData {
            name?: string;
            short_description?: string;
            detailed_description?: string;
            about_the_game?: string;
            header_image?: string;
            screenshots?: {id: number; path_thumbnail: string; path_full: string}[];
            movies?: string[];
            metacritic?: {score: number; url?: string} | null;
            achievements?: {total: number; highlighted?: {name: string; path: string}[]} | null;
            background?: string;
            website?: string;
            legal_notice?: string;
            recommendations?: {total: number} | null;
            developers?: string[];
            publishers?: string[];
            release_date?: {coming_soon: boolean; date: string} | null;
            genres?: {id: string; description: string}[];
            categories?: string[];
            supported_languages?: string;
            pc_requirements?: {minimum?: string; recommended?: string} | null;
            is_free?: boolean;
            dlc?: number[];
          }
          const [steamApiData, installPathResult] = await Promise.all([
            // Steam API details
            (!isNonSteamGame && appId && appId > 0)
              ? safeInvoke<SteamApiData>('fetch_steam_game_details', { appId }, 8000)
              : Promise.resolve(null),
            // Install path: prima appId (è l'appmanifest di Steam a dire dove sta
            // il gioco), poi installDir/nome, che può combaciare con una
            // cartella residua di una vecchia installazione.
            (async () => {
              if (!isNonSteamGame && appId && appId > 0) {
                const path = await safeInvoke<string>('find_game_path_by_appid', { appId }, 5000);
                if (path) return path;
              }
              if (urlInstallDir || urlInstalled) {
                const path = await safeInvoke<string>('find_game_install_path', { installDir: urlInstallDir || urlName || '' }, 5000);
                if (path) return path;
              }
              if (appId && appId > 0) {
                return await safeInvoke<string>('find_game_path_by_appid', { appId }, 5000);
              }
              return null;
            })(),
          ]);
          
          const realInstallPath = installPathResult;
          
          // Determina la piattaforma
          let platform = 'Steam';
          if (isEpicGame) platform = 'Epic Games';
          else if (isGogGame) platform = 'GOG';
          else if (isOriginGame) platform = 'Origin';
          else if (urlPlatform) platform = urlPlatform;
          
          const data = {
            id: gameId,
            appid: appId || 0,
            name: urlName || steamApiData?.name || decodeURIComponent(gameId),
            install_dir: urlInstallDir || undefined,
            // Se il path reale è stato risolto, il gioco è di fatto installato
            is_installed: urlInstalled || !!realInstallPath,
            isInstalled: urlInstalled || !!realInstallPath,
          };

          // Engine detection (non-bloccante, con timeout breve)
          let detectedEngine: string | null = null;
          if (realInstallPath) {
            const engineResult = await safeInvoke<{engine?: string}>('detect_engine_for_game', {
              gameName: data.name || 'Unknown', installPath: realInstallPath
            }, 5000);
            if (engineResult?.engine) detectedEngine = engineResult.engine;
          }
          // Fallback client-side se non rilevato via Tauri
          if (!detectedEngine) detectedEngine = detectEngineByName(data.name);
          
          // Combina dati base con dettagli Steam API
          const enhancedGame = {
            ...data,
            ...(steamApiData || {}),
            lastScanned: new Date().toISOString(),
            detectedFiles: [],
            installPath: realInstallPath || undefined,
            platform: platform,
            storeId: data.appid || gameId,
            engine: detectedEngine || undefined,
            title: steamApiData?.name || data.name,
            description: steamApiData?.short_description?.replace(/<[^>]*>?/gm, '') || (isNonSteamGame ? null : 'Nessuna descrizione disponibile.'),
            detailedDescription: steamApiData?.detailed_description?.replace(/<[^>]*>?/gm, '') || null,
            aboutGame: steamApiData?.about_the_game?.replace(/<[^>]*>?/gm, '') || null,
            coverUrl: isNonSteamGame 
              ? (urlHeaderImage || undefined)
              : (data.appid > 0 ? `https://cdn.akamai.steamstatic.com/steam/apps/${data.appid}/library_600x900.jpg` : undefined),
            heroUrl: isNonSteamGame 
              ? (urlHeaderImage || undefined)
              : (data.appid > 0 ? `https://cdn.akamai.steamstatic.com/steam/apps/${data.appid}/library_hero.jpg` : undefined),
            headerUrl: isNonSteamGame 
              ? (urlHeaderImage || undefined)
              : (steamApiData?.header_image || (data.appid > 0 ? `https://cdn.akamai.steamstatic.com/steam/apps/${data.appid}/header.jpg` : undefined)),
            shortDescription: steamApiData?.short_description || null,
            screenshots: steamApiData?.screenshots || [],
            movies: steamApiData?.movies || [],
            metacritic: steamApiData?.metacritic || null,
            achievements: steamApiData?.achievements || null,
            background: steamApiData?.background || null,
            website: steamApiData?.website || null,
            legal_notice: steamApiData?.legal_notice || null,
            recommendations: steamApiData?.recommendations || null,
            developers: steamApiData?.developers || [],
            publishers: steamApiData?.publishers || [],
            release_date: steamApiData?.release_date || null,
            genres: steamApiData?.genres || [],
            categories: steamApiData?.categories || [],
            supported_languages: steamApiData?.supported_languages || null,
            pc_requirements: steamApiData?.pc_requirements || null,
            is_free: steamApiData?.is_free || false,
          };

          clientLogger.debug('[GameDetail] ===== GAME LOADED =====', enhancedGame.title);
          setGame(enhancedGame as Game);
          setSteamDetails(steamApiData);
          setIsLoading(false); // UI visibile SUBITO

          // === FASE 2: Dati secondari in background (non bloccano la UI) ===
          // Activity history
          activityHistory.getRecent(100).then(allActivities => {
            const gameTranslations = (allActivities as Array<{activity_type: string; game_id: string; game_name: string; id: string; description?: string; title: string; timestamp: string}>)
              .filter(a => a.activity_type === 'translation' && (a.game_id === gameId || a.game_name === enhancedGame.title))
              .map(a => ({ id: a.id, gameId: a.game_id, filePath: a.description || a.title, status: 'completed', confidence: 0.95, timestamp: a.timestamp }));
            setTranslations(gameTranslations);
          }).catch(() => setTranslations([]));
          
          // HLTB (in background)
          setIsLoadingHltb(true);
          safeInvoke<{found: boolean; main?: number; main_extra?: number; completionist?: number; url?: string}>('get_howlongtobeat_info', { gameName: enhancedGame.title }, 10000)
            .then(r => { if (r) setHltbData(r); })
            .finally(() => setIsLoadingHltb(false));
          
          // Traccia visualizzazione
          activityHistory.add({ activity_type: 'game_launched', title: `Visualizzato: ${enhancedGame.title}`, game_name: enhancedGame.title, game_id: gameId });
          
          // Salva ultimo gioco visitato
          try {
            localStorage.setItem('gs_last_visited_game', JSON.stringify({
              id: gameId, title: enhancedGame.title || enhancedGame.name,
              image: enhancedGame.headerUrl || enhancedGame.coverUrl || null,
              platform: enhancedGame.platform || 'Steam', appId: String(enhancedGame.appid || ''),
              installPath: enhancedGame.installPath || null, visitedAt: Date.now(),
            }));
          } catch {}

          // DLC in background
          if (steamApiData?.dlc && steamApiData.dlc.length > 0) {
            Promise.all(steamApiData.dlc.slice(0, 5).map((dlcId: number) =>
              safeInvoke<Record<string, unknown>>('fetch_steam_game_details', { appId: dlcId }, 8000)
            )).then(results => setDlcGames(results.filter((r): r is Record<string, unknown> => r != null)));
          }
          return; // isLoading già settato a false sopra
        } catch (error: unknown) {
          clientLogger.error('Errore:', String(error));
        } finally {
          clearTimeout(safetyTimer);
          setIsLoading(false);
        }
      };
      
      fetchGameData();
    }

    return () => clearTimeout(safetyTimer);
  }, [gameId]);

  // Rileva motore automaticamente quando il gioco è caricato
  useEffect(() => {
    if (!game) return;
    // Guard per side effects pesanti (fetch API) - esegui solo una volta per game ID
    const gameKey = game.id || (game.appid ? String(game.appid) : null) || gameId;
    const isFirstRun = sideEffectsRunRef.current !== gameKey;
    
    if (isFirstRun) {
      sideEffectsRunRef.current = gameKey;
      
      if (!engineInfo && !isDetectingEngine) {
        detectEngine();
      }
      // Pre-compute translation strategy
      computeTranslationStrategy();
      if (game.engine === 'Unreal Engine' && game.installPath) {
        loadUnrealPatchStatus();
        loadUeLocStatus();
      }
      // Update tracker: controlla buildid per tutti i giochi Steam installati
      if (game.installPath && game.appid && game.appid > 0 && game.platform !== 'GOG') {
        loadUpdateStatus();
      }
      // Cerca traduzioni comunitarie su gamestranslator.it
      if (game.title) {
        searchCommunityTranslations();
      }
      // Cerca descrizione da Steam API se mancante
      if (!game.shortDescription && !game.description && game.appid && game.appid > 0) {
        fetchDescriptionFromSteam();
      }
      // Cerca descrizione da GOG API se mancante e gioco è GOG
      if (!game.shortDescription && !game.description && (game.platform === 'GOG' || game.source === 'GOG' || game.storeId?.toString().startsWith('gog_') || gameId.startsWith('gog_'))) {
        fetchDescriptionFromGog();
      }
      // Rileva automaticamente se è un gioco FMV (contiene video VMD/BIK/SMK/USM/ROQ)
      // Nota: il backend popola is_installed (snake_case), ma alcune parti del codice usano isInstalled
      if ((game.isInstalled || game.is_installed) && game.installPath && !fmvInfo) {
        detectFmvGame();
      }
      // Cerca immagine su SteamGridDB solo se non c'è proprio nessuna headerUrl.
      // Per giochi Steam con library_600x900.jpg inesistente (es. The Beast Within),
      // il fallback scatta automaticamente via img.onError senza richieste cross-origin
      // che verrebbero bloccate da CORS.
      if (!fallbackImage && !game.headerUrl) {
        fetchFallbackImage();
      }
    }
    // Traduci descrizione nella lingua utente (ritraduce quando cambia lingua)
    if (game.shortDescription) {
      setTranslatedDescription(null);
      translateDescription(game.shortDescription);
    }
  }, [game, language]);

  // Cerca descrizione da Steam Store API
  const fetchDescriptionFromSteam = async () => {
    if (!game?.appid) return;
    try {
      const response = await fetch(`https://store.steampowered.com/api/appdetails?appids=${game.appid}&l=english`);
      const data = await response.json();
      if (data[game.appid]?.success && data[game.appid]?.data?.short_description) {
        const desc = data[game.appid].data.short_description.replace(/<[^>]*>?/gm, '');
        setGame(prev => prev ? { ...prev, shortDescription: desc, description: desc } : null);
        setTranslatedDescription(desc);
      }
    } catch (e: unknown) {
      clientLogger.warn('[GameDetail] Steam description fetch failed:', String(e));
    }
  };

  // Cerca descrizione da GOG API
  const fetchDescriptionFromGog = async () => {
    if (!game) return;
    try {
      // Estrai ID numerico GOG dal gameId URL (es: "gog_1803553877" -> "1803553877")
      // NON usare game.appid perché è 0 per giochi GOG
      const gogId = gameId.startsWith('gog_') ? gameId.replace('gog_', '') 
        : (game.storeId?.toString().replace('gog_', '') || game.id?.replace('gog_', '') || '');
      clientLogger.debug(`[GameDetail] GOG fetch: gameId=${gameId}, gogId=${gogId}, title=${game.title || game.name}`);
      if (!gogId || gogId === '0') return;
      
      const details = await invoke<{description?: string}>('get_gog_game_details', { gameId: gogId, gameName: game.title || game.name || null });
      clientLogger.debug(`[GameDetail] GOG details response: ${JSON.stringify(details)}`);
      if (details?.description) {
        const desc = details.description.replace(/<[^>]*>?/gm, '');
        setGame(prev => prev ? { ...prev, shortDescription: desc, description: desc } : null);
        translateDescription(desc);
        clientLogger.debug(`[GameDetail] GOG description loaded for ${game.title || game.name}`);
      } else {
        clientLogger.warn(`[GameDetail] GOG details found but no description field: ${Object.keys(details || {}).join(',')}`);
      }
    } catch (e: unknown) {
      clientLogger.warn('[GameDetail] GOG description fetch failed:', String(e));
    }
  };

  // Rileva automaticamente se il gioco è un FMV (contiene video proprietari)
  const detectFmvGame = async () => {
    if (!game?.installPath) return;
    try {
      interface VideoScanResult {
        total_files: number;
        total_size_bytes: number;
        format_summary: { format: string; count: number; total_bytes: number }[];
      }
      const result = await invoke<VideoScanResult>('scan_game_video_files', {
        gamePath: game.installPath,
      });
      if (result && result.total_files > 0) {
        // Formati FMV "proprietari" (non standard come mp4/webm)
        const fmvFormats = ['VMD', 'Bink', 'Smacker', 'CRI', 'ROQ', 'THP', 'RBT', 'DUK'];
        const foundFmvFormats = result.format_summary
          .filter(fs => fmvFormats.some(fmt => fs.format.includes(fmt)))
          .map(fs => fs.format);
        // È un gioco FMV se ha formati proprietari o se i video totali > 100 MB
        const totalMB = result.total_size_bytes / (1024 * 1024);
        const isFmv = foundFmvFormats.length > 0 || totalMB > 100;
        setFmvInfo({
          isFmvGame: isFmv,
          totalFiles: result.total_files,
          totalSizeMB: totalMB,
          formats: result.format_summary.map(fs => fs.format),
        });
        if (isFmv) {
          clientLogger.debug(`[GameDetail] 🎬 FMV game detected: ${result.total_files} video files (${totalMB.toFixed(0)} MB), formats: ${foundFmvFormats.join(', ')}`);
        }
      } else {
        setFmvInfo({ isFmvGame: false, totalFiles: 0, totalSizeMB: 0, formats: [] });
      }
    } catch (e: unknown) {
      clientLogger.debug('[GameDetail] FMV detection skipped:', String(e));
    }
  };

  // Cerca immagine alternativa su SteamGridDB
  const fetchFallbackImage = async () => {
    if (!game) return;
    try {
      // Leggi API key da localStorage (salvata dalle impostazioni)
      const savedSettings = localStorage.getItem('gameStringerSettings');
      let apiKey: string | null = null;
      if (savedSettings) {
        try {
          const settings = JSON.parse(savedSettings);
          apiKey = settings?.integrations?.steamGridDbApiKey || null;
        } catch (e: unknown) {
          clientLogger.warn('[GameDetail] Errore parsing impostazioni:', String(e));
        }
      }
      
      const result = await invoke<string | null>('fetch_steamgriddb_image', {
        appId: game.appid || 0,
        gameName: game.title || game.name || '',
        apiKey: apiKey
      });
      let coverFound = false;
      if (result) {
        setFallbackImage(result);
        coverFound = true;
        clientLogger.debug('[GameDetail] SteamGridDB fallback:', result);
        // Salva in cache per la libreria
        const cacheId = game.appid ? String(game.appid) : (game.id || game.title);
        await invoke('save_cover_cache', { gameId: cacheId, imageUrl: result });
        clientLogger.debug('[GameDetail] Cover salvata in cache:', cacheId);
      } else if (game.appid && game.appid > 0) {
        // Fallback: scraping pagina Steam Store per og:image
        try {
          const storeImage = await invoke<string | null>('fetch_steam_store_image', { appId: game.appid });
          if (storeImage) {
            setFallbackImage(storeImage);
            coverFound = true;
            clientLogger.debug('[GameDetail] Steam Store scraping fallback:', storeImage);
            const cacheId = String(game.appid);
            await invoke('save_cover_cache', { gameId: cacheId, imageUrl: storeImage });
          }
        } catch (e2) {
          clientLogger.warn('[GameDetail] Steam Store scraping failed:', String(e2));
        }
      }
      // Fallback GOG: usa API pubblica GOG per copertina
      if (!coverFound && (game.platform === 'GOG' || gameId.startsWith('gog_'))) {
        try {
          const gogId = gameId.replace('gog_', '') || game.storeId?.toString().replace('gog_', '') || '';
          if (gogId) {
            const gogCover = await invoke<string | null>('get_gog_game_cover', { gameId: gogId, gameName: game.title || game.name || null });
            if (gogCover) {
              setFallbackImage(gogCover);
              clientLogger.debug('[GameDetail] ✅ GOG API cover:', gogCover);
              const cacheId = game.id || gameId;
              await invoke('save_cover_cache', { gameId: cacheId, imageUrl: gogCover });
            }
          }
        } catch (e3) {
          clientLogger.warn('[GameDetail] GOG API cover failed:', String(e3));
        }
      }
    } catch (e: unknown) {
      clientLogger.warn('[GameDetail] SteamGridDB fallback failed:', String(e));
    }
  };

  // Traduce la descrizione nella lingua dell'utente
  // `asked`: l'ha chiesta l'utente col pulsante, quindi si prova anche durante la pausa.
  const translateDescription = async (text: string, asked = false) => {
    const saved = loadDescription(text, language);
    if (saved) { setTranslatedDescription(saved); return; }
    if (!asked && descriptionsPaused()) return;
    try {
      const result = await invoke<{ translated_text: string }>('translate_text_simple', {
        text,
        targetLang: language
      });
      // Ignora risposte di errore da MyMemory (limite raggiunto)
      if (result?.translated_text && !result.translated_text.includes('MYMEMORY WARNING')) {
        setTranslatedDescription(result.translated_text);
        saveDescription(text, language, result.translated_text);
      }
    } catch (error: unknown) {
      pauseDescriptions();
      clientLogger.warn('Traduzione descrizione non disponibile:', String(error));
      // Fallback: mostra originale
    }
  };

  const scanGameFiles = async () => {
    if (!game?.installPath) {
      toast.error(t('common.percorsoDiInstallazioneNonDisponibile'));
      return;
    }
    setIsScanning(true);
    setScanProgress(0);
    
    // Animate progress while waiting for real scan
    const progressInterval = setInterval(() => {
      setScanProgress(prev => Math.min(prev + 5, 90));
    }, 300);
    
    try {
      const files = await invoke<string[]>('scan_game_files', { gamePath: game.installPath });
      clearInterval(progressInterval);
      setScanProgress(100);
      
      if (files && files.length > 0) {
        setGame({ ...game, detectedFiles: files });
        toast.success(`Trovati ${files.length} file traducibili`);
      } else {
        toast.info(t('common.nessunFileTraducibileTrovato'));
      }
    } catch (error: unknown) {
      clearInterval(progressInterval);
      clientLogger.error('[GameDetail] Errore scansione:', String(error));
      toast.error(`Errore scansione: ${error}`);
    } finally {
      setTimeout(() => {
        setIsScanning(false);
        setScanProgress(0);
      }, 500);
    }
  };

  // ═══ STRING IT! — entry point: controlli di copia legale, publisher e lingua, poi parte ═══
  // La lingua c'è? Una sola risposta, con la sua fonte (UI-04): la usano
  // l'etichetta della scheda, l'avviso prima di String it e i suoi LED.
  const languagePresence = () => resolveLanguagePresence(targetLang, {
    store: parseStoreLanguages(game?.supported_languages),
    files: detectedLanguages.length > 0 ? detectedLanguages : null,
    unityLocLanguages: translationPlanRef.current?.unity_loc_languages ?? translationPlan?.unity_loc_languages,
  });

  const handleStringIt = async () => {
    if (!game?.installPath) {
      toast.error(t('common.percorsoDiInstallazioneNonDisponibile'));
      return;
    }
    // Gate copia legale: alla prima traduzione chiedi conferma di possesso legale.
    if (!isLegalCopyAcked()) {
      setLegalGateOpen(true);
      return;
    }
    // Whitelist relazioni-publisher: blocco (richiesta publisher) o avviso
    // (localizzazione ufficiale già esistente) prima del flusso. Fail-open.
    try {
      const verdict = matchWhitelist(
        { appId: game.appid, title: game.title || game.name },
        targetLang,
        publisherWhitelistData as PublisherWhitelist
      );
      if (verdict?.blocked) {
        toast.error(t('gameDetail.whitelistBlocked'));
        return;
      }
      if (verdict?.notice) {
        toast.info(t('gameDetail.whitelistOfficialNotice'));
        // non bloccante: il flusso prosegue
      }
    } catch { /* fail-open: la whitelist non deve mai rompere la traduzione */ }
    if (autoTranslateRunningRef.current || autoTranslateActive) return;

    // Il gioco risulta già nella lingua di destinazione: lo si dice PRIMA di
    // partire e sceglie l'utente (su Fobia, il 16/11/2026, il giro partiva
    // senza una parola). È un avviso e non un blocco perché la scansione dei
    // file è un'euristica: un falso positivo qui costa un clic, non il
    // pulsante. Su Unity, quando lo dicono le tabelle o lo store, il giro si
    // ferma già da solo con la sua spiegazione: lì l'avviso sarebbe un doppione.
    {
      const unityLoc = translationPlanRef.current?.unity_loc_languages;
      const unityStops = currentEngine().toLowerCase().includes('unity')
        && hasTargetLanguage(storeLanguages(game), targetLang, unityLoc);
      const { present } = languagePresence();
      if (present && !unityStops && !langPresentAckRef.current) {
        setLangPresentGateOpen(true);
        return;
      }
      langPresentAckRef.current = false;
    }

    // Nessun dialogo «Analisi Predittiva» qui: il workflow generico
    // (`execute_complete_workflow`) rifà comunque l'analisi come primo passo,
    // e un clic in più dentro il clic unico (DELTARUNE, 13/12/2026: «analisi
    // scaduta (662h fa)») non cambiava il risultato. La pagina P.T. resta
    // raggiungibile dalla scheda del gioco.
    void withRunPresence(startAutoTranslate);
  };
  // Sempre l'ultima versione (stato aggiornato) per l'avvio da ?stringit=1.
  stringItRef.current = handleStringIt;

  // Avvio da ?stringit=1 solo quando il piano è arrivato e il motore è noto:
  // partire prima sceglierebbe il ramo sbagliato. Se il piano non arriva entro
  // 8 s si parte comunque (String it sa lavorare anche senza piano).
  useEffect(() => {
    if (!pendingStringIt) return;
    const ready = translationPlan !== null && !isDetectingEngine;
    const fire = () => { setPendingStringIt(false); stringItRef.current?.(); };
    if (ready) { fire(); return; }
    const t = setTimeout(fire, 8000);
    return () => clearTimeout(t);
  }, [pendingStringIt, translationPlan, isDetectingEngine]);

  // ═══ FALLBACK A RUNTIME ═══
  // Quando la strada statica non scrive nulla nel gioco, il gioco non è
  // intraducibile: c'è gs-hook + la pipe GameStringerTranslator. La REGOLA su
  // cosa fare sta in lib/translation/runtime-fallback.ts (con i suoi test);
  // qui si raccolgono i fatti, si chiama la regola e si esegue il piano.
  // Ultimo anello della cascata: quando nemmeno il runtime è andato si passa
  // al metodo che il piano mette dopo. L'OCR non è automatico (serve il gioco
  // a schermo), quindi si propone con un'azione invece di partire da solo.
  const offerMethodAfterRuntime = () => {
    const next = methodAfterRuntime(translationPlanRef.current);
    if (!next || !game) return;
    if (next.kind === 'ocr') {
      const href = ocrTranslatorHref(
        game.title || game.name || '',
        mergeGameLanguages(detectedLanguages, storeLanguages(game)),
        targetLang || language || 'it',
      );
      runToast(t('stringItPlan.ocrOffer'), {
        description: t('stringItPlan.ocrOfferDesc'),
        duration: 15000,
        action: linkAction(t('stringItPlan.openOcr'), href, router.push),
      });
    } else if (next.route) {
      const route = next.route;
      runToast(t(`stringItPlan.methods.${next.id}`), {
        duration: 15000,
        action: { label: t(`stringItPlan.methods.${next.id}`), onClick: () => router.push(route) },
      });
    }
  };

  // La prova a secco (lib/string-it/preflight.ts) ferma il giro prima di
  // scrivere: il suo esito va detto con il verdetto, non con il testo tecnico.
  const PREFLIGHT_KEY = {
    'translator-failed': 'stringItPreflight.translatorFailed',
    unchanged: 'stringItPreflight.unchanged',
    rejected: 'stringItPreflight.rejected',
  } as const;
  const runErrorText = (e: unknown): string => {
    if (!(e instanceof PreflightError) || !e.verdict.reason) return e instanceof Error ? e.message : String(e);
    const v = e.verdict;
    return t(PREFLIGHT_KEY[v.reason!])
      .replace('{tried}', String(v.tried))
      .replace('{accepted}', String(v.accepted))
      + (v.error ? ` (${v.error})` : '');
  };

  const tryRuntimeFallback = async (
    staticOutcome: PatchOutcome,
    counts: { injected?: number | null; total?: number | null },
    cause: FallbackCause = 'engine-unsupported',
  ): Promise<RunReport | null> => {
    if (!game?.installPath) return null;

    // Nome dell'eseguibile: stessa scala di ripieghi del percorso di patch.
    let exeName: string | undefined = game.detectedFiles?.find((f: string) => f.endsWith('.exe'));
    if (!exeName) {
      try {
        const exeList = await invoke<string[]>('find_executables_in_folder', {
          folderPath: game.installPath,
        });
        if (exeList?.length) exeName = exeList[0];
      } catch { /* resta undefined → blocker 'unknown-process' */ }
    }

    let hookAvailable = false;
    let processRunning = false;
    try {
      const status = await invoke<{ available: boolean; process_running: boolean }>(
        'gs_hook_status',
        { processName: exeName ?? null },
      );
      hookAvailable = status.available;
      processRunning = status.process_running;
    } catch (e: unknown) {
      clientLogger.warn('[RuntimeFallback] gs_hook_status fallito:', String(e));
    }

    const plan = planRuntimeFallback({
      staticOutcome,
      // `available` è già false fuori da Windows (vedi lo stub): un solo fatto
      // da guardare invece di due che possono contraddirsi.
      isWindows: hookAvailable || processRunning,
      hookAvailable,
      processName: exeName ?? null,
      processRunning,
      // Anti-cheat: il piano vieta ogni iniezione nel processo del gioco.
      antiCheatBlocked: Boolean(findMethod(translationPlanRef.current, 'runtime-hook')?.blocked_by),
    });

    const report = buildRunReport({
      gameTitle: game.title || game.name || '',
      engine: game.engine || engineInfo?.engine || null,
      staticOutcome,
      stringsInjected: counts.injected ?? null,
      stringsTotal: counts.total ?? null,
      plan,
      cause,
    });

    // Il report per gioco finisce nella cronologia: dice cosa è entrato nel
    // gioco e quale strada ci ha provato, non quanti stadi hanno detto verde.
    // «Patch creata» solo se nel gioco è entrato qualcosa: un giro fallito
    // alzava il contatore PATCH senza aver scritto un file (Fobia, 15/11/2026).
    const gameName = game.name || game.title || '';
    const summary = summarizeRunReport(report);
    if (runReportWroteToGame(report)) {
      void activityHistory.trackPatch(gameName, game.appid?.toString(), summary);
    } else {
      void activityHistory.trackAttempt(gameName, game.appid?.toString(), summary);
    }

    if (plan.action === 'none') return report;

    // Il passo runtime entra nel riepilogo, col suo esito o col motivo per
    // cui non è stato eseguito: il toast sparisce, il riepilogo resta.
    const showRuntimeStep = (injected?: boolean) => {
      const step = runtimeStepFor(report, injected);
      if (!step) return;
      const label = t('stringItPlan.methods.runtime-hook');
      setAutoTranslateSteps(prev => [
        ...prev.filter(s => s.label !== label),
        { label, status: step.status, detail: t(step.detailKey) },
      ]);
    };

    if (plan.action === 'unavailable' || plan.action === 'await-launch') {
      showRuntimeStep();
      runToast.info(t(report.nextStepKey));
      offerMethodAfterRuntime();
      return report;
    }

    // plan.action === 'inject'
    toast.loading(t(report.nextStepKey), { id: 'gs-runtime-fallback' });
    try {
      const res = await invoke<{ success: boolean; message: string }>('inject_gs_hook', {
        processName: plan.processName,
        // Fa pubblicare al hook i fotogrammi in memoria condivisa, così la
        // traduzione live può prenderli da dentro il gioco invece che dallo
        // schermo — dove finirebbero i pixel di qualunque finestra stia davanti.
        // Va deciso QUI perché la DLL legge l'interruttore quando installa gli
        // hook: accenderlo dopo non avrebbe effetto sul gioco già agganciato.
        shareFrames: true,
      });
      showRuntimeStep(res.success);
      if (res.success) {
        runToast.success(t('gameDetail.runtimeFallbackReady'), { id: 'gs-runtime-fallback' });
      } else {
        runToast.error(t('gameDetail.runtimeFallbackFailed'), {
          id: 'gs-runtime-fallback',
          description: res.message.slice(0, 180),
        });
        offerMethodAfterRuntime();
      }
    } catch (e: unknown) {
      showRuntimeStep(false);
      runToast.error(t('gameDetail.runtimeFallbackFailed'), {
        id: 'gs-runtime-fallback',
        description: String(e).slice(0, 180),
      });
      offerMethodAfterRuntime();
    }
    return report;
  };

  // ═══ AUTO-TRANSLATE ONE-CLICK FLOW ═══
  const autoTranslateRunningRef = useRef(false);
  // Ogni messaggio della corsa resta anche nel pannello risultato, non solo nel toast.
  const runToast = recordingToast(toast, (entry) => {
    setLastRun(prev => {
      const next = appendEntry(prev ?? { startedAt: Date.now(), entries: [] }, entry);
      if (gameId) saveRunResult(gameId, next);
      return next;
    });
  });

  // Come vedere la traduzione nel gioco: resta nel referto della corsa.
  const recordDisplayHint = (display: DisplayHint) => {
    setLastRun(prev => {
      const next = { ...(prev ?? { startedAt: Date.now(), entries: [] }), display };
      if (gameId) saveRunResult(gameId, next);
      return next;
    });
  };

  // I numeri della corsa vanno nel referto, che li mostra contro la soglia del
  // 95% (UI-01). Quasi tutti i rami chiudono con setAutoTranslateResult;
  // Danganronpa, Hendrix, Godot e i metodi statici Unity e Unreal (tabella
  // delle lingue) no, e chiamano recordRunCounts da sé.
  const recordRunCounts = (extracted: number, written: number, model?: string, extra?: Pick<RunCounts, 'unchanged' | 'byCause'> & { sample?: SamplePair[] }) => {
    if (!(extracted > 0)) return;
    setLastRun(prev => {
      // Alcuni rami passano di qui due volte: la seconda, senza invariate né cause,
      // non deve cancellare quelle già segnate per gli stessi numeri.
      const same = prev?.counts?.extracted === extracted && prev.counts.written === written ? prev.counts : undefined;
      const counts: RunCounts = { ...same, extracted, written, ...(extra?.unchanged ? { unchanged: extra.unchanged } : {}), ...(extra?.byCause ? { byCause: extra.byCause } : {}) };
      const next = { ...(prev ?? { startedAt: Date.now(), entries: [] }), counts, ...(model ? { model } : {}), ...(extra?.sample?.length ? { sample: extra.sample } : {}) };
      if (gameId) saveRunResult(gameId, next);
      return next;
    });
  };
  useEffect(() => {
    const r = autoTranslateResult;
    if (!r || r.verification?.runtimeOnly) return;
    recordRunCounts(r.verification?.stringsTotal ?? r.stringsTotal, r.verification?.stringsWritten ?? r.stringsTranslated, undefined, r.byCause ? { byCause: r.byCause } : undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoTranslateResult, gameId]);

  // AR-01, regola scelta da Davide il 19/12/2026: un metodo che non ha niente
  // da scrivere, o che la sonda del piano ha escluso, passa al metodo
  // successivo del piano (l'aggancio a runtime, e da lì l'OCR). Un errore vero
  // invece ferma la corsa: niente runtime sopra una scrittura andata male, e il
  // pannello della corsa offre il ripristino.
  const passToNextMethod = (id: MethodId, why: string, toastId?: string | number) => {
    clientLogger.info(`[StringIt] ${id}: niente da scrivere (${why}), si passa al metodo successivo`);
    runToast.info(t('stringItPlan.nothingNext').replace('{method}', t(`stringItPlan.methods.${id}`)), {
      description: why.slice(0, 180),
      ...(toastId !== undefined ? { id: toastId } : {}),
    });
    setAutoTranslateBusy(false);
    setAutoTranslateProgress('');
    autoTranslateRunningRef.current = false;
    void tryRuntimeFallback('failure', { injected: 0 }, 'engine-unsupported');
  };
  /** Il piano ha escluso il metodo: si passa al successivo senza provarlo. */
  const skippedByPlan = (id: MethodId): boolean => {
    const reason = findMethod(translationPlanRef.current, id)?.skip_reason;
    if (!reason) return false;
    passToNextMethod(id, t(skipReasonKey(reason)));
    return true;
  };

  useEffect(() => { reportRunProgress(autoTranslateProgress); }, [autoTranslateProgress]);
  const startAutoTranslate = async () => {
    if (!game?.installPath) {
      runToast.error(t('common.percorsoDiInstallazioneNonDisponibile'));
      return;
    }
    // Guard anti-doppio-click + feedback pulsante valido per OGNI motore (anche i rami
    // con return anticipato: Hendrix/Ren'Py/RPG). Reset garantito nei rispettivi finally.
    if (autoTranslateBusy || autoTranslateRunningRef.current) return;
    autoTranslateRunningRef.current = true;
    autoTranslateStartedAtRef.current = Date.now();
    {
      const fresh: RunResult = { startedAt: autoTranslateStartedAtRef.current, entries: [] };
      setLastRun(fresh);
      if (gameId) saveRunResult(gameId, fresh);
    }
    setAutoTranslateBusy(true);
    setAutoTranslateProgress('');

    // Il piano arriva qualche secondo dopo l'apertura della pagina (su Unity
    // legge tutto data.unity3d). Premuto prima, il pulsante sceglierebbe il
    // metodo senza piano e salterebbe quelli che solo il piano conosce.
    if (!translationPlanRef.current) {
      try {
        storePlan(await fetchTranslationPlan(game.installPath, planHint));
      } catch (e: unknown) {
        clientLogger.warn('[StringIt] piano non disponibile:', String(e));
      }
    }

    // Piano, lingua e scelta cloud/locale restano nel referto su disco (AR-04),
    // con la foto della cartella che il ripristino confronta.
    {
      const snapshot = gameId && game.installPath
        ? await snapshotGameFolder(gameId, game.installPath).catch((e: unknown) => {
          clientLogger.warn('[StringIt] foto della cartella non riuscita:', String(e));
          return null;
        })
        : null;
      const plan = translationPlanRef.current;
      const eng = currentEngine().toLowerCase();
      const be = BACKEND_ENGINES.find(b => engineMatches(eng, b)) as BackendEngine | undefined;
      setLastRun(prev => {
        const next: RunResult = {
          ...(prev ?? { startedAt: Date.now(), entries: [] }),
          ...(plan ? { plan: summarizePlan(plan) } : {}),
          targetLang: (targetLang || language || 'it').toLowerCase(),
          ...(be ? { backend: getTranslationBackend(be) } : {}),
          ...(snapshot ? { snapshot } : {}),
        };
        if (gameId) saveRunResult(gameId, next);
        return next;
      });
    }

    // ── Danganronpa DR1 (Spike Chunsoft, WAD AGAR) ──
    // Regola: UN pulsante. estrai (contratto rebuild) → traduci offline con
    // checkpoint → rebuild WAD in Rust con verifica interna. Stop dal widget.
    {
      const engD = currentEngine().toLowerCase();
      if (engineMatches(engD, 'danganronpa')) {
        const tgt = (targetLang || language || 'it').toLowerCase();
        // catturata come const: il narrowing del guard non entra nelle closure
        const gPath: string = game.installPath;
        const dTracker = startHeroTracking(progress, {
          engineId: 'danganronpa', engineLabel: 'Danganronpa', gamePath: gPath,
          gameId: game.id || game.appid?.toString() || gameId, gameName: game.name || game.title,
          gameImage: game.headerImage || game.coverUrl, sourceLang: 'en', targetLang: tgt,
          opTitle: t('heroJob.jobTitle').replace('{name}', game.name || game.title || 'Danganronpa'),
          opDesc: t('heroJob.jobDescBg').replace('{engine}', 'Danganronpa'),
          canCancel: true,
          onCancel: () => requestDanganronpaStop(gPath),
        });
        if (!dTracker) {
          runToast.info(t('heroJob.alreadyRunning'));
          setAutoTranslateBusy(false); autoTranslateRunningRef.current = false;
          return;
        }
        const toastId = runToast.loading(t('gameDetail.dr1Extracting'));
        try {
          // Il lavoro lo fa l'esecutore (AR-01); qui restano tracker e messaggi.
          const outcome = await danganronpaExecutor.run({
            gamePath: gPath,
            targetLang: tgt,
            // passata SEMPRE esplicita: così il pulsante e il codice non
            // possono divergere (è il bug che su Ren'Py mandò una run notturna
            // sul locale mentre credevamo di usare il cloud)
            backend: dr1Backend,
            gameId: String(game?.appid ?? game?.name ?? ''),
            onProgress: (p) => {
              if (p.phase === 'translate') {
                runToast.loading(
                  t('gameDetail.dr1Translating').replace('{done}', String(p.done)).replace('{total}', String(p.total)),
                  { id: toastId }
                );
                dTracker.onProgress(p.done, p.total);
              } else if (p.phase === 'rebuild') {
                runToast.loading(t('gameDetail.dr1Rebuilding'), { id: toastId });
              }
            },
          });
          if (outcome.kind === 'error') throw outcome.error;
          if (outcome.kind === 'nothing') {
            await dTracker.fail(new Error(outcome.reason));
            passToNextMethod('danganronpa-wad', outcome.reason, toastId);
            return;
          }
          const r = outcome.report!;
          await dTracker.done(r.totalTranslated, r.total);
          recordRunCounts(outcome.extracted, outcome.written, outcome.model, outcome);
          const detail = r.rebuild
            ? `${r.totalTranslated}/${r.total} · ${r.rebuild.wads_rebuilt.join(', ')} · ${r.rebuild.strings_written} nel WAD · verifica ${r.rebuild.verified_sample}/${r.rebuild.verified_sample_total}`
            : `${r.totalTranslated}/${r.total}`;
          if (r.stopped) {
            runToast.warning(t('gameDetail.dr1Stopped'), { id: toastId, description: detail });
          } else {
            runToast.success(t('gameDetail.dr1Done'), { id: toastId, description: detail });
          }
        } catch (e) {
          await dTracker.fail(e);
          runToast.error(t('gameDetail.dr1Error'), { id: toastId, description: runErrorText(e).slice(0, 180) });
        } finally {
          setAutoTranslateBusy(false);
          setAutoTranslateProgress('');
          autoTranslateRunningRef.current = false;
        }
        return;
      }
    }

    // ── Hendrix_Localization (RPG Maker MV/MZ con game_messages.csv) ──
    // Via CSV nativa del gioco: riempiamo la colonna lingua, abilitiamo il plugin
    // e registriamo la lingua. Non invasivo (nessun .json toccato).
    {
      const engH = currentEngine().toLowerCase();
      if (engineMatches(engH, 'hendrix')) {
        if (skippedByPlan('hendrix-csv')) return;
        const tgt = (targetLang || language || 'it').toLowerCase();
        // Tracking trasversale: guardia + progress globale + tray + Progetti
        const hTracker = startHeroTracking(progress, {
          engineId: 'hendrix', engineLabel: 'Hendrix', gamePath: game.installPath,
          gameId: game.id || game.appid?.toString() || gameId, gameName: game.name || game.title,
          gameImage: game.headerImage || game.coverUrl, sourceLang: 'en', targetLang: tgt,
          opTitle: t('heroJob.jobTitle').replace('{name}', game.name || game.title || 'Hendrix'),
          opDesc: t('heroJob.jobDescBg').replace('{engine}', 'Hendrix'),
        });
        if (!hTracker) {
          runToast.info(t('heroJob.alreadyRunning'));
          setAutoTranslateBusy(false); autoTranslateRunningRef.current = false;
          return;
        }
        const toastId = runToast.loading(t('gameDetail.loadingHendrixExtract'));
        try {
          // Il lavoro lo fa l'esecutore (AR-01); qui restano tracker e messaggi.
          const outcome = await hendrixExecutor.run({
            gamePath: game.installPath,
            targetLang: tgt,
            gameId: game.id || (game.appid ? String(game.appid) : undefined),
            backend: hxBackendChoice,
            onProgress: (p) => {
              if (p.phase === 'translate') { runToast.loading(`Hendrix: traduzione ${p.done}/${p.total}... (ripresa salvata)`, { id: toastId }); hTracker.onProgress(p.done, p.total); }
              else if (p.phase === 'apply') runToast.loading(t('gameDetail.loadingHendrixApply'), { id: toastId });
              else if (p.phase === 'enable') runToast.loading(t('gameDetail.loadingHendrixEnable'), { id: toastId });
            },
          });
          if (outcome.kind === 'error') throw outcome.error;
          if (outcome.kind === 'nothing') {
            await hTracker.fail(new Error(outcome.reason));
            passToNextMethod('hendrix-csv', outcome.reason, toastId);
            return;
          }
          await hTracker.done(outcome.written, outcome.extracted);
          recordRunCounts(outcome.extracted, outcome.written, outcome.model, outcome);
          runToast.success(`Tradotto: ${outcome.written}/${outcome.extracted} stringhe in ${hendrixLanguageName(tgt)}. Rilancia il gioco.`, { id: toastId });
        } catch (e) {
          await hTracker.fail(e);
          runToast.error(t('gameDetail.errHendrix'), { id: toastId, description: runErrorText(e) });
        } finally {
          setAutoTranslateBusy(false);
          setAutoTranslateProgress('');
          autoTranslateRunningRef.current = false;
        }
        return;
      }
    }

    // ── Ren'Py (visual novel) → pipeline file-based nativa ───────────
    // Estrae le .rpy, traduce via LLM offline e genera la cartella game/tl/<lang>/:
    // blocco `strings` per la UI + filtro runtime say_menu_text_filter per i
    // dialoghi (vedi generate_renpy_translation). Non invasivo: Ren'Py carica la
    // traduzione nativamente quando il giocatore seleziona la lingua.
    {
      const engR = currentEngine().toLowerCase();
      if (engineMatches(engR, 'renpy')) {
        // La sonda del piano non ha trovato copioni .rpy (solo .rpyc
        // compilati): l'estrazione non avrebbe nulla. Si va al runtime.
        if (skippedByPlan('renpy-tl')) return;
        const tgt = (targetLang || language || 'it').toLowerCase();
        const t0 = Date.now();
        // Esperienza "hero": stati chiari nel pannello stepper (non solo toast).
        const rpSteps = [
          { label: "📂 Estrazione stringhe (.rpy)", status: 'pending' as const },
          { label: "📖 Glossario & voci personaggio", status: 'pending' as const },
          { label: "✨ Traduzione AI", status: 'pending' as const },
          { label: "🩹 Generazione file tl/", status: 'pending' as const },
        ];
        const rpStep = (idx: number, status: 'running' | 'done' | 'error', detail?: string) =>
          setAutoTranslateSteps(prev => prev.map((s, i) => i === idx ? { ...s, status, detail } : i < idx ? { ...s, status: 'done' } : s));
        // Tracking trasversale: guardia + progress globale + tray + Progetti
        const rpTracker = startHeroTracking(progress, {
          engineId: 'renpy', engineLabel: "Ren'Py", gamePath: game.installPath,
          gameId: game.id || game.appid?.toString() || gameId, gameName: game.name || game.title,
          gameImage: game.headerImage || game.coverUrl, sourceLang: 'en', targetLang: tgt, provider: renpyBackend,
          opTitle: t('heroJob.jobTitle').replace('{name}', game.name || game.title || "Ren'Py"),
          opDesc: t('heroJob.jobDescBg').replace('{engine}', "Ren'Py"),
          // Annulla sul widget globale: sopravvive al cambio pagina, come per
          // Visionaire. Ferma tra un blocco e l'altro, salva il checkpoint e
          // genera comunque i tl/ con quanto tradotto.
          canCancel: true,
          onCancel: stopRenpyRun,
        });
        if (!rpTracker) {
          runToast.info(t('heroJob.alreadyRunning'));
          setAutoTranslateBusy(false); autoTranslateRunningRef.current = false;
          return;
        }
        setAutoTranslateError(null);
        setAutoTranslateResult(null);
        setAutoTranslateSteps([...rpSteps]);
        setAutoTranslateActive(true);
        try {
          // Il lavoro lo fa l'esecutore (AR-01); qui restano passi, tracker e messaggi.
          const outcome = await renpyExecutor.run({
            gamePath: game.installPath,
            targetLang: tgt,
            gameId: game.id || (game.appid ? String(game.appid) : undefined),
            // Esplicito, mai implicito: prima dell'08/08/2026 questo chiamante
            // non passava `backend` e la scelta restava sepolta in localStorage.
            backend: renpyBackend,
            limit: renpyTestBatch ? RENPY_TEST_BATCH_SIZE : undefined,
            onProgress: (p) => {
              if (p.phase === 'extract') rpStep(0, 'running');
              else if (p.phase === 'glossary') { rpStep(0, 'done'); rpStep(1, 'running'); }
              else if (p.phase === 'translate') {
                rpStep(1, 'done');
                rpStep(2, 'running', `${p.done}/${p.total}`);
                setAutoTranslateProgress(p.total ? `${p.done}/${p.total}` : '');
                rpTracker.onProgress(p.done, p.total);
              } else if (p.phase === 'generate') { rpStep(2, 'done'); rpStep(3, 'running'); }
              else if (p.phase === 'done') rpStep(3, 'done');
            },
          });
          if (outcome.kind === 'error') throw outcome.error;
          if (outcome.kind === 'nothing') {
            rpStep(0, 'error', outcome.reason);
            await rpTracker.fail(new Error(outcome.reason));
            passToNextMethod('renpy-tl', outcome.reason);
            return;
          }
          if (!outcome.report) throw new Error(outcomeReason(outcome));
          const r = outcome.report;
          recordRunCounts(r.total, r.translated, outcome.model, outcome);
          rpStep(3, 'done', `${r.translated}/${r.total} stringhe${r.glossaryTerms ? ` · glossario ${r.glossaryTerms}` : ''}${r.voiceProfiles ? ` · voci ${r.voiceProfiles}` : ''}`);
          // Percentuale ed errori si misurano su ciò che è stato TENTATO in
          // questa passata, non sul copione intero. Con un lotto di prova (o
          // dopo un checkpoint) il vecchio calcolo diceva «0% riuscito, 83.340
          // errori» su 149 stringhe tradotte bene: due cifre false nello stesso
          // banner. Le 83.340 non erano errori — non erano mai state tentate.
          // Famiglia [fallimenti-muti] al contrario: qui un successo veniva
          // riportato come disastro, e la cura è la stessa — misurare la cosa
          // giusta invece di dividere per il numero più grande a portata.
          const attempted = r.attempted ?? r.total;
          const accepted = r.accepted ?? r.translated;
          setAutoTranslateResult({
            successRate: attempted ? Math.round((100 * accepted) / attempted) : 0,
            duration: Math.round((Date.now() - t0) / 60000), // MINUTI: il banner scrive "min" (il 03/08 mostrava 11731 "min" che erano secondi)
            deliverables: 1,
            errors: Math.max(0, attempted - accepted),
            engine: "Ren'Py",
            targetLang: tgt,
            stringsTranslated: r.translated,
            stringsTotal: r.total,
            // Questo percorso ha già scritto i file di traduzione: senza
            // `verification` il wizard lo tratterebbe come "non verificato" e
            // direbbe che il gioco è rimasto com'era, che è falso.
            verification: {
              checked: 1, verified: r.translated > 0 ? 1 : 0, missing: [],
              verifiedNames: r.translated > 0 ? ["Ren'Py"] : [],
              stringsWritten: r.translated, runtimeOnly: false,
            },
          });
          await rpTracker.done(r.translated, r.total);
          // Il "cosa faccio adesso" deve dire la verità sul gioco che ha
          // davanti. Se la pipeline ha scritto game/gs_language.rpy la lingua
          // si accende da sola e mandare l'utente a cercare un menu lingue
          // che NON ESISTE è il modo migliore per fargli credere che non abbia
          // funzionato niente (è esattamente com'è andata l'08/08 a mano).
          const selfActivating = typeof r.files === 'string' && r.files.includes('gs_language.rpy');
          const next = selfActivating
            ? `Avvia il gioco: la lingua si attiva da sola.`
            : `Avvia il gioco e seleziona ${tgt.toUpperCase()} dal menu delle lingue.`;
          const identicalNote = r.identical ? ` (${r.identical} invariate: uguali in ${tgt.toUpperCase()})` : '';
          if (r.stopped) {
            runToast.info(
              `Ren'Py: fermato a ${r.translated}/${r.total} stringhe${identicalNote}. ` +
              `I file tl/ sono stati generati lo stesso — riavviando riprende da qui. ${next}`
            );
          } else {
            runToast.success(`Ren'Py: ${r.translated}/${r.total} stringhe tradotte${identicalNote}. ${next}`);
          }
        } catch (e) {
          rpStep(2, 'error', String(e));
          // Il suggerimento deve seguire il backend scelto: dire "Ollama è
          // avviato?" a chi sta usando il cloud manda a cercare nel posto
          // sbagliato (e viceversa).
          setAutoTranslateError(
            `Ren'Py: ${String(e)} — ${renpyBackend === 'cloud'
              ? 'chiave API e credito sono a posto nelle Impostazioni?'
              : 'Ollama è avviato?'}`
          );
          await rpTracker.fail(e);
          runToast.error(t('gameDetail.errRenpy'), { description: String(e) });
        } finally {
          setAutoTranslateBusy(false);
          setAutoTranslateProgress('');
          autoTranslateRunningRef.current = false;
        }
        return;
      }
    }

    // ── Visionaire Studio (.vis / game.veb) → pipeline file-based nativa ──
    // Estrae le stringhe dal binario, traduce via Ollama e applica con
    // patch_vis_strings (backup .gs_bak automatico). Checkpoint/resume su idb.
    {
      const engV = currentEngine().toLowerCase();
      if (engineMatches(engV, 'visionaire')) {
        if (skippedByPlan('visionaire-vis')) return;
        const tgt = (targetLang || language || 'it').toLowerCase();
        const t0 = Date.now();
        // catturata come const: il narrowing del guard non entra nelle closure
        const vPath: string = game.installPath;
        // ⛔ PRIMA: «cloud se esiste una API key, altrimenti Ollama» — dedotto,
        //    mai chiesto. Avere una chiave configurata NON vuol dire volerla
        //    spendere su questo gioco, e l'utente non poteva forzare il locale
        //    in nessun modo. Dal 10/08 la scelta è SUA (BackendPicker qui
        //    accanto, oppure l'impostazione generale): si legge, non si indovina.
        const visBackend: TranslationBackend = visBackendChoice;
        const vSteps = [
          { label: `📂 ${t('heroJob.stepScan')}`, status: 'pending' as const },
          { label: `📜 ${t('heroJob.stepExtract')}`, status: 'pending' as const },
          { label: `✨ ${visBackend === 'cloud' ? t('heroJob.stepTranslateCloud') : t('heroJob.stepTranslateOllama')}`, status: 'pending' as const },
          { label: `🩹 ${t('heroJob.stepApplyPatch')}`, status: 'pending' as const },
        ];
        const vStep = (idx: number, status: 'running' | 'done' | 'error', detail?: string) =>
          setAutoTranslateSteps(prev => prev.map((s, i) => i === idx ? { ...s, status, detail } : i < idx ? { ...s, status: 'done' } : s));
        // ⭐ Tracking trasversale, come ogni altro motore hero. Fino al
        // 24/08/2026 questo ramo si apriva l'operazione di progresso a mano,
        // con guardia e badge tray propri — era l'unico `progress.startOperation`
        // diretto del file. Funzionava, ma saltava l'unica cosa che il tracker
        // fa e che a mano nessuno rifaceva: il report al database di
        // compatibilità. Ogni traduzione Visionaire finiva fuori dai dati, e il
        // «funziona nel N% delle run» di questo motore restava fermo a zero run.
        // Il tracker era già stato scritto per accoglierlo: `canCancel`/`onCancel`
        // esistono in HeroTrackMeta proprio per assorbire lo stop di Visionaire
        // (vedi il commento lì), ma il ramo non era mai stato spostato.
        const visTracker = startHeroTracking(progress, {
          engineId: 'visionaire', engineLabel: 'Visionaire Studio', gamePath: vPath,
          gameId: game.id || game.appid?.toString() || gameId, gameName: game.name || game.title,
          gameImage: game.headerImage || game.coverUrl, targetLang: tgt,
          opTitle: t('heroJob.jobTitle').replace('{name}', game.name || game.title || 'Visionaire'),
          opDesc: t('heroJob.jobDescBg').replace('{engine}', `Visionaire Studio · ${visBackend === 'cloud' ? 'Cloud' : 'Ollama'}`),
          // Il pulsante Annulla del widget ferma il job TRA un blocco e
          // l'altro: checkpoint salvato (disco+idb) e patch parziale
          // applicata. Fino al 03/08/2026 l'unico stop era chiudere la app.
          canCancel: true,
          onCancel: () => {
            import('@/lib/visionaire-translate')
              .then(m => m.requestVisionaireStop(vPath))
              .catch(() => {});
          },
        });
        if (!visTracker) {
          runToast.info(t('heroJob.alreadyRunning'));
          setAutoTranslateBusy(false); autoTranslateRunningRef.current = false;
          return;
        }
        setAutoTranslateError(null);
        setAutoTranslateResult(null);
        setAutoTranslateSteps([...vSteps]);
        setAutoTranslateActive(true);
        try {
          // Il lavoro lo fa l'esecutore (AR-01); qui restano tracker e messaggi.
          const outcome = await visionaireExecutor({
            gameName: game.name || game.title,
            gameImage: game.headerImage || game.coverUrl,
          }).run({
            gamePath: game.installPath,
            targetLang: tgt,
            backend: visBackend,
            gameId: game.id || game.appid?.toString() || gameId,
            onProgress: (p) => {
              // setStage dice al tracker a che punto della pipeline siamo: se la
              // run fallisce, il database riceve lo step VERO invece della stima
              // ('extract' → 'translate' al primo progresso). Qui le fasi sono
              // note, quindi non c'è ragione di farlo indovinare.
              if (p.phase === 'scan') { visTracker.setStage('scan'); vStep(0, 'running'); }
              else if (p.phase === 'extract') { visTracker.setStage('extract'); vStep(0, 'done'); vStep(1, 'running'); }
              else if (p.phase === 'translate') {
                vStep(1, 'done');
                vStep(2, 'running', `${p.done}/${p.total}`);
                setAutoTranslateProgress(p.total ? `${p.done}/${p.total}` : '');
                visTracker.onProgress(p.done, p.total);
              } else if (p.phase === 'apply') { visTracker.setStage('patch'); vStep(2, 'done'); vStep(3, 'running'); }
              else if (p.phase === 'done') vStep(3, 'done');
            },
          });
          if (outcome.kind === 'error') throw outcome.error;
          if (outcome.kind === 'nothing') {
            vStep(1, 'error', outcome.reason);
            await visTracker.fail(new Error(outcome.reason));
            passToNextMethod('visionaire-vis', outcome.reason);
            return;
          }
          const r = outcome.report!;
          // Anche una corsa annullata ha scritto la patch parziale: i numeri e
          // il modello vanno nel referto come per Ren'Py e Danganronpa.
          recordRunCounts(outcome.extracted, outcome.written, outcome.model, outcome);
          if (r.rejects?.length && gameId) {
            void invoke('save_run_rejects', { gameKey: gameId, startedAt: autoTranslateStartedAtRef.current, lines: r.rejects })
              .catch((e: unknown) => clientLogger.warn('[StringIt] scarti non salvati:', String(e)));
          }
          if (r.stopped) {
            // Interrotto dall'utente col pulsante Annulla: NON è né un
            // successo da wizard né un errore — il lavoro è nel checkpoint
            // e la patch parziale è applicata. Si chiude sobri.
            vStep(2, 'done', `${r.translated}/${r.total} — ${t('heroJob.stoppedByUser')}`);
            await visTracker.stopped(r.translated, r.total);
            runToast.info(t('heroJob.stoppedToast').replace('{n}', String(r.translated)).replace('{total}', String(r.total)));
            return;
          }
          vStep(3, 'done', `${r.translated}/${r.total} stringhe`);
          setAutoTranslateResult({
            successRate: r.total ? Math.round((100 * r.translated) / r.total) : 0,
            duration: Math.round((Date.now() - t0) / 60000), // MINUTI: il banner scrive "min" (il 03/08 mostrava 11731 "min" che erano secondi)
            deliverables: 1,
            errors: Math.max(0, r.total - r.translated),
            engine: 'Visionaire Studio',
            targetLang: tgt,
            stringsTranslated: r.translated,
            stringsTotal: r.total,
            verification: {
              checked: 1, verified: r.translated > 0 ? 1 : 0, missing: [],
              verifiedNames: r.translated > 0 ? ['Visionaire Studio'] : [],
              stringsWritten: r.translated, runtimeOnly: false,
            },
          });
          await visTracker.done(r.translated, r.total);
          runToast.success(t('heroJob.visDone').replace('{n}', String(r.translated)).replace('{total}', String(r.total)));
        } catch (e) {
          vStep(2, 'error', runErrorText(e));
          const hint = visBackend === 'cloud' ? t('heroJob.hintApiKey') : t('heroJob.hintOllama');
          const _detail = runErrorText(e) || '';
          const _full = `${t('heroJob.visError').replace('{hint}', hint)}${_detail ? ' — ' + _detail : ''}`;
          clientLogger.error('[Visionaire] traduzione fallita:', e);
          setAutoTranslateError(_full);
          await visTracker.fail(new Error(_full));
          runToast.error(t('heroJob.visError').replace('{hint}', hint), { description: runErrorText(e) });
        } finally {
          setAutoTranslateBusy(false);
          setAutoTranslateProgress('');
          autoTranslateRunningRef.current = false;
        }
        return;
      }
    }

    // ── TyranoScript / Electron VN → pipeline hero file-based (.ks in app.asar) ──
    // Estrae le stringhe dai file .ks con extract_tyrano_strings, traduce via
    // cloud/Ollama e applica con apply_tyrano_patch (backup app.asar.bak
    // automatico). Stesso trigger della strategia (riga detection): tyrano/nw.js/electron.
    {
      const engT = currentEngine().toLowerCase();
      if (engineMatches(engT, 'tyrano')) {
        if (skippedByPlan('tyrano-asar')) return;
        const tgt = (targetLang || language || 'it').toLowerCase();
        const t0 = Date.now();
        // Come Visionaire: la scelta è dell'utente, non dedotta dalla presenza
        // di una API key (vedi il commento nel ramo Visionaire).
        const tyBackend: TranslationBackend = tyBackendChoice;
        const tySteps = [
          { label: `🔍 ${t('heroJob.tyranoStepDetect')}`, status: 'pending' as const },
          { label: `📂 ${t('heroJob.tyranoStepExtract')}`, status: 'pending' as const },
          { label: `✨ ${tyBackend === 'cloud' ? t('heroJob.stepTranslateCloud') : t('heroJob.stepTranslateOllama')}`, status: 'pending' as const },
          { label: `🩹 ${t('heroJob.tyranoStepApply')}`, status: 'pending' as const },
        ];
        const tyStep = (idx: number, status: 'running' | 'done' | 'error', detail?: string) =>
          setAutoTranslateSteps(prev => prev.map((s, i) => i === idx ? { ...s, status, detail } : i < idx ? { ...s, status: 'done' } : s));
        // Tracking trasversale: guardia + progress globale + tray + Progetti
        const tyTracker = startHeroTracking(progress, {
          engineId: 'tyranoscript', engineLabel: 'TyranoScript', gamePath: game.installPath,
          gameId: game.id || game.appid?.toString() || gameId, gameName: game.name || game.title,
          gameImage: game.headerImage || game.coverUrl, sourceLang: 'ja', targetLang: tgt,
          opTitle: t('heroJob.jobTitle').replace('{name}', game.name || game.title || 'TyranoScript'),
          opDesc: t('heroJob.jobDescBg').replace('{engine}', `TyranoScript · ${tyBackend === 'cloud' ? 'Cloud' : 'Ollama'}`),
        });
        if (!tyTracker) {
          runToast.info(t('heroJob.alreadyRunning'));
          setAutoTranslateBusy(false); autoTranslateRunningRef.current = false;
          return;
        }
        setAutoTranslateError(null);
        setAutoTranslateResult(null);
        setAutoTranslateSteps([...tySteps]);
        setAutoTranslateActive(true);
        // Import fuori dal try: le costanti d'errore servono anche nel catch.
        const tyMod = await import('@/lib/tyrano-translate');
        const { TYRANO_ERR_NO_ASAR, TYRANO_ERR_NO_STRINGS } = tyMod;
        try {
          // Il lavoro lo fa l'esecutore (AR-01); qui restano tracker e messaggi.
          const outcome = await tyranoExecutor.run({
            gamePath: game.installPath,
            targetLang: tgt,
            backend: tyBackend,
            onProgress: (p) => {
              if (p.phase === 'detect') tyStep(0, 'running');
              else if (p.phase === 'extract') { tyStep(0, 'done'); tyStep(1, 'running'); }
              else if (p.phase === 'translate') {
                tyStep(1, 'done');
                tyStep(2, 'running', `${p.done}/${p.total}`);
                setAutoTranslateProgress(p.total ? `${p.done}/${p.total}` : '');
                tyTracker.onProgress(p.done, p.total);
              } else if (p.phase === 'apply') { tyStep(2, 'done'); tyStep(3, 'running'); }
              else if (p.phase === 'done') tyStep(3, 'done');
            },
          });
          if (outcome.kind === 'error') throw outcome.error;
          if (outcome.kind === 'nothing') {
            const why = outcome.reason.includes(TYRANO_ERR_NO_ASAR) ? t('heroJob.tyranoNoAsar') : t('heroJob.tyranoNoStrings');
            tyStep(1, 'error', why);
            await tyTracker.fail(new Error(why));
            passToNextMethod('tyrano-asar', why);
            return;
          }
          const r = outcome.report!;
          tyStep(3, 'done', `${r.applied}/${r.total}`);
          setAutoTranslateResult({
            successRate: r.total ? Math.round((100 * r.translated) / r.total) : 0,
            duration: Math.round((Date.now() - t0) / 60000), // MINUTI: il banner scrive "min" (il 03/08 mostrava 11731 "min" che erano secondi)
            deliverables: 1,
            errors: Math.max(0, r.total - r.translated),
            engine: 'TyranoScript',
            targetLang: tgt,
            stringsTranslated: r.translated,
            stringsTotal: r.total,
            // `r.applied` (non `r.translated`): qui l'orchestratore distingue
            // già fra tradotte e realmente applicate ai file.
            verification: {
              checked: 1, verified: r.applied > 0 ? 1 : 0, missing: [],
              verifiedNames: r.applied > 0 ? ['TyranoScript'] : [],
              stringsWritten: r.applied, runtimeOnly: false,
            },
          });
          await tyTracker.done(r.translated, r.total);
          recordRunCounts(outcome.extracted, outcome.written, outcome.model, outcome);
          runToast.success(t('heroJob.tyranoDone').replace('{n}', String(r.translated)).replace('{total}', String(r.total)));
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          // Errori "parlanti" dell'orchestratore → messaggi onesti e specifici.
          const friendly = e instanceof PreflightError
            ? runErrorText(e)
            : msg.includes(TYRANO_ERR_NO_ASAR)
            ? t('heroJob.tyranoNoAsar')
            : msg.includes(TYRANO_ERR_NO_STRINGS)
              ? t('heroJob.tyranoNoStrings')
              : t('heroJob.tyranoError').replace('{hint}', tyBackend === 'cloud' ? t('heroJob.hintApiKey') : t('heroJob.hintOllama'));
          tyStep(msg.includes(TYRANO_ERR_NO_ASAR) || msg.includes(TYRANO_ERR_NO_STRINGS) ? 1 : 2, 'error', friendly);
          clientLogger.error(`[Tyrano] traduzione fallita:`, e);
          setAutoTranslateError(friendly);
          await tyTracker.fail(new Error(friendly));
          runToast.error(friendly, { description: msg.startsWith('TYRANO_') ? undefined : msg });
        } finally {
          setAutoTranslateBusy(false);
          setAutoTranslateProgress('');
          autoTranslateRunningRef.current = false;
        }
        return;
      }
    }

    // ── Unity → XUnity AutoTranslator (runtime, non file-based) ─────────
    // Unity non ha una pipeline hero sui file: XUnity traduce a runtime.
    // String it! instrada quindi all'installazione BepInEx+XUnity (stesso flusso
    // del bottone patch), con messaggio onesto: "100% installato" ≠ tradotto,
    // serve avviare il gioco per catturare e tradurre le stringhe.
    {
      const engUn = currentEngine().toLowerCase();
      if (engineMatches(engUn, 'unity')) {
        setAutoTranslateError(null);
        setAutoTranslateResult(null);
        setAutoTranslateActive(true);
        // Primo metodo del piano, se il gioco ha tabelle di localizzazione:
        // scrivere i testi nei file del gioco. Non inietta nulla, quindi si
        // prova PRIMA del controllo anti-cheat. Se il gioco non è fatto per
        // questo metodo si scende a XUnity, come dice il piano.
        const tgt = (targetLang || language || 'it').toLowerCase();
        // Il gioco ha già quella lingua, nelle sue tabelle o a detta dello
        // store: non c'è nulla da tradurre, e scendere a XUnity installerebbe
        // un loader per niente (Mouthwashing, 13/11/2026). La scansione dei
        // file qui non conta: è un'euristica, e un falso positivo fermerebbe
        // il pulsante.
        const tgtCc = (getCountryCode(tgt) ?? tgt).toUpperCase();
        if (translationPlanRef.current?.unity_loc_languages.includes(tgt.split('-')[0])
          || storeLanguages(game).some(l => (getCountryCode(l) ?? '').toUpperCase() === tgtCc)) {
          const msg = t('stringItPlan.alreadyHasLanguage').replace('{lang}', currentFlag?.label ?? tgt.toUpperCase());
          setAutoTranslateSteps([{ label: `📦 ${t('stringItPlan.unityStaticStep')}`, status: 'done', detail: msg }]);
          runToast.info(msg, { duration: 20000 });
          setAutoTranslateBusy(false);
          setAutoTranslateProgress('');
          autoTranslateRunningRef.current = false;
          return;
        }
        if (findMethod(translationPlanRef.current, 'unity-loc-tables')) {
          const stepLabel = `📦 ${t('stringItPlan.unityStaticStep')}`;
          setAutoTranslateSteps([{ label: stepLabel, status: 'running' }]);
          const outcome = await unityStaticExecutor.run({
            gamePath: game.installPath,
            targetLang: tgt,
            backend: 'cloud',
            translate: async (texts, source) => {
              const res = await translateWithFallbackBatched(
                { texts, targetLanguage: tgt, sourceLanguage: source, gameId: game.id || game.appid?.toString() || gameId },
                20,
                (done, total) => setAutoTranslateSteps([{
                  label: stepLabel, status: 'running',
                  detail: t('stringItPlan.unityStaticTranslating').replace('{done}', String(done)).replace('{total}', String(total)),
                }]),
              );
              return { translations: res.success ? res.translations : texts.map(() => null), provider: res.provider, rejectedIndexes: res.rejectedIndexes };
            },
            onProgress: p => {
              if (p.phase === 'writing') {
                setAutoTranslateSteps([{ label: stepLabel, status: 'running', detail: t('stringItPlan.unityStaticWriting') }]);
              }
            },
          });
          if (outcome.kind === 'written' && outcome.report) {
            const done = t('stringItPlan.unityStaticDone').replace('{language}', outcome.report.select_language);
            const detail = t('stringItPlan.unityStaticDetail')
              .replace('{strings}', String(outcome.report.strings_replaced))
              .replace('{files}', String(outcome.report.files_changed.length))
              .replace('{skipped}', String(outcome.report.entries_skipped));
            setAutoTranslateSteps([{ label: stepLabel, status: 'done', detail: `${done} ${detail}` }]);
            runToast.success(done, { description: detail, duration: 20000 });
            recordDisplayHint({ kind: 'select-language', language: outcome.report.select_language });
            recordRunCounts(outcome.extracted, outcome.written, outcome.model, outcome);
            void activityHistory.trackPatch(game.name || game.title || '', game.appid?.toString(), `${done} ${detail}`);
            setAutoTranslateBusy(false);
            setAutoTranslateProgress('');
            autoTranslateRunningRef.current = false;
            return;
          }
          // Errore vero nella scrittura: la corsa si ferma (AR-01), non si
          // installa XUnity sopra file toccati a metà.
          if (outcome.kind === 'error') {
            const why = outcomeReason(outcome).slice(0, 180);
            setAutoTranslateSteps([{ label: stepLabel, status: 'error', detail: why }]);
            setAutoTranslateError(why);
            runToast.error(t('stringItPlan.unityStaticStep'), { description: why });
            setAutoTranslateBusy(false);
            setAutoTranslateProgress('');
            autoTranslateRunningRef.current = false;
            return;
          }
          clientLogger.info(`[StringIt] metodo statico Unity ${outcome.kind}: ${outcomeReason(outcome)}`);
          runToast.info(t('stringItPlan.unityStaticFallback').replace('{reason}', outcomeReason(outcome).slice(0, 160)));
        }
        // Secondo passo di XUnity: se è già installato per questa lingua, i
        // testi che ha catturato giocando (tradotti da Google) si ritraducono
        // con la catena AI dell'app, in un file che XUnity preferisce al suo.
        // Stessa lingua e stesso nome file di handleInstallUnityPatch e di
        // «Migliora con AI», così i tre passi parlano dello stesso file.
        const xuLang = targetLang || language || 'it';
        const xuGameName = game.title || game.name || 'Game';
        const xuStatus = await invoke<{ bepinex_installed: boolean; translation_dir_exists: boolean; captured_strings: number }>(
          'get_translation_status', { gamePath: game.installPath, lang: xuLang, gameName: xuGameName },
        ).catch(() => null);
        // Passo AI: ritraduce le catture e traduce in anticipo i testi dei
        // file del gioco. Gira anche subito dopo l'installazione, perché i
        // testi dei file non aspettano che si giochi.
        const xuPath = game.installPath;
        const runXUnityAiStep = async () => {
          const stepLabel = `🧠 ${t('stringItPlan.xunityAiStep')}`;
          setAutoTranslateSteps([{ label: stepLabel, status: 'running' }]);
          // Il lavoro lo fa l'esecutore (AR-01); qui restano passi e messaggi.
          const result = await xunityExecutor({
            lang: xuLang,
            gameName: xuGameName,
            translate: async (texts, context, bulk) => {
              const res = await translateWithFallbackBatched(
                {
                  texts, context, targetLanguage: tgt, sourceLanguage: 'en', gameId: game.id || game.appid?.toString() || gameId,
                  // Testi dei file del gioco: su Blake Manor il critico prendeva
                  // il 73% del tempo, ~20 ore per 21.500 testi.
                  ...(bulk ? { reflection: 'off' as const } : {}),
                },
                20,
              );
              return { translations: res.success ? res.translations : texts.map(() => null), provider: res.provider };
            },
          }).run({
            gamePath: xuPath,
            targetLang: tgt,
            backend: 'cloud',
            onProgress: (p) => setAutoTranslateSteps([{
              label: stepLabel, status: 'running',
              detail: t('stringItPlan.unityStaticTranslating').replace('{done}', String(p.done)).replace('{total}', String(p.total)),
            }]),
          });
          if (result.kind === 'written') {
            const outcome = result.report!;
            const done = t('stringItPlan.xunityAiDone').replace('{changed}', String(outcome.changed));
            const failedPart = outcome.failed > 0
              ? `${done} ${t('stringItPlan.xunityAiFailedPart').replace('{failed}', String(outcome.failed))}`
              : done;
            const detail = outcome.stopped ? `${failedPart} ${t('stringItPlan.xunityAiStopped')}` : failedPart;
            setAutoTranslateSteps([{ label: stepLabel, status: 'done', detail }]);
            runToast.success(done, { description: detail === done ? undefined : detail, duration: 20000 });
            recordRunCounts(result.extracted, result.written, result.model, result);
            void activityHistory.trackPatch(game.name || game.title || '', game.appid?.toString(), detail);
          } else if (result.kind === 'nothing') {
            const msg = t('stringItPlan.xunityAiNoCaptures');
            setAutoTranslateSteps([{ label: stepLabel, status: 'done', detail: msg }]);
            runToast.info(msg, { duration: 20000 });
          } else {
            const msg = t('stringItPlan.xunityAiFailed').replace('{reason}', outcomeReason(result).slice(0, 160));
            setAutoTranslateSteps([{ label: stepLabel, status: 'error', detail: msg }]);
            setAutoTranslateError(msg);
            runToast.error(msg);
          }
        };
        if (xuStatus?.bepinex_installed && xuStatus.translation_dir_exists) {
          await runXUnityAiStep();
          setAutoTranslateBusy(false);
          setAutoTranslateProgress('');
          autoTranslateRunningRef.current = false;
          return;
        }
        // Anti-cheat: XUnity inietta un loader nel gioco, quindi non si installa.
        if (findMethod(translationPlanRef.current, 'unity-xunity')?.blocked_by) {
          const blockedMsg = t('stringItPlan.injectionBlocked').replace('{name}', translationPlanRef.current?.anti_cheat ?? '');
          setAutoTranslateSteps([{ label: `🩹 ${t('heroJob.unityRouteStep')}`, status: 'error', detail: blockedMsg }]);
          setAutoTranslateError(blockedMsg);
          setAutoTranslateBusy(false);
          setAutoTranslateProgress('');
          autoTranslateRunningRef.current = false;
          return;
        }
        setAutoTranslateSteps([{ label: `🩹 ${t('heroJob.unityRouteStep')}`, status: 'running' }]);
        try {
          const ok = await handleInstallUnityPatch();
          if (ok) {
            setAutoTranslateSteps([{ label: `🩹 ${t('heroJob.unityRouteStep')}`, status: 'done', detail: `${t('heroJob.unityRouteDone')} ${t('stringItPlan.xunityAiNext')}` }]);
            runToast.success(t('heroJob.unityRouteDone'));
            await runXUnityAiStep();
          } else {
            setAutoTranslateSteps([{ label: `🩹 ${t('heroJob.unityRouteStep')}`, status: 'error', detail: t('heroJob.unityRouteFail') }]);
            setAutoTranslateError(t('heroJob.unityRouteFail'));
          }
        } finally {
          setAutoTranslateBusy(false);
          setAutoTranslateProgress('');
          autoTranslateRunningRef.current = false;
        }
        return;
      }
    }

    // ── Unreal Engine → traduzione AI .locres → pak override (_P.pak) ───
    // Se il gioco espone .locres, String it! usa direttamente il flusso
    // "Migliora con AI" del pannello Unreal (upgradeUEWithAI, con toast e
    // progress propri). Senza .locres: messaggio onesto, niente workflow generico.
    {
      const engUe = currentEngine().toLowerCase();
      if (engineMatches(engUe, 'unreal')) {
        const t0 = Date.now();
        setAutoTranslateError(null);
        setAutoTranslateResult(null);
        setAutoTranslateActive(true);
        const ueSteps = [
          { label: `🔍 ${t('heroJob.unrealStepDetect')}`, status: 'running' as const },
          { label: `✨ ${t('heroJob.unrealStepTranslate')}`, status: 'pending' as const },
        ];
        setAutoTranslateSteps([...ueSteps]);
        try {
          const st = await invoke<{ has_locres?: boolean; locres_count?: number }>(
            'get_unreal_localization_status', { gamePath: game.installPath }
          ).catch(() => null);
          // Serve locres_count > 0: has_locres può essere true con count 0 (es. pak
          // criptati/formato custom) → l'estrazione scansionerebbe GB di pak per
          // minuti prima di fallire. Con 0 stringhe diamo subito il messaggio onesto.
          let quanti = (st?.has_locres && (st?.locres_count ?? 0) > 0) ? (st?.locres_count ?? 0) : 0;
          let dove = '.locres';
          // Un errore dell'estrazione non è tutto uguale: «pak cifrato, serve la
          // chiave» è una porta chiusa a chiave, non un gioco senza testo. Va
          // distinto, perché una chiave l'utente può procurarsela.
          let serveChiaveAes = false;
          // Chiave già salvata ma che non apre il pak: caso distinto, perché
          // finiva nel ramo generico e l'utente leggeva «non espone testi
          // estraibili» avendo in cassaforte l'unica cosa che poteva sistemare.
          let chiaveAesSbagliata = false;

          // Su disco niente: i giochi UE5 moderni tengono i .locres DENTRO i
          // container (IoStore .utoc/.ucas) o dentro il .pak, compressi Oodle.
          // I giochi IoStore sono così: 0 file sciolti, tutte le stringhe nel pak. Prima ci si
          // fermava qui dichiarando "nessuna localizzazione estraibile" — falso.
          // Il piano ha già contato i .locres negli indici dei contenitori: se
          // sono tutti di motore e plugin (DREAD FLATS) l'estrazione leggerebbe
          // tutti i pak per niente. Si passa subito al metodo successivo.
          const senzaLocresDelGioco = Boolean(findMethod(translationPlanRef.current, 'unreal-locres')?.skip_reason);
          if (quanti === 0 && senzaLocresDelGioco) {
            runToast.info(t('stringItPlan.skippedNoGameLocres'));
          } else if (quanti === 0) {
            const daContainer = await invoke<{ entries?: unknown[] }>(
              'extract_iostore_localization', { gamePath: game.installPath }
            ).catch((err: unknown) => {
              const msg = String(err);
              if (msg.includes('PAK_ENCRYPTED_NEEDS_AES_KEY')) serveChiaveAes = true;
              else if (msg.includes('PAK_ENCRYPTED_WRONG_AES_KEY')) chiaveAesSbagliata = true;
              return null;
            });
            const n = daContainer?.entries?.length ?? 0;
            if (n > 0) { quanti = n; dove = `${n} stringhe nel pak`; }
          }

          // Niente .locres del gioco: i testi possono stare in un DataTable
          // con una colonna per lingua (DREAD FLATS, 17/12/2026). Si scrive
          // la traduzione nella colonna inglese, in un _P; se il gioco non ne
          // ha, il metodo lo dice e si prosegue come prima.
          if (quanti === 0 && !serveChiaveAes && !chiaveAesSbagliata
            && findMethod(translationPlanRef.current, 'unreal-language-table')) {
            const tgt = targetLang || language || 'it';
            const stepLabel = `🌐 ${t('stringItPlan.ueLangTableStep')}`;
            setAutoTranslateSteps([{ label: stepLabel, status: 'running' }]);
            const outcome = await unrealLanguageTableExecutor.run({
              gamePath: game.installPath,
              targetLang: tgt,
              backend: 'cloud',
              translate: async (texts, source) => {
                const res = await translateWithFallbackBatched(
                  { texts, targetLanguage: tgt, sourceLanguage: source, gameId: game.id || game.appid?.toString() || gameId },
                  20,
                  (done, total) => setAutoTranslateSteps([{
                    label: stepLabel, status: 'running',
                    detail: t('stringItPlan.unityStaticTranslating').replace('{done}', String(done)).replace('{total}', String(total)),
                  }]),
                );
                return { translations: res.success ? res.translations : texts.map(() => null), provider: res.provider, rejectedIndexes: res.rejectedIndexes };
              },
              onProgress: p => {
                if (p.phase === 'writing') {
                  setAutoTranslateSteps([{ label: stepLabel, status: 'running', detail: t('stringItPlan.ueLangTableWriting') }]);
                }
              },
            });
            if (outcome.kind === 'written' && outcome.report) {
              const done = t('stringItPlan.ueLangTableDone').replace('{language}', outcome.report.select_language);
              const detail = t('stringItPlan.ueLangTableDetail')
                .replace('{strings}', String(outcome.report.strings_replaced))
                .replace('{tables}', String(outcome.report.tables_changed));
              setAutoTranslateSteps([{ label: stepLabel, status: 'done', detail: `${done} ${detail}` }]);
              runToast.success(done, { description: detail, duration: 20000 });
              recordDisplayHint({ kind: 'select-language', language: outcome.report.select_language });
              recordRunCounts(outcome.extracted, outcome.written, outcome.model, outcome);
              void activityHistory.trackPatch(game.name || game.title || '', game.appid?.toString(), `${done} ${detail}`);
              return;
            }
            // Errore vero (scrittura o ricomposizione del pak): la corsa si
            // ferma (AR-01); il ripristino lo offre il pannello.
            if (outcome.kind === 'error') {
              const why = outcomeReason(outcome).slice(0, 180);
              setAutoTranslateSteps([{ label: stepLabel, status: 'error', detail: why }]);
              setAutoTranslateError(why);
              runToast.error(t('stringItPlan.ueLangTableStep'), { description: why });
              return;
            }
            clientLogger.info(`[StringIt] tabella delle lingue Unreal ${outcome.kind}: ${outcomeReason(outcome)}`);
            runToast.info(t('stringItPlan.ueLangTableFallback').replace('{reason}', outcomeReason(outcome).slice(0, 160)));
            setAutoTranslateSteps([...ueSteps]);
          }

          if (quanti > 0) {
            const rilevato = dove === '.locres' ? `${quanti} .locres` : dove;
            setAutoTranslateSteps([
              { ...ueSteps[0], status: 'done', detail: rilevato },
              { ...ueSteps[1], status: 'running' },
            ]);
            // Toast e progress li gestisce upgradeUEWithAI; l'ESITO decide lo
            // stepper. Prima il passo diventava verde comunque: anche con 0
            // stringhe cambiate, un errore, o una traduzione già in corso dal
            // pannello Unreal (in quel caso la funzione usciva subito).
            const esito = await upgradeUEWithAI();
            if (esito.ok) {
              setAutoTranslateSteps([
                { ...ueSteps[0], status: 'done', detail: rilevato },
                { ...ueSteps[1], status: 'done', detail: `${esito.changed}/${esito.total}` },
              ]);
              const pakName = esito.pakPath?.split(/[\\/]/).pop() || '_P.pak';
              setAutoTranslateResult({
                successRate: esito.total ? Math.round((100 * esito.changed) / esito.total) : 0,
                duration: Math.round((Date.now() - t0) / 60000), // MINUTI, come negli altri percorsi hero
                deliverables: 1,
                errors: Math.max(0, esito.total - esito.changed),
                engine: 'Unreal Engine',
                targetLang: targetLang || language || 'it',
                stringsTranslated: esito.changed,
                stringsTotal: esito.total,
                ...(esito.byCause ? { byCause: esito.byCause } : {}),
                // auto_translate_unreal risponde Ok solo dopo aver scritto il
                // pak (e, sui giochi IoStore, verificato la tripletta su disco).
                verification: {
                  checked: 1, verified: 1, missing: [],
                  verifiedNames: [pakName],
                  stringsWritten: esito.changed, runtimeOnly: false,
                },
              });
            } else {
              // Il motivo va solo nel banner: lo stesso testo anche nel
              // dettaglio del passo sarebbe la ripetizione tolta il 18/08.
              setAutoTranslateSteps([
                { ...ueSteps[0], status: 'done', detail: rilevato },
                { ...ueSteps[1], status: 'error' },
              ]);
              setAutoTranslateError(esito.error || t('gameDetail.errNoTranslationEffect'));
            }
          } else if (serveChiaveAes || chiaveAesSbagliata) {
            // Porta chiusa a chiave, non stanza vuota. Il pannello mostra il
            // campo per la chiave AES invece dell'errore generico: GameStringer
            // non ricostruisce la chiave (sarebbe aggirare una protezione, e la
            // nostra ANTI_PIRACY.md dice che non lo facciamo), ma se l'utente ce
            // l'ha la usa — come `repak --aes-key`.
            // Qui il runtime NON si prova: prima va data la chiave. Se il
            // piano lo prevede, il riepilogo lo dice invece di tacerlo (su
            // Fobia, il 16/11/2026, il passo 2 del piano spariva e basta).
            setAutoTranslateSteps([
              { ...ueSteps[0], status: 'error', detail: t('heroJob.pakEncryptedDetail') },
              ...(findMethod(translationPlanRef.current, 'runtime-hook') ? [{
                label: t('stringItPlan.methods.runtime-hook'),
                status: 'skipped' as const,
                detail: t('stringItPlan.runtimeSkippedNeedsKey'),
              }] : []),
            ]);
            setAutoTranslateError(chiaveAesSbagliata ? 'PAK_ENCRYPTED_WRONG_AES_KEY' : 'PAK_ENCRYPTED_NEEDS_AES_KEY');
          } else {
            // Il gioco non espone testi estraibili (misurato: succede sui giochi
            // UE che tengono tutto in .uasset compressi). Il messaggio resta
            // onesto, ma NON si rimanda l'utente a cercare strumenti: si offre
            // UNA azione cliccabile (principio UN PULSANTE, 04/08/2026 sera).
            // Il toast duplicava parola per parola il pannello: tolto.
            // 18/08: il toast era stato accorciato, ma la ripetizione era
            // rimasta QUI — stesso identico testo nel dettaglio dello step E
            // nel banner d'errore, uno sopra l'altro nella stessa schermata
            // (visto in uno screenshot di Davide su The Skin Stapler). Ora il
            // pannello spiega e il banner sintetizza: due posti, due funzioni.
            setAutoTranslateSteps([{ ...ueSteps[0], status: 'error', detail: t('heroJob.unrealNoLocres') }]);
            setAutoTranslateError(t('heroJob.unrealNoLocresShort'));
            runToast.error(t('heroJob.unrealNoLocresShort'), {
              action: linkAction(t('heroJob.tryLiveOcr'), ocrTranslatorHref(
                game.title || game.name || '',
                mergeGameLanguages(detectedLanguages, storeLanguages(game)),
                targetLang || language || 'it',
              ), router.push),
              duration: 10000,
            });
            void tryRuntimeFallback('failure', { injected: 0 });
          }
        } finally {
          setAutoTranslateBusy(false);
          setAutoTranslateProgress('');
          autoTranslateRunningRef.current = false;
        }
        return;
      }
    }

    // ── Godot ───────────────────────────────────────────────────────────
    // 1) Se nel .pck c'è un *.en.translation: traduzione automatica, il .translation
    //    italiano viene aggiunto in coda al .pck (godot_patcher.rs). 2) Altrimenti
    //    pagina dedicata (niente dirottamento silenzioso) + discesa del piano.
    {
      const engG = currentEngine().toLowerCase();
      if (engineMatches(engG, 'godot')) {
        const gTgt = (targetLang || language || 'it').toLowerCase();
        const gTracker = startHeroTracking(progress, {
          engineId: 'godot', engineLabel: 'Godot', gamePath: game.installPath,
          gameId: game.id || game.appid?.toString() || gameId, gameName: game.name || game.title,
          gameImage: game.headerImage || game.coverUrl, sourceLang: 'en', targetLang: gTgt,
          opTitle: t('heroJob.jobTitle').replace('{name}', game.name || game.title || 'Godot'),
          opDesc: t('heroJob.jobDescBg').replace('{engine}', 'Godot'),
        });
        if (!gTracker) {
          runToast.info(t('heroJob.alreadyRunning'));
          setAutoTranslateBusy(false); autoTranslateRunningRef.current = false;
          return;
        }
        const gToastId = runToast.loading(t('gameDetail.loadingGodotRead'));
        try {
          // Il lavoro lo fa l'esecutore (AR-01); qui restano tracker e messaggi.
          const outcome = await godotExecutor.run({
            gamePath: game.installPath,
            targetLang: gTgt,
            gameId: game.id || (game.appid ? String(game.appid) : undefined),
            // Come prima: il runner Godot non ha un selettore, segue il default globale.
            backend: getGlobalTranslationBackend() || 'ollama',
            onProgress: (p) => {
              if (p.phase === 'translate') { runToast.loading(`Godot: traduzione ${p.done}/${p.total}... (ripresa salvata)`, { id: gToastId }); gTracker.onProgress(p.done, p.total); }
              else if (p.phase === 'apply') runToast.loading(t('gameDetail.loadingGodotApply'), { id: gToastId });
            },
          });
          if (outcome.kind === 'error') throw outcome.error;
          if (outcome.kind === 'nothing') throw new Error(`en.translation: ${outcome.reason}`);
          await gTracker.done(outcome.written, outcome.extracted);
          recordRunCounts(outcome.extracted, outcome.written, outcome.model, outcome);
          runToast.success(`Tradotto: ${outcome.written}/${outcome.extracted} stringhe. Rilancia il gioco.`, { id: gToastId });
          setAutoTranslateBusy(false);
          setAutoTranslateProgress('');
          autoTranslateRunningRef.current = false;
          return;
        } catch (e) {
          await gTracker.fail(e);
          // Un errore vero (gioco aperto, AI spenta) si mostra; solo l'assenza del
          // .translation inglese rimanda alla pagina dedicata.
          if (!String(e).includes('en.translation')) {
            runToast.error(t('gameDetail.godotFailed'), { id: gToastId, description: String(e).slice(0, 220) });
            setAutoTranslateBusy(false);
            setAutoTranslateProgress('');
            autoTranslateRunningRef.current = false;
            return;
          }
        }
        const godotUrl = `/godot-translator?gamePath=${encodeURIComponent(game.installPath)}&gameName=${encodeURIComponent(game.title || game.name || '')}`;
        setAutoTranslateActive(true);
        setAutoTranslateError(t('heroJob.godotRouteMsg'));
        setAutoTranslateSteps([{ label: t('gameDetail.godotDetected'), status: 'error', detail: t('heroJob.godotRouteMsg') }]);
        runToast(t('heroJob.godotRouteToast'), {
          description: t('gameDetail.godotBridgeDesc'),
          action: { label: t('gameDetail.openGodotTranslator'), onClick: () => router.push(godotUrl) },
        });
        // Il primo metodo del piano (godot-pck) è una pagina e non parte da solo:
        // il pulsante scende al successivo, l'aggancio a runtime (e da lì l'OCR),
        // invece di fermarsi (Galley House, 13/12/2026).
        void tryRuntimeFallback('failure', { injected: 0 });
        setAutoTranslateBusy(false);
        setAutoTranslateProgress('');
        autoTranslateRunningRef.current = false;
        return;
      }
    }

    // ── Wolf RPG, Bethesda, CRI, Telltale → pagina dedicata (come Godot) ──
    // Nessuna pipeline String it! per questi motori: il workflow generico ci
    // mostrava passi finti e poi «nessuna stringa è entrata nel gioco».
    // Messaggio onesto + azione esplicita verso lo strumento che li tratta.
    {
      const engP = currentEngine().toLowerCase();
      const route = ENGINE_PAGE_ROUTES.find(r => r.match(engP));
      if (route) {
        const routeUrl = `${route.href}?gamePath=${encodeURIComponent(game.installPath)}&gameName=${encodeURIComponent(game.title || game.name || '')}`;
        const nomi = (s: string) => s.replace('{engine}', route.engine).replace('{tool}', route.tool);
        setAutoTranslateActive(true);
        setAutoTranslateResult(null);
        setAutoTranslateError(nomi(t('heroJob.pageRouteMsg')));
        setAutoTranslateSteps([{ label: nomi(t('heroJob.pageRouteDetected')), status: 'error' }]);
        runToast(nomi(t('heroJob.pageRouteToast')), {
          action: { label: nomi(t('heroJob.pageRouteOpen')), onClick: () => router.push(routeUrl) },
        });
        setAutoTranslateBusy(false);
        setAutoTranslateProgress('');
        autoTranslateRunningRef.current = false;
        return;
      }
    }

    // ── Auto-routing RPG Maker classico → traduzione live OCR ──
    // RPG Maker MV/MZ ha dati JSON estraibili (path file-based, sotto). Ma RPG_RT
    // classico (2000/2003, e in genere ogni RPG Maker senza stringhe estraibili)
    // NON è patchabile sui file e la cattura GDI è inaffidabile per la cache glifi
    // del font. Per questi instradiamo alla traduzione live OCR (immune alla cache
    // glifi), pre-targettando la finestra del gioco.
    const engLc = currentEngine().toLowerCase();
    if (engineMatches(engLc, 'rpgmaker')) {
      try {
        const rpgInfo = await invoke<{ version?: string }>('detect_rpgmaker_game', { gamePath: game.installPath });
        const v = (rpgInfo?.version || '').toLowerCase();
        const isMvMz = v === 'mv' || v === 'mz';
        let strings = translationStrategy?.stringCount ?? -1;
        if (!isMvMz && strings < 0) {
          const extraction = await invoke<{ total_count?: number }>('extract_all_rpgmaker_strings', { gamePath: game.installPath }).catch(() => ({ total_count: 0 }));
          strings = extraction?.total_count || 0;
        }
        if (!isMvMz && strings <= 0) {
          // RPG Maker classico (RPG_RT 2000/2003): nessuna stringa estraibile dai file →
          // la traduzione automatica file-based NON è supportata. Niente dirottamento
          // silenzioso: messaggio onesto + scelta esplicita di aprire la traduzione live OCR.
          const params = new URLSearchParams({
            game: game.title || game.name || '',
            // Classico ≈ quasi sempre giapponese (Yume Nikki, Ib, The Witch's House…) → OCR src 'ja'.
            src: 'ja',
            tgt: targetLang || language || 'it',
            autostart: '1',
          });
          setAutoTranslateActive(true);
          setAutoTranslateError("RPG Maker classico (RPG_RT 2000/2003): questo motore non espone stringhe estraibili dai file, quindi la traduzione automatica file-based non è supportata. Per questi giochi usa la traduzione live OCR (cattura a schermo).");
          setAutoTranslateSteps([{ label: 'RPG Maker classico rilevato', status: 'error', detail: 'Traduzione file-based non disponibile — usa OCR live' }]);
          runToast('RPG Maker classico: usa la traduzione live OCR', {
            description: 'Niente stringhe estraibili dai file per questo motore.',
            action: { label: 'Apri OCR', onClick: () => router.push(`/ocr-translator?${params.toString()}`) },
          });
          void tryRuntimeFallback('failure', { injected: 0 });
          setAutoTranslateBusy(false);
          setAutoTranslateProgress('');
          autoTranslateRunningRef.current = false;
          return;
        }

        // ── RPG Maker MV/MZ → pipeline hero file-based dedicata (col pannello) ──
        if (isMvMz) {
          const tgt = (targetLang || language || 'it').toLowerCase();
          const t0 = Date.now();
          const rmSteps = [
            { label: '🔍 Rilevamento RPG Maker MV/MZ', status: 'pending' as const },
            { label: '📂 Estrazione stringhe (data/*.json)', status: 'pending' as const },
            { label: '📖 Glossario', status: 'pending' as const },
            { label: '✨ Traduzione AI', status: 'pending' as const },
            { label: '💾 Backup + applica ai file', status: 'pending' as const },
          ];
          const rmStep = (idx: number, status: 'running' | 'done' | 'error', detail?: string) =>
            setAutoTranslateSteps(prev => prev.map((s, i) => i === idx ? { ...s, status, detail } : i < idx ? { ...s, status: 'done' } : s));
          // Tracking trasversale: guardia + progress globale + tray + Progetti
          const rmTracker = startHeroTracking(progress, {
            engineId: 'rpgmaker', engineLabel: 'RPG Maker', gamePath: game.installPath,
            gameId: game.id || game.appid?.toString() || gameId, gameName: game.name || game.title,
            gameImage: game.headerImage || game.coverUrl, sourceLang: 'en', targetLang: tgt,
            opTitle: t('heroJob.jobTitle').replace('{name}', game.name || game.title || 'RPG Maker'),
            opDesc: t('heroJob.jobDescBg').replace('{engine}', 'RPG Maker'),
          });
          if (!rmTracker) {
            runToast.info(t('heroJob.alreadyRunning'));
            setAutoTranslateBusy(false); autoTranslateRunningRef.current = false;
            return;
          }
          setAutoTranslateError(null);
          setAutoTranslateResult(null);
          setAutoTranslateSteps([...rmSteps]);
          setAutoTranslateActive(true);
          try {
            const r = await runRpgmakerTranslation({
              gamePath: game.installPath,
              targetLang: tgt,
              sourceLang: 'en',
              backend: rpgBackendChoice,
              gameId: game.id || (game.appid ? String(game.appid) : undefined),
              onProgress: (p) => {
                if (p.phase === 'detect') rmStep(0, 'running');
                else if (p.phase === 'extract') { rmStep(0, 'done'); rmStep(1, 'running'); }
                else if (p.phase === 'glossary') { rmStep(1, 'done'); rmStep(2, 'running'); }
                else if (p.phase === 'translate') {
                  rmStep(2, 'done');
                  rmStep(3, 'running', `${p.done}/${p.total}`);
                  setAutoTranslateProgress(p.total ? `${p.done}/${p.total}` : '');
                  rmTracker.onProgress(p.done, p.total);
                } else if (p.phase === 'apply') { rmStep(3, 'done'); rmStep(4, 'running', `${p.done}/${p.total} file`); }
                else if (p.phase === 'done') rmStep(4, 'done');
              },
            });
            rmStep(4, 'done', `${r.translated}/${r.total} stringhe · ${r.files} file${r.glossaryTerms ? ` · glossario ${r.glossaryTerms}` : ''}`);
            setAutoTranslateResult({
              successRate: r.total ? Math.round((100 * r.translated) / r.total) : 0,
              duration: Math.round((Date.now() - t0) / 60000), // MINUTI: il banner scrive "min" (il 03/08 mostrava 11731 "min" che erano secondi)
              deliverables: r.files,
              errors: Math.max(0, r.total - r.translated),
              engine: `RPG Maker ${r.version.toUpperCase()}`,
              targetLang: tgt,
              stringsTranslated: r.translated,
              stringsTotal: r.total,
              verification: {
                checked: 1, verified: r.translated > 0 ? 1 : 0, missing: [],
                verifiedNames: r.translated > 0 ? [`RPG Maker ${r.version.toUpperCase()}`] : [],
                stringsWritten: r.translated, runtimeOnly: false,
              },
            });
            await rmTracker.done(r.translated, r.total);
            runToast.success(`RPG Maker ${r.version.toUpperCase()}: ${r.translated}/${r.total} stringhe applicate a ${r.files} file. Rilancia il gioco.`);
          } catch (e) {
            rmStep(3, 'error', runErrorText(e));
            setAutoTranslateError(e instanceof PreflightError ? runErrorText(e) : `RPG Maker: ${String(e)} — Ollama è avviato?`);
            await rmTracker.fail(e);
            runToast.error(t('gameDetail.errRpgMaker'), { description: runErrorText(e) });
          } finally {
            setAutoTranslateBusy(false);
            setAutoTranslateProgress('');
            autoTranslateRunningRef.current = false;
          }
          return;
        }
      } catch { /* detect fallito → prosegui col workflow file-based normale */ }
    }

    // GameMaker senza data.win (dati dentro l'exe): il percorso GameMaker del
    // workflow parte da quel file, quindi la sonda del piano lo esclude.
    if (findMethod(translationPlanRef.current, 'generic-workflow')?.skip_reason) {
      runToast.info(t('stringItPlan.skippedNoDataWin'));
      setAutoTranslateBusy(false); autoTranslateRunningRef.current = false;
      void tryRuntimeFallback('failure', {}, 'engine-unsupported');
      return;
    }

    setAutoTranslateActive(true);
    setAutoTranslateError(null);
    // Un risultato di una run precedente non deve comparire nel wizard di questa.
    setAutoTranslateResult(null);
    setAutoTranslateStep(0);

    // Use the new complete workflow system
    // Solo passi che fanno davvero qualcosa. Fino all'01/10/2026 fra l'analisi e
    // l'esecuzione c'erano cinque passi finti (setTimeout + numeri della stima,
    // tra cui un «backup» che non copiava niente): il backup vero lo fa
    // execute_complete_workflow, dentro il passo di esecuzione.
    const workflowSteps = [
      { label: '🔍 Analisi completa del gioco', status: 'pending' as const },
      { label: '🚀 Esecuzione traduzione completa', status: 'pending' as const },
      { label: '✅ Test e validazione finale', status: 'pending' as const },
    ];
    setAutoTranslateSteps([...workflowSteps]);

    // ── Telemetria di compatibilità (opt-in, fail-open) ──
    // Un run_id per l'intero fast path; lo stage avanza con il flusso e viene
    // riportato solo se l'utente ha attivato l'opzione nelle impostazioni.
    const compatRunId = newCompatRunId();
    const compatGame = compatRefFor(game);
    let compatStage: 'scan' | 'detect' | 'extract' | 'translate' | 'patch' = 'scan';
    const compatLang = targetLang || language || 'it';

    const updateStep = (idx: number, status: 'running' | 'done' | 'error', detail?: string) => {
      setAutoTranslateStep(idx);
      // Un passo fallito resta rosso: prima l'avvio del passo successivo lo
      // ridipingeva di verde («nessuna stringa è entrata nel gioco» → ✓).
      setAutoTranslateSteps(prev => prev.map((s, i) => i === idx ? { ...s, status, detail } : i < idx && s.status !== 'error' ? { ...s, status: 'done' } : s));
    };

    let unlistenWorkflow: (() => void) | null = null;

    try {
      // ── STEP 1: Complete Analysis ──
      updateStep(0, 'running', 'Analisi predittiva avanzata...');
      
      interface PredictionResult {
        engine?: string;
      }
      const predictionResult = await invoke<PredictionResult>('analyze_game_translation', {
        installPath: game.installPath,
        gameTitle: game.title || game.name || 'Unknown Game',
        engine: game.engine || undefined,
        sourceLang: 'en',
        targetLang: targetLang || language || 'it',
      });
      
      updateStep(0, 'done', `Analisi completata: ${predictionResult?.engine || 'Engine rilevato'}`);
      compatStage = 'extract';

      // ── STEP 2: Complete Execution with real-time progress ──
      // (estrazione, backup vero, traduzione e scrittura: tutto nel backend,
      // che racconta l'avanzamento con gli eventi workflow-progress)
      updateStep(1, 'running', 'Esecuzione traduzione completa...');
      compatStage = 'translate';
      
      // Listen for real-time progress events from backend
      try {
        const { listen } = await import('@tauri-apps/api/event');
        unlistenWorkflow = await listen<{stage: string, step: number, message: string, progress: number}>('workflow-progress', (event) => {
          const { message, progress } = event.payload;
          updateStep(1, 'running', `${message} (${progress}%)`);
        });
      } catch { /* non-Tauri env */ }

      const executionResult = await invoke<{
        successRate?: number; totalDurationMinutes?: number; finalStatus?: string;
        deliverables?: unknown[]; errors?: unknown[]; nextSteps?: string[];
        /** Righe scritte con a' e' perché i font del gioco non hanno gli accenti (FN-03). */
        foldedStrings?: number;
        // Dal 15/08 il Rust manda davvero questi campi. Prima erano dichiarati
        // qui e non esistevano dall'altra parte: `undefined || 0` → 0, e la
        // telemetria archiviava 12 «riuscito» su 12 senza una sola stringa.
        // Restano opzionali perché un client vecchio può non mandarli, ma ora
        // l'assenza si distingue dallo zero (vedi decidePatchOutcome).
        translatedStrings?: number; totalStrings?: number;
        injectedStrings?: number; runtimeTranslation?: boolean;
        /** Lingua del gioco in cui è finita la traduzione (es. "ja" per GameMaker). */
        displaySlot?: string | null;
        /** Stringhe non scritte, per causa (UI-01): oggi solo GameMaker. */
        missCauses?: RunCounts['byCause'] | null;
      }>('execute_complete_workflow', {
        installPath: game.installPath,
        gameTitle: game.title || game.name || 'Unknown Game',
        engine: game.engine || undefined,
        sourceLang: 'en',
        targetLang: targetLang || language || 'it',
        ...ollamaArgs(),
      });

      // Cleanup listener
      if (unlistenWorkflow) unlistenWorkflow();

      if (executionResult?.displaySlot) recordDisplayHint({ kind: 'language-slot', slot: executionResult.displaySlot });
      if ((executionResult?.foldedStrings ?? 0) > 0) {
        runToast.info(t('stringItResult.fontFolded').replace('{n}', String(executionResult?.foldedStrings)));
      }
      const success = executionResult?.successRate || 0;
      const duration = executionResult?.totalDurationMinutes || 0;
      const finalStatus = executionResult?.finalStatus;
      const workflowFailed = finalStatus === 'Failed';

      // Il messaggio a schermo dice quante stringhe sono ENTRATE nel gioco, non
      // che percentuale di stadi ha completato: «100% successo» con zero righe
      // scritte è esattamente la bugia che gli utenti hanno segnalato.
      const injectedNow = executionResult?.injectedStrings;
      const totalNow = executionResult?.totalStrings;
      const runtimeNow = executionResult?.runtimeTranslation === true;
      const esitoReale =
        runtimeNow
          ? 'loader installato — la traduzione avviene mentre giochi'
          : typeof injectedNow === 'number' && typeof totalNow === 'number'
            ? `${injectedNow}/${totalNow} stringhe scritte nel gioco`
            : `${(success * 100).toFixed(0)}% degli stadi completati`;

      // ── L'ESITO LO DECIDE UNA REGOLA SOLA ─────────────────────────────────
      // `decidePatchOutcome` sta in lib/translation/patch-outcome.ts con i suoi
      // test: qui non si ricopia la logica, la si chiama. Prima l'esito
      // derivava da `successRate` (frazione di STADI completati), e un workflow
      // con tutti gli stadi verdi e zero righe scritte finiva nel database come
      // «riuscito».
      const verdict = decidePatchOutcome({
        totalStrings: executionResult?.totalStrings,
        translatedStrings: executionResult?.translatedStrings,
        injectedStrings: executionResult?.injectedStrings,
        runtimeTranslation: executionResult?.runtimeTranslation,
        successRate: executionResult?.successRate,
      });
      const patchResult = verdict.outcome;
      // Stringhe trovate e non entrate nel gioco, quando i conteggi ci sono.
      const leftNow = verdict.measured
        ? Math.max(0, (verdict.stringsTotal ?? 0) - (verdict.stringsTranslated ?? 0))
        : 0;

      if (!workflowFailed && !runtimeNow && injectedNow === 0) {
        // Tutti gli stadi verdi e nessuna riga nel gioco: questo caso prima
        // finiva nel ramo «completata». Non è un successo parziale, è un buco.
        updateStep(1, 'error', `Nessuna stringa è entrata nel gioco — ${executionResult?.nextSteps?.[0] || 'prova il patcher engine-specific dalla pagina del gioco'}`);
      } else if (!workflowFailed && success >= 0.8 && patchResult !== 'partial') {
        // `patchResult !== 'partial'`: tutti gli stadi finiti con il 68% delle
        // stringhe scritte usciva verde (DELTARUNE, 16/11). Ora cade nel ramo
        // «Parzialmente completata» qui sotto.
        updateStep(1, 'done', `Traduzione completata: ${esitoReale}, in ${duration.toFixed(1)}min`);
      } else if (workflowFailed) {
        // Fix issue #46: niente verde se il gioco non è stato modificato davvero
        const hint = executionResult?.nextSteps?.[0] || 'Prova il patcher engine-specific dalla pagina del gioco';
        updateStep(1, 'error', `Il gioco NON è stato tradotto — ${hint}`);
      } else {
        updateStep(1, 'error', `Parzialmente completata: ${esitoReale}`);
      }

      // GameMaker (il percorso rapido gm_* gira dentro execute_complete_workflow):
      // se la scrittura della patch è fallita, i file del gioco possono essere
      // rimasti a metà (data.win/EXE scritti in parte, o solo alcuni file di
      // lingua tradotti). gm_patch_strings copia gli originali prima della prima
      // scrittura: si ripristinano, e lo si dice.
      const gmPatchFailed = ((executionResult?.errors || []) as { errorType?: string }[])
        .some(e => e?.errorType === 'GmPatchFailed');
      if (gmPatchFailed) {
        try {
          const restored = await invoke<string>('gm_restore_backup', { gamePath: game.installPath });
          clientLogger.info(`[AutoTranslate] GameMaker: patch fallita, ${restored}`);
          runToast.info(t('heroJob.gmRestored'), { description: restored });
        } catch (restoreErr: unknown) {
          const msg = String(restoreErr);
          if (msg.includes('Nessun backup trovato')) {
            // Nessun backup = nessun file originale è mai stato sovrascritto.
            clientLogger.info('[AutoTranslate] GameMaker: patch fallita prima di scrivere, niente da ripristinare');
          } else {
            clientLogger.error(`[AutoTranslate] GameMaker: ripristino backup fallito: ${msg}`);
            runToast.error(t('heroJob.gmRestoreFailed'), { description: msg.slice(0, 180) });
          }
        }
      }

      // ── STEP 3: Final Validation ──
      updateStep(2, 'running', 'Test e validazione finale...');

      const deliverables = executionResult?.deliverables || [];
      const errors = executionResult?.errors || [];
      const totalStr = executionResult?.totalStrings || 0;

      // Strada statica senza effetto sul gioco → prova il runtime. Il report
      // per gioco lo registra `tryRuntimeFallback` stesso, così vale anche per
      // il ramo «nessuna stringa estraibile» che esce prima di qui.
      if (patchResult === 'failure') {
        await tryRuntimeFallback(patchResult, {
          injected: verdict.stringsTranslated,
          total: verdict.stringsTotal,
        });
      }

      // Messaggio onesto: nessun deliverable e nessuna stringa estraibile = motore non
      // supportato (file-based) o niente da tradurre. Niente falso "successo".
      if (deliverables.length === 0 && totalStr === 0) {
        void reportCompatStep({
          runId: compatRunId, game: compatGame,
          engine: predictionResult?.engine || game.engine,
          step: workflowFailed ? 'patch' : 'extract', result: 'failure',
          targetLang: compatLang,
          errorCategory: workflowFailed ? 'patch_write' : 'no_strings',
        });
        updateStep(2, 'error', 'Nessuna stringa estraibile da questo gioco');
        setAutoTranslateError(
          `Il motore "${predictionResult?.engine || game.engine || 'sconosciuto'}" non è ancora supportato per la traduzione automatica sui file, oppure non sono state trovate stringhe estraibili. Opzioni: prova l'OCR overlay (per giochi che mostrano testo a runtime) o la traduzione manuale dal patcher dedicato.`
        );
        runToast.error(t('gameDetail.errUnsupported'));
        // Niente da estrarre dai file non vuol dire niente da tradurre: è
        // esattamente il caso per cui esiste la strada a runtime.
        void tryRuntimeFallback('failure', { injected: 0, total: totalStr });
        return; // → finally resetta lo stato; nessun result di "successo"
      }

      if (errors.length === 0 && patchResult === 'partial') {
        updateStep(2, 'done', t('postTranslation.stepLeft')
          .replace('{n}', String(deliverables.length))
          .replace('{left}', String(leftNow)));
      } else if (errors.length === 0) {
        updateStep(2, 'done', `✅ ${deliverables.length} deliverables creati, 0 errori`);
      } else {
        updateStep(2, 'done', `⚠️ ${deliverables.length} deliverables creati, ${errors.length} errori`);
      }

      // Telemetria: esito finale della run (patch riuscita/parziale/fallita).
      if (workflowFailed) {
        void reportCompatStep({
          runId: compatRunId, game: compatGame,
          engine: predictionResult?.engine || game.engine,
          step: 'patch', result: 'failure',
          stringsTotal: totalStr,
          targetLang: compatLang, errorCategory: 'patch_write',
        });
      } else {
        void reportCompatStep({
          runId: compatRunId, game: compatGame,
          engine: predictionResult?.engine || game.engine,
          step: 'patch', result: patchResult,
          // null, non 0: «non misurato» e «misurato zero» sono fatti diversi e
          // la vista pubblica li conta in modo diverso.
          stringsTotal: verdict.stringsTotal,
          stringsTranslated: verdict.stringsTranslated,
          errorCategory: patchResult === 'failure' ? 'patch_write' : undefined,
          targetLang: compatLang,
        });
        setPendingBootCheck({
          runId: compatRunId, gameKey: compatGame.key, gameName: compatGame.name,
          targetLang: compatLang, engine: predictionResult?.engine || game.engine,
        });
        // Telemetria OFF? Propone l'opt-in una sola volta (report retroattivo se accetta).
        maybeOfferCompatOptIn({
          runId: compatRunId, game: compatGame,
          engine: predictionResult?.engine || game.engine,
          result: patchResult,
          stringsTotal: verdict.stringsTotal,
          stringsTranslated: verdict.stringsTranslated,
          targetLang: compatLang,
        });
      }

      // ── VERIFICA DELL'EFFETTO (post-translation-truth) ──
      // "Completata al 100% con 0 errori" col gioco ancora in inglese è la
      // segnalazione più dettagliata del triage 26/07.
      //
      // Prima versione (28/07): si controllava che i file dichiarati dal
      // motore esistessero su disco. CORREZIONE 29/07 — quella verifica
      // passava sempre, quindi non verificava niente: cinque motori su sette
      // dichiarano come filePath la CARTELLA DEL GIOCO, e report, backup e
      // cartella delle traduzioni li scriviamo noi durante il run. Tutta
      // roba che esiste anche a patch completamente inefficace.
      //
      // Ora la prova la porta il backend: `proof` dice se il deliverable
      // dimostra qualcosa ('patched' = scritture nel gioco, 'runtime' =
      // loader installato che tradurrà giocando, 'none' = sottoprodotto) e
      // `stringsWritten` porta il contatore vero del patcher. L'esistenza su
      // disco resta come controprova per i deliverable probanti, ma da sola
      // non basta più a fare il verde.
      type Deliv = {
        filePath?: string | null;
        deliverableName?: string;
        proof?: 'patched' | 'runtime' | 'none';
        stringsWritten?: number;
      };
      const declared = deliverables as Deliv[];
      // Solo i deliverable che pretendono di aver cambiato il gioco.
      const proving = declared.filter(d => d?.proof === 'patched' || d?.proof === 'runtime');
      // Un 'patched' che dichiara 0 stringhe non ha scritto niente: non prova.
      const effective = proving.filter(d => d?.proof === 'runtime' || (d?.stringsWritten ?? 0) > 0);
      const stringsWritten = declared.reduce(
        (n, d) => n + (d?.proof === 'patched' ? (d?.stringsWritten ?? 0) : 0), 0,
      );
      const runtimeOnly = effective.length > 0 && effective.every(d => d?.proof === 'runtime');

      const missingPaths: string[] = [];
      const verifiedNames: string[] = [];
      for (const d of effective) {
        const name = d?.deliverableName || d?.filePath || '';
        if (!d?.filePath) {
          // Nessun percorso da controllare: la prova resta il contatore.
          verifiedNames.push(name);
          continue;
        }
        try {
          const exists = await invoke<boolean>('check_path_exists', { path: d.filePath });
          if (exists) verifiedNames.push(name); else missingPaths.push(d.filePath);
        } catch {
          // Check non eseguibile (comando assente, permessi): fail-open sul
          // contatore del patcher, che è comunque la prova principale. Si
          // conta come verificato — se invece lo si scartasse, un ambiente in
          // cui check_path_exists fallisce sempre trasformerebbe ogni patch
          // riuscita in un falso allarme.
          verifiedNames.push(name);
        }
      }

      // Save result for completion wizard
      setAutoTranslateResult({
        // `success` qui è in scala 0-1 (dal success_rate Rust), ma il campo
        // successRate del wizard viaggia in PERCENTO come negli altri 4
        // percorsi: convertiamo QUI, alla frontiera — non nel componente.
        successRate: Math.round(success * 100),
        duration,
        deliverables: deliverables.length,
        errors: errors.length,
        engine: game.engine || 'Unknown',
        targetLang: targetLang || language || 'it',
        // ⚠️ Qui c'era `translatedStrings || totalStrings || 0`: quando le
        // tradotte erano 0 il fallback mostrava IL TOTALE al posto loro, cioè
        // il numero più alto possibile proprio nel caso peggiore. Il wizard
        // diceva «1477 stringhe tradotte» su una run che non ne aveva scritta
        // nessuna. Ora mostra le stringhe entrate davvero nel gioco.
        stringsTranslated: executionResult?.injectedStrings ?? executionResult?.translatedStrings ?? 0,
        stringsTotal: executionResult?.totalStrings ?? 0,
        verification: {
          checked: proving.length,
          verified: verifiedNames.length,
          missing: missingPaths,
          verifiedNames,
          stringsWritten,
          stringsTotal: verdict.stringsTotal ?? undefined,
          runtimeOnly,
        },
        ...(executionResult?.missCauses ? { byCause: executionResult.missCauses } : {}),
      });

    } catch (error: unknown) {
      clientLogger.error('[AutoTranslate] Workflow execution failed:', String(error));
      void reportCompatStep({
        runId: compatRunId, game: compatGame, engine: game.engine,
        step: compatStage, result: 'failure',
        targetLang: compatLang, errorCategory: classifyCompatError(error),
      });
      void reportCrash({ error, area: 'pipeline', engine: game.engine, gameKey: compatGame.key });
      setAutoTranslateError(String(error) || 'Errore durante l\'esecuzione del workflow');
      runToast.error(t('common.erroreDuranteLaTraduzioneAutomatica'));
      // Cleanup workflow listener on error too
      if (unlistenWorkflow) unlistenWorkflow();
    } finally {
      autoTranslateRunningRef.current = false;
      setAutoTranslateBusy(false);
      setAutoTranslateProgress('');
    }
  };

  // ═══ MIGLIORA CON AI ═══
  const upgradeWithAI = async () => {
    if (!game?.installPath || isAiUpgrading) return;
    setIsAiUpgrading(true);
    setAiUpgradeProgress(null);

    try {
      const gameName = game.title || game.name || 'Game';
      const lang = language || 'it';

      // 1. Leggi stringhe catturate
      interface CapturedEntry { original: string; translated: string; line_number: number; }
      const captured = await invoke<CapturedEntry[]>('read_captured_translations', {
        gamePath: game.installPath,
        lang,
      });

      if (!captured || captured.length === 0) {
        toast.error(t('gameDetail.errNoStringsCaptured'));
        return;
      }

      // 2. Filtra stringhe non ancora tradotte (tradotto = originale, oppure vuoto)
      const toTranslate = captured.filter(e => !e.translated || e.translated === e.original);
      const alreadyTranslated = captured.filter(e => e.translated && e.translated !== e.original);
      const total = toTranslate.length;
      setAiUpgradeProgress({ current: 0, total });

      toast.info(`Traduco ${total} stringhe con AI (${alreadyTranslated.length} già tradotte)...`);

      // 3. Traduci in batch da 15 stringhe alla volta
      const BATCH = 15;
      const translated: CapturedEntry[] = [...alreadyTranslated];

      // Contatori di QUESTA sessione: `translated` parte da `alreadyTranslated`,
      // quindi contare su di lui direbbe "tradotte" anche stringhe già presenti
      // da prima. È la stessa aritmetica compiacente del toast GameMaker.
      let cambiateOra = 0;
      let fallitiOra = 0;

      for (let i = 0; i < toTranslate.length; i += BATCH) {
        const batch = toTranslate.slice(i, i + BATCH);

        // Stesso difetto del path Unreal: il comando ritorna { translated_text },
        // non una stringa. Con `invoke<string>` ogni batch andava in eccezione.
        const parts = await traduciConSplit(batch.map(e => e.original), lang);
        batch.forEach((e, idx) => {
          const tr = parts[idx];
          // Una non tradotta non si passa: write_translation_file scrive anche
          // le righe uguali all'originale, e l'inglese coprirebbe Google.
          if (tr && tr !== e.original) {
            cambiateOra++;
            translated.push({ original: e.original, translated: tr, line_number: e.line_number });
          } else {
            fallitiOra++;
          }
        });

        setAiUpgradeProgress({ current: Math.min(i + BATCH, total), total });
      }

      // Nessuna stringa cambiata = file di traduzione identico all'originale:
      // si scriverebbe senza errori e il gioco resterebbe in lingua originale.
      if (cambiateOra === 0) {
        clientLogger.error(`[AiUpgrade] 0 stringhe cambiate su ${toTranslate.length} (${fallitiOra} fallite): file NON scritto`);
        toast.error(t('gameDetail.errNoTranslationEffect'), {
          description: `0/${toTranslate.length} — ${fallitiOra} ${t('common.failed')}`,
        });
        return;
      }

      // 4. Scrivi file di traduzione statica, sopra quello che c'è già: il
      // file è lo stesso di String it, che può contenere ore di
      // pre-traduzione. Le righe nuove dell'AI vincono, quelle di String it
      // vincono su Google.
      const own = await invoke<CapturedEntry[]>('read_translation_file', { gamePath: game.installPath, lang, gameName })
        .catch((): CapturedEntry[] => []);
      const merged = new Map<string, CapturedEntry>();
      for (const e of [...alreadyTranslated, ...own, ...translated.slice(alreadyTranslated.length)]) merged.set(e.original, e);
      const resultPath = await invoke<string>('write_translation_file', {
        gamePath: game.installPath,
        lang,
        gameName,
        entries: Array.from(merged.values()),
      });

      if (fallitiOra > 0) {
        toast.warning(`${cambiateOra}/${toTranslate.length} ${t('gameDetail.stringsTranslated')} — ${fallitiOra} ${t('common.failed')}`);
      } else {
        toast.success(`✅ ${cambiateOra} ${t('gameDetail.stringsTranslated')}`);
      }
      clientLogger.debug('[AiUpgrade] File scritto:', resultPath);

    } catch (e: unknown) {
      clientLogger.error('[AiUpgrade] Errore:', String(e));
      toast.error(`Errore traduzione AI: ${String(e) || 'sconosciuto'}`);
    } finally {
      setIsAiUpgrading(false);
      setAiUpgradeProgress(null);
    }
  };


  if (isLoading) {
    return (
      <div className="flex flex-col h-[calc(100vh-4rem)] bg-transparent overflow-hidden">
        {/* Header skeleton */}
        <div className="h-14 border-b border-noir-800/40 bg-noir-950/90 backdrop-blur-2xl flex items-center gap-3 px-5 shrink-0">
          <div className="w-9 h-9 rounded-xl bg-noir-800/40 animate-pulse" />
          <div className="h-px w-px bg-noir-800/60" />
          <div className="w-7 h-7 rounded-lg bg-noir-800/40 animate-pulse" />
          <div className="w-40 h-4 rounded-md bg-noir-800/40 animate-pulse" />
          <div className="ml-auto w-9 h-9 rounded-xl bg-noir-800/30 animate-pulse" />
        </div>
        <div className="flex-1 overflow-y-auto p-4">
          <div className="max-w-[1400px] mx-auto space-y-4">
            {/* Hero card skeleton */}
            <div className="rounded-2xl border border-noir-800/20 bg-noir-900/20 overflow-hidden relative">
              <div className="absolute inset-0 bg-gradient-to-r from-transparent via-noir-800/5 to-transparent animate-[shimmer_2s_infinite] pointer-events-none" style={{backgroundSize: '200% 100%'}} />
              <div className="flex flex-col lg:flex-row">
                <div className="lg:w-[250px] shrink-0 p-5">
                  <div className="aspect-[2/3] w-full rounded-xl bg-noir-800/30 animate-pulse" />
                </div>
                <div className="flex-1 p-6 space-y-4">
                  <div className="w-3/4 h-8 rounded-lg bg-noir-800/30 animate-pulse" />
                  <div className="w-1/3 h-3 rounded bg-noir-800/20 animate-pulse" />
                  <div className="space-y-2 mt-4">
                    <div className="w-full h-3.5 rounded bg-noir-800/20 animate-pulse" />
                    <div className="w-5/6 h-3.5 rounded bg-noir-800/20 animate-pulse" />
                    <div className="w-2/3 h-3.5 rounded bg-noir-800/20 animate-pulse" />
                  </div>
                  <div className="flex gap-2 mt-5">
                    {[1,2,3,4].map(i => <div key={i} className="w-20 h-7 rounded-lg bg-noir-800/20 animate-pulse" />)}
                  </div>
                  <div className="flex gap-2 mt-4 pt-4 border-t border-noir-800/20">
                    {[1,2,3].map(i => <div key={i} className="w-24 h-8 rounded-lg bg-noir-800/20 animate-pulse" />)}
                  </div>
                </div>
              </div>
            </div>
            {/* CTA skeleton */}
            <div className="w-full h-14 rounded-xl bg-rouge-500/5 border border-rouge-500/10 animate-pulse" />
            {/* Screenshot skeleton */}
            <div className="rounded-2xl border border-noir-800/20 bg-noir-900/15 p-4 space-y-2">
              <div className="w-full aspect-video rounded-xl bg-noir-800/20 animate-pulse" />
              <div className="grid grid-cols-5 gap-1.5">
                {[1,2,3,4,5].map(i => <div key={i} className="aspect-video rounded-lg bg-noir-800/15 animate-pulse" />)}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!game) {
    return (
      <div className="flex flex-col h-[calc(100vh-4rem)] items-center justify-center bg-transparent">
        <div className="text-center space-y-4">
          <div className="w-20 h-20 mx-auto rounded-2xl bg-noir-900/60 border border-noir-800/50 flex items-center justify-center">
            <Gamepad2 className="h-8 w-8 text-noir-600" />
          </div>
          <h1 className="text-xl font-bold text-noir-300">{t('common.giocoNonTrovato')}</h1>
          <p className="text-sm text-noir-500 max-w-sm">{t('gameDetail.notInLibrary')}</p>
          <Link href="/library">
            <Button variant="outline" className="mt-2 h-10 px-5 bg-noir-900/50 border-noir-700/50 text-noir-300 hover:text-white hover:bg-noir-800 rounded-xl">
              <ArrowLeft className="h-4 w-4 mr-2" /> {t('gameDetail.backToLibrary')}</Button>
          </Link>
        </div>
      </div>
    );
  }

  // Determina colore gradiente in base al genere
  const getGenreGradient = () => {
    const firstGenre = game?.genres?.[0];
    const genre = (typeof firstGenre === 'string' ? firstGenre : firstGenre?.description)?.toLowerCase() || '';
    if (genre.includes('horror') || genre.includes('survival')) {
      return {
        border: 'border-red-500/20',
        bg: 'bg-gradient-to-r from-red-950/80 via-rouge-950/60 to-orange-950/80',
        blur1: 'bg-red-500/10',
        blur2: 'bg-orange-500/10',
        text: 'from-red-300 via-rouge-300 to-orange-300',
        accent: 'text-red-400',
        accent2: 'text-orange-400',
        borderLine: 'border-red-500/20'
      };
    } else if (genre.includes('action') || genre.includes('shooter')) {
      return {
        border: 'border-amber-500/20',
        bg: 'bg-gradient-to-r from-amber-950/80 via-orange-950/60 to-red-950/80',
        blur1: 'bg-amber-500/10',
        blur2: 'bg-red-500/10',
        text: 'from-amber-300 via-orange-300 to-red-300',
        accent: 'text-amber-400',
        accent2: 'text-orange-400',
        borderLine: 'border-amber-500/20'
      };
    } else if (genre.includes('rpg') || genre.includes('role')) {
      return {
        border: 'border-rouge-500/20',
        bg: 'bg-gradient-to-r from-rouge-950/80 via-rouge-950/60 to-rouge-950/80',
        blur1: 'bg-rouge-500/10',
        blur2: 'bg-rouge-500/10',
        text: 'from-rouge-300 via-rouge-300 to-rouge-300',
        accent: 'text-rouge-400',
        accent2: 'text-rouge-400',
        borderLine: 'border-rouge-500/20'
      };
    } else if (genre.includes('strategy') || genre.includes('simulation')) {
      return {
        border: 'border-emerald-500/20',
        bg: 'bg-gradient-to-r from-emerald-950/80 via-noir-950/60 to-noir-950/80',
        blur1: 'bg-emerald-500/10',
        blur2: 'bg-noir-500/10',
        text: 'from-emerald-300 via-noir-300 to-noir-300',
        accent: 'text-emerald-400',
        accent2: 'text-noir-400',
        borderLine: 'border-emerald-500/20'
      };
    } else if (genre.includes('adventure') || genre.includes('indie')) {
      return {
        border: 'border-noir-500/20',
        bg: 'bg-gradient-to-r from-noir-950/80 via-noir-950/60 to-rouge-950/80',
        blur1: 'bg-noir-500/10',
        blur2: 'bg-rouge-500/10',
        text: 'from-noir-300 via-noir-300 to-rouge-300',
        accent: 'text-noir-400',
        accent2: 'text-noir-400',
        borderLine: 'border-noir-500/20'
      };
    } else if (genre.includes('sport') || genre.includes('racing')) {
      return {
        border: 'border-green-500/20',
        bg: 'bg-gradient-to-r from-green-950/80 via-lime-950/60 to-emerald-950/80',
        blur1: 'bg-green-500/10',
        blur2: 'bg-lime-500/10',
        text: 'from-green-300 via-lime-300 to-emerald-300',
        accent: 'text-green-400',
        accent2: 'text-lime-400',
        borderLine: 'border-green-500/20'
      };
    }
    // Default scuro elegante
    return {
      border: 'border-noir-500/20',
      bg: 'bg-gradient-to-br from-noir-900/80 via-noir-950/40 to-noir-900/80',
      blur1: 'bg-noir-500/5',
      blur2: 'bg-noir-500/5',
      text: 'from-noir-300 via-noir-300 to-noir-400',
      accent: 'text-noir-400',
      accent2: 'text-noir-400',
      borderLine: 'border-noir-500/20',
      button: 'from-noir-700 to-noir-600 shadow-noir-500/20'
    };
  };

  const theme = getGenreGradient();

  const heroImg = game.heroUrl || game.headerUrl || fallbackImage || '';
  const engineLabel = engineInfo?.engine || game.engine;
  const showEngine = engineLabel && engineLabel !== 'Unknown' && engineLabel !== 'Sconosciuto';

  return (
    <div className="flex flex-col h-[calc(100vh-4rem)] bg-noir-950 overflow-y-auto custom-scrollbar">

      {/* ═══ IMMERSIVE HERO — fullwidth ═══ */}
      <div className="relative shrink-0 overflow-hidden" style={{ minHeight: 340 }}>
        {/* BG image */}
        {heroImg && (
          <div className="absolute inset-0">
            <img
              src={heroImg}
              alt=""
              className="w-full h-full object-cover"
              onError={(e) => {
                const img = e.currentTarget;
                // Fallback chain: library_hero -> page_bg_generated -> capsule_616x353 -> SteamGridDB
                if (game.appid && game.appid > 0) {
                  if (img.src.includes('library_hero')) {
                    img.src = `https://cdn.akamai.steamstatic.com/steam/apps/${game.appid}/page_bg_generated_v6b.jpg`;
                    return;
                  }
                  if (img.src.includes('page_bg_generated')) {
                    img.src = `https://cdn.akamai.steamstatic.com/steam/apps/${game.appid}/capsule_616x353.jpg`;
                    return;
                  }
                }
                if (!fallbackImage) {
                  fetchFallbackImage();
                  img.style.display = 'none';
                }
              }}
            />
            <div className="absolute inset-0 bg-gradient-to-t from-noir-950 via-noir-950/70 to-noir-950/30" />
            <div className="absolute inset-0 bg-gradient-to-r from-noir-950/90 via-transparent to-noir-950/60" />
          </div>
        )}
        {!heroImg && <div className={`absolute inset-0 ${theme.bg}`} />}
        <div className={`absolute -top-32 -right-32 w-[500px] h-[500px] rounded-full blur-[120px] ${theme.blur1} opacity-20 pointer-events-none`} />

        {/* Back button (floating) */}
        <Link href="/library" className="absolute top-4 left-4 z-20">
          <button className="h-9 w-9 rounded-xl bg-black/40 hover:bg-black/60 backdrop-blur-md border border-white/10 flex items-center justify-center text-white/70 hover:text-white transition-all">
            <ArrowLeft className="h-4 w-4" />
          </button>
        </Link>

        {/* Metacritic score (floating top-right) — cliccabile se URL disponibile */}
        {game?.metacritic && game.metacritic.score > 0 && (
          <a
            href={game.metacritic.url || `https://www.metacritic.com/search/${encodeURIComponent(game.title || '')}/`}
            target="_blank"
            rel="noopener noreferrer"
            className="absolute top-4 right-6 z-20 flex flex-col items-center gap-1 group cursor-pointer"
            title={t('gameDetail.openMetacritic')}
          >
            <div className={`w-14 h-14 rounded-xl flex items-center justify-center text-xl font-black text-white shadow-lg transition-transform group-hover:scale-110 ${
              game.metacritic.score >= 75 ? 'bg-[#66cc33]' : game.metacritic.score >= 50 ? 'bg-[#ffcc33]' : 'bg-[#ff0000]'
            }`}>
              {game.metacritic.score}
            </div>
            <span className="text-2xs font-bold uppercase tracking-widest text-white/50 group-hover:text-white/80 transition-colors">Metacritic</span>
          </a>
        )}

        {/* Hero content overlay */}
        <div className="relative z-10 flex items-start gap-6 px-6 pb-6 pt-16 max-w-[1400px] mx-auto">
          {/* Cover */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, ease: [0.23, 1, 0.32, 1] }}
            className="shrink-0 hidden lg:block"
          >
            <div className="relative w-[180px] aspect-[2/3] rounded-xl overflow-hidden shadow-2xl shadow-black/60 ring-1 ring-white/10 group">
              {(() => {
                // Priorità: fallbackImage (SteamGridDB) > coverUrl (library_600x900) > heroImg
                const coverSrc = fallbackImage || game.coverUrl || heroImg;
                return coverSrc && !imageError ? (
                  <img
                    src={coverSrc}
                    alt={t('gameDetail.cover')}
                    className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-105"
                    onError={() => {
                      // Se library_600x900 fallisce, triggera fetch SteamGridDB; altrimenti mostra placeholder
                      if (!fallbackImage) {
                        fetchFallbackImage();
                      } else {
                        setImageError(true);
                      }
                    }}
                  />
                ) : (
                  <div className="w-full h-full bg-gradient-to-br from-noir-800 to-noir-900 flex items-center justify-center"><Gamepad2 className="h-10 w-10 text-noir-600" /></div>
                );
              })()}
              <button className="absolute bottom-2 right-2 px-2 py-1 rounded-md bg-black/50 hover:bg-black/70 backdrop-blur-md border border-white/10 text-white/70 hover:text-white opacity-0 group-hover:opacity-100 transition-all text-2xs font-bold uppercase tracking-wider flex items-center gap-1" onClick={() => setIsCoverPickerOpen(true)}>
                <ImageIcon className="h-2.5 w-2.5" /> {t('gameDetail.cover')}</button>
            </div>
          </motion.div>

          {/* Title + meta */}
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.05 }}
            className="flex-1 min-w-0 space-y-3"
          >
            {/* Badges row */}
            <div className="flex items-center gap-2 flex-wrap">
              <span className={`text-2xs font-black uppercase tracking-widest px-2.5 py-1 rounded-md border ${
                game.platform === 'Steam' ? 'text-noir-300 bg-noir-500/15 border-noir-500/25' :
                game.platform === 'GOG' ? 'text-rouge-300 bg-rouge-500/15 border-rouge-500/25' :
                'text-noir-300 bg-white/10 border-white/15'
              }`}>{game.platform || 'Steam'}</span>
              {showEngine && (
                <span className="text-2xs font-bold uppercase tracking-widest px-2.5 py-1 rounded-md text-noir-300 bg-noir-500/15 border border-noir-500/25 flex items-center gap-1">
                  <Cpu className="h-3 w-3" /> {engineLabel}
                </span>
              )}
              {game.isInstalled && (
                <span className="text-2xs font-bold uppercase tracking-widest px-2.5 py-1 rounded-md text-emerald-300 bg-emerald-500/15 border border-emerald-500/25 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]" /> {t('gameDetails.installed')}</span>
              )}
              {isDetectingEngine && <Settings className="h-3.5 w-3.5 text-noir-500 animate-spin" />}
            </div>

            {/* Title */}
            <h1 className={`text-2xl lg:text-4xl font-black tracking-tight bg-gradient-to-r ${theme.text} bg-clip-text text-transparent leading-[1.05] drop-shadow-lg`}>
              {game.title || game.name}
            </h1>

            {/* Developer + release */}
            <div className="flex items-center gap-2 text-xs text-noir-400">
              {game.developers?.[0] && <span className="font-semibold text-noir-300">{game.developers[0]}</span>}
              {game.developers?.[0] && game.publishers?.[0] && game.developers[0] !== game.publishers[0] && <><span className="text-noir-600">|</span><span>{game.publishers[0]}</span></>}
              {((typeof game.release_date === 'object' && game.release_date?.date) || game.releaseDate) && <><span className="text-noir-600">|</span><span>{(typeof game.release_date === 'object' ? game.release_date?.date : game.release_date) || (typeof game.releaseDate === 'string' ? game.releaseDate : game.releaseDate ? new Date(Number(game.releaseDate) * 1000).toLocaleDateString(language === 'it' ? 'it-IT' : 'en-US', { year: 'numeric', month: 'short' }) : '')}</span></>}
            </div>

            {/* Genre pills + scores inline */}
            <div className="flex items-center gap-2 flex-wrap">
              {game.genres?.filter(g => typeof g === 'object' && g?.description).slice(0, 4).map((genre, i) => (
                <span key={i} className="text-2xs font-semibold px-2.5 py-1 rounded-md bg-white/[0.06] border border-white/[0.08] text-noir-300">{typeof genre === 'object' ? genre.description : genre}</span>
              ))}
              {typeof game.recommendations === 'object' && game.recommendations != null && (game.recommendations.total ?? 0) > 0 && (
                <span className="text-2xs font-bold px-2.5 py-1 rounded-md text-noir-300 bg-noir-500/10 border border-noir-500/15">👍 {(game.recommendations.total ?? 0).toLocaleString()}</span>
              ) || typeof game.recommendations === 'number' && game.recommendations > 0 && (
                <span className="text-2xs font-bold px-2.5 py-1 rounded-md text-noir-300 bg-noir-500/10 border border-noir-500/15">👍 {game.recommendations.toLocaleString()}</span>
              )}
              {(game.playtime_forever ?? 0) > 0 && (
                <span className="text-2xs font-bold px-2.5 py-1 rounded-md text-rouge-300 bg-rouge-500/10 border border-rouge-500/15 flex items-center gap-1"><Clock className="h-3 w-3" /> {Math.round((game.playtime_forever ?? 0) / 60)}h</span>
              )}
            </div>

            {/* Lingue del gioco — rilevate dai file di localizzazione (+ Steam se presenti) */}
            {(() => {
              const merged = mergeGameLanguages(detectedLanguages, storeLanguages(game));
              if (merged.length === 0) return null;
              // ⭐ LA DOMANDA PER CUI L'UTENTE APRE QUESTA PAGINA È UNA SOLA:
              //    «il gioco è nella mia lingua?». Fino all'11/08/2026 doveva
              //    dedurla da un massimo di 12 bandierine — e due di quelle si
              //    somigliano al punto da rendere la deduzione sbagliata:
              //    lo spagnolo latinoamericano usa 🇲🇽 (language-flags.tsx:13),
              //    che a 16px è lo stesso tricolore verticale dell'italiano.
              //    Successo reale il giorno stesso su M.O.L.E: la bandiera
              //    messicana è stata letta come italiana e il gioco è sembrato
              //    già tradotto. È un falso negativo che costa una traduzione
              //    mai fatta — il contrario esatto dello scopo dell'app.
              //    Quindi la risposta si SCRIVE, non si fa dedurre.
              const presence = languagePresence();
              const hasTarget = presence.present;
              const targetName = currentFlag?.label ?? targetLang.toUpperCase();
              return (
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-2xs font-semibold uppercase tracking-wider text-noir-500 flex items-center gap-1">
                    <Languages className="h-3 w-3" /> {t('gameDetails.gameLanguages') || 'Lingue'}
                  </span>
                  <LanguageFlags supportedLanguages={merged} maxFlags={12} />
                  <span className="text-2xs text-noir-500">({merged.length})</span>
                  <span
                    className={`text-2xs font-bold px-2 py-0.5 rounded-md border ${
                      hasTarget
                        ? 'text-emerald-300 bg-emerald-500/10 border-emerald-500/20'
                        : 'text-amber-300 bg-amber-500/10 border-amber-500/20'
                    }`}
                  >
                    {(hasTarget
                      ? t('gameDetails.targetLangPresent')
                      : t('gameDetails.targetLangMissing')
                    ).replace('{lang}', targetName)}
                  </span>
                  <LanguageSourceLeds presence={presence} />
                </div>
              );
            })()}

            {/* Descrizione */}
            {(translatedDescription || game.shortDescription || game.description) && (
              <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 }} className="rounded-xl bg-white/[0.02] border border-white/[0.06] p-4">
                <p className="text-[13px] text-noir-300/90 leading-relaxed line-clamp-3">{translatedDescription || game.shortDescription || game.detailedDescription || game.aboutGame || game.description}</p>
                {game.description && !translatedDescription && language !== 'en' && (
                  <button className="text-2xs text-rouge-400 hover:text-rouge-300 mt-1.5 flex items-center gap-1 font-semibold" onClick={() => translateDescription(game.description, true)}>
                    <Languages className="h-3 w-3" /> {t('gameDetail.translateIn')}{language.toUpperCase()}
                  </button>
                )}
              </motion.div>
            )}

            {/* HowLongToBeat Stats */}
            <HltbStats gameName={game.title || game.name || ''} />
          </motion.div>

          {/* Action buttons (right side — desktop) */}
          <motion.div
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.4, delay: 0.1 }}
            className="shrink-0 hidden lg:flex flex-col gap-2 items-stretch w-[200px]"
          >
            {highlightStringIt && (
              <style>{`
                @keyframes firstGamePulse {
                  0%, 100% { box-shadow: 0 0 0 0 rgba(255,59,74,0.55), 0 10px 30px rgba(255,59,74,0.45); }
                  50% { box-shadow: 0 0 0 8px rgba(255,59,74,0), 0 10px 30px rgba(255,59,74,0.65); }
                }
                .first-game-pulse { animation: firstGamePulse 1.2s ease-out infinite; }
              `}</style>
            )}
            {game.isInstalled && (
              <button className="h-12 flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-500 hover:to-emerald-400 text-white font-bold text-xs uppercase tracking-widest shadow-lg shadow-emerald-500/25 hover:shadow-emerald-500/40 transition-all border border-emerald-400/20 group"
                onClick={async () => { if ((game.appid ?? 0) > 0) { const u = `steam://rungameid/${game.appid}`; try { const { open: shellOpen } = await import('@tauri-apps/plugin-shell'); await shellOpen(u); } catch { window.location.href = u; } } }}
              >
                <Play className="h-4 w-4 fill-current group-hover:scale-110 transition-transform" /> {t('gameDetail.play')}</button>
            )}
            <div className="flex flex-col items-stretch">
              <div className="flex items-stretch gap-0">
                {/* ── Bottone STRING IT! (HERO — azione principale) ── */}
                <button ref={stringItBtnRef} className={`glass-red h-12 flex-1 flex items-center justify-center gap-2 rounded-l-lg text-white font-extrabold text-xs uppercase tracking-widest transition-colors border-r-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rouge-300 disabled:opacity-70${highlightStringIt ? ' first-game-pulse ring-2 ring-rouge-300/70' : ''}`}
                  onClick={() => { setHighlightStringIt(false); handleStringIt(); }}
                  disabled={autoTranslateBusy}
                  title={t('common.avviaLaTraduzioneCompletaDelGioco')}
                >
                  {autoTranslateBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" fill="currentColor" />} {autoTranslateBusy ? (autoTranslateProgress ? t('gameDetail.translatingProgress').replace('{progress}', autoTranslateProgress) : t('gameDetails.translating')) : t('common.stringIt')}
                </button>
                {/* ── Bandierina lingua target ── */}
                <div className="relative" ref={langPickerRef}>
                  <button
                    className="glass-red h-12 px-2.5 flex items-center gap-1 rounded-r-lg text-white text-2xs font-bold uppercase tracking-wider transition-colors border-l-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rouge-300"
                    onClick={() => setShowLangPicker(!showLangPicker)}
                    onKeyDown={(e) => { if (e.key === 'Escape') setShowLangPicker(false); }}
                    aria-haspopup="listbox"
                    aria-expanded={showLangPicker}
                    title={`${t('gameDetail.targetLanguage')}: ${currentFlag.label}`}
                    aria-label={`${t('gameDetail.targetLanguage')}: ${currentFlag.label}`}
                  >
                    <span className="text-base leading-none">{currentFlag.flag}</span>
                    <ChevronDown className="h-3 w-3 opacity-70" />
                  </button>
                  {showLangPicker && (
                    <div className="absolute right-0 top-full mt-1 z-50 bg-[#0f1318] border border-white/10 rounded-xl shadow-2xl shadow-black/60 py-1.5 w-48 max-h-72 overflow-y-auto custom-scrollbar">
                      {TARGET_LANGUAGES.map(lang => {
                        return (
                          <button
                            key={lang.code}
                            className={`w-full flex items-center gap-2.5 px-3 py-1.5 text-left text-[11px] transition-colors ${targetLang === lang.code ? 'bg-rouge-600/30 text-rouge-300 font-bold' : 'text-noir-300 hover:bg-white/5 hover:text-white'}`}
                            onClick={() => { setTargetLang(lang.code); setShowLangPicker(false); }}
                          >
                            <span className="text-sm">{lang.flag}</span>
                            <span>{lang.label}</span>
                            <span className="ml-auto text-micro text-noir-500 uppercase">{lang.code}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
              {translationStrategy?.ready && (
                <div className="text-2xs text-center mt-1 text-noir-500 tracking-wide">
                  {translationStrategy.engine} · {findMethod(translationPlan, 'unity-loc-tables')
                    ? t('stringItPlan.unityStaticHint')
                    : translationStrategy.detail}
                </div>
              )}
              {translationPlan && <StringItPlan plan={translationPlan} />}
              {/* Scelte tecniche (preset di costo, motore locale/online, indice):
                  i default vanno bene, quindi stanno dietro "Opzioni avanzate". */}
              <details className="mt-1.5 group/adv">
                <summary className="cursor-pointer select-none text-center text-micro font-bold uppercase tracking-wider text-noir-500 hover:text-noir-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rouge-300 rounded">
                  {t('gameDetail.advancedOptions')}
                </summary>
              {/* ── Motore AI: LOCALE o ONLINE, sceglie l'utente ─────────────
                  Il ramo cloud della pipeline Ren'Py esisteva dal 07/08 ma era
                  pilotabile SOLO da localStorage: nessun pulsante, quindi per
                  l'utente non esisteva — un ramo senza interruttore nasce già
                  irraggiungibile. Dal 15/08 TUTTI e sei i motori file-based
                  hanno ramo cloud E picker montato qui. ⚠️ Questo commento è
                  già stato bugiardo due volte (diceva «restano Hendrix e RPG
                  Maker» a lavoro fatto) e la roadmap l'ha copiato: se cambi i
                  rami qui sotto, cambia ANCHE queste righe. */}
              {/* Costo/qualità: vale per OGNI motore, perché la catena di
                  provider è la stessa per tutti — quindi sta fuori dai rami
                  per-motore qui sotto, non dentro. Compare solo quando la via
                  scelta passa dal cloud: su Ollama locale non si spende, e un
                  selettore di prezzo davanti a una traduzione gratuita
                  confonderebbe invece di informare. */}
              <ChainPresetPicker
                value={chainPreset}
                onChange={changeChainPreset}
                disabled={autoTranslateBusy}
                stringhe={translationStrategy?.stringCount}
              />
              {isDanganronpa && (
                <BackendPicker
                  value={dr1Backend}
                  onChange={changeDr1Backend}
                  disabled={autoTranslateBusy}
                />
              )}
              {translationStrategy?.method === 'visionaire' && (
                <BackendPicker
                  value={visBackendChoice}
                  onChange={changeVisBackend}
                  disabled={autoTranslateBusy}
                />
              )}
              {translationStrategy?.method === 'tyranoscript' && (
                <BackendPicker
                  value={tyBackendChoice}
                  onChange={changeTyBackend}
                  disabled={autoTranslateBusy}
                />
              )}
              {translationStrategy?.method === 'hendrix' && (
                <BackendPicker
                  value={hxBackendChoice}
                  onChange={changeHxBackend}
                  disabled={autoTranslateBusy}
                />
              )}
              {translationStrategy?.method === 'rpgmaker' && (
                <BackendPicker
                  value={rpgBackendChoice}
                  onChange={changeRpgBackend}
                  disabled={autoTranslateBusy}
                />
              )}
              {translationStrategy?.method === 'renpy' && (
                <>
                  <BackendPicker
                    value={renpyBackend}
                    onChange={changeRenpyBackend}
                    disabled={autoTranslateBusy}
                  />
                  <label
                    className="mt-1 flex items-center gap-1.5 text-micro font-bold uppercase tracking-wider text-noir-500 hover:text-noir-300 transition-colors cursor-pointer"
                    title={t('translationBackend.testBatchHint').replace('{n}', String(RENPY_TEST_BATCH_SIZE))}
                  >
                    <input
                      type="checkbox"
                      className="h-3 w-3 accent-rouge-500"
                      checked={renpyTestBatch}
                      disabled={autoTranslateBusy}
                      onChange={(e) => setRenpyTestBatch(e.target.checked)}
                    />
                    {t('translationBackend.testBatch').replace('{n}', String(RENPY_TEST_BATCH_SIZE))}
                  </label>
                  {/* Nessun pulsante Stop qui: vive sul widget di progresso
                      globale (canCancel/onCancel passati a startHeroTracking),
                      che resta raggiungibile anche cambiando pagina. */}
                </>
              )}
              {/* ── Indicizza ora: qui il gioco e' gia' il contesto attivo, quindi
                  TM + glossario + lore si scaldano senza passare da Impostazioni. ── */}
              <button
                className="h-7 mt-1.5 flex items-center justify-center gap-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-noir-400 hover:text-white text-micro font-bold uppercase tracking-wider transition-all disabled:opacity-50"
                onClick={runGameWarmIndex}
                disabled={warmIndexing}
                title={t('semanticIndex.hint')}
              >
                {warmIndexing
                  ? <><Loader2 className="h-3 w-3 animate-spin" /> {warmProgress && warmProgress.total > 0
                      ? `${warmProgress.done}/${warmProgress.total}`
                      : t('semanticIndex.indexing')}</>
                  : <><Database className="h-3 w-3" /> {t('semanticIndex.button')}</>}
              </button>
              </details>
              <StringItResultPanel
                lastRun={lastRun}
                gamePath={game.installPath}
                gameKey={gameId}
                busy={autoTranslateBusy}
                onEntry={(entry) => setLastRun(prev => {
                  const next = appendEntry(prev ?? { startedAt: Date.now(), entries: [] }, entry);
                  if (gameId) saveRunResult(gameId, next);
                  return next;
                })}
              />
            </div>
            {game.platform === 'Steam' && (game.appid ?? 0) > 0 && (
              <a
                href={`https://store.steampowered.com/app/${game.appid}`}
                target="_blank"
                rel="noopener noreferrer"
                className="h-8 flex items-center justify-center gap-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-noir-400 hover:text-white text-micro font-bold uppercase tracking-wider transition-all no-underline"
              >
                <Globe className="h-3 w-3" /> Steam Store
              </a>
            )}
            {game.isInstalled && game.installPath && (
              <Link href={`/prediction-tool?name=${encodeURIComponent(game.title || game.name || '')}&installDir=${encodeURIComponent(game.installPath)}&engine=${encodeURIComponent(engineInfo?.engine || '')}&headerImage=${encodeURIComponent(game.headerImage || game.coverImage || '')}`}
                className="h-8 flex items-center justify-center gap-1.5 rounded-lg bg-rouge-500/10 hover:bg-rouge-500/20 border border-rouge-500/20 text-rouge-400 hover:text-rouge-300 text-micro font-bold uppercase tracking-wider transition-all no-underline"
              >
                <Brain className="h-3 w-3" /> P.T.
              </Link>
            )}
            {game.isInstalled && game.installPath && (
              <Link href={`/video-extractor?gamePath=${encodeURIComponent(game.installPath)}&gameName=${encodeURIComponent(game.title || game.name || '')}&gameId=${encodeURIComponent(game.appid?.toString() || game.id || '')}`}
                className="h-8 flex items-center justify-center gap-1.5 rounded-lg bg-rouge-500/10 hover:bg-rouge-500/20 border border-rouge-500/20 text-rouge-400 hover:text-rouge-300 text-micro font-bold uppercase tracking-wider transition-all no-underline"
              >
                <Film className="h-3 w-3" /> {t('gameDetail.video')}</Link>
            )}
          </motion.div>
        </div>
      </div>

      {/* ═══ MOBILE ACTION BAR (visible only on small screens) ═══ */}
      <div className="flex lg:hidden gap-2 px-4 py-2.5 bg-noir-950/95 border-t border-white/[0.04] shrink-0">
        {game.isInstalled && (
          <button className="flex-1 h-9 flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600/90 text-white font-bold text-2xs uppercase tracking-wider"
            onClick={async () => { if ((game.appid ?? 0) > 0) { const u = `steam://rungameid/${game.appid}`; try { const { open: shellOpen } = await import('@tauri-apps/plugin-shell'); await shellOpen(u); } catch { window.location.href = u; } } }}
          >
            <Play className="h-3.5 w-3.5 fill-current" /> {t('gameDetail.play')}</button>
        )}
        <button className={`flex-1 h-9 flex items-center justify-center gap-1.5 rounded-l-lg bg-gradient-to-r from-rouge-600 to-rouge-500 text-white font-bold text-2xs uppercase tracking-wider shadow-lg shadow-rouge-500/30${highlightStringIt ? ' first-game-pulse ring-2 ring-rouge-300/70' : ''}`}
          onClick={() => { setHighlightStringIt(false); handleStringIt(); }}
          disabled={autoTranslateBusy}
        >
          {autoTranslateBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" fill="currentColor" />} {autoTranslateBusy ? (autoTranslateProgress || '...') : 'String it!'}
        </button>
        <button className="h-9 px-2 flex items-center gap-0.5 rounded-r-lg bg-rouge-600/90 text-white text-xs font-bold"
          onClick={() => setShowLangPicker(!showLangPicker)}
        >
          {currentFlag.flag}
          <ChevronDown className="h-2.5 w-2.5 opacity-70" />
        </button>
        <button className="h-9 w-9 flex items-center justify-center rounded-lg bg-white/5 border border-white/10 text-noir-400"
          onClick={scanGameFiles}
        >
          <Search className="h-3.5 w-3.5" />
        </button>
        {game.isInstalled && game.installPath && (
          <Link href={`/prediction-tool?name=${encodeURIComponent(game.title || game.name || '')}&installDir=${encodeURIComponent(game.installPath)}&engine=${encodeURIComponent(engineInfo?.engine || '')}&headerImage=${encodeURIComponent(game.headerImage || game.coverImage || '')}`}
            className="h-9 w-9 flex items-center justify-center rounded-lg bg-rouge-500/10 hover:bg-rouge-500/20 border border-rouge-500/20 text-rouge-400 hover:text-rouge-300 transition-all no-underline"
          >
            <Brain className="h-3.5 w-3.5" />
          </Link>
        )}
        {game.isInstalled && game.installPath && (
          <Link href={`/video-extractor?gamePath=${encodeURIComponent(game.installPath)}&gameName=${encodeURIComponent(game.title || game.name || '')}&gameId=${encodeURIComponent(game.appid?.toString() || game.id || '')}`}
            className="h-9 w-9 flex items-center justify-center rounded-lg bg-rouge-500/10 hover:bg-rouge-500/20 border border-rouge-500/20 text-rouge-400 hover:text-rouge-300 transition-all no-underline"
          >
            <Film className="h-3.5 w-3.5" />
          </Link>
        )}
      </div>

      {/* ═══ SCROLLABLE CONTENT ═══ */}
      <div className="shrink-0 relative z-10">
        <div className="max-w-[1400px] mx-auto px-6 py-5 space-y-5">

          {/* ═══ AUTO-TRANSLATE STEPPER PANEL ═══ */}
          {autoTranslateActive && (
            <AutoTranslateStepper
              steps={autoTranslateSteps}
              error={(() => {
                // Se in questa corsa nessun provider AI ha tradotto, il motivo va
                // accanto all'errore: senza, «operazione fallita» non dice nulla.
                // I codici PAK_* sono chiavi che lo stepper riconosce: non si toccano.
                const aiFailure = getChainFailureSince(autoTranslateStartedAtRef.current);
                return autoTranslateError && aiFailure && !autoTranslateError.startsWith('PAK_')
                  ? `${autoTranslateError} — ${aiFailure}`
                  : autoTranslateError;
              })()}
              result={autoTranslateResult}
              currentFlagLabel={currentFlag.label}
              onClose={() => setAutoTranslateActive(false)}
              onClearResult={() => setAutoTranslateResult(null)}
              onCreatePatch={() => setShowGspackExport(true)}
              game={{ id: game.id || game.appid?.toString() || gameId, title: game.title, name: game.name, installPath: game.installPath, appid: game.appid }}
            />
          )}

          {/* ═══ FMV GAME BANNER — rilevato automaticamente ═══ */}
          {fmvInfo?.isFmvGame && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.2 }}
              className="relative overflow-hidden rounded-xl border border-rouge-500/30 bg-gradient-to-r from-rouge-950/60 via-rouge-950/40 to-rouge-950/60 p-4"
            >
              <div className="absolute -top-12 -right-12 w-40 h-40 rounded-full blur-3xl bg-rouge-500/20 pointer-events-none" />
              <div className="relative flex items-center gap-4">
                <div className="shrink-0 h-12 w-12 rounded-xl bg-rouge-500/20 border border-rouge-500/30 flex items-center justify-center">
                  <Film className="h-6 w-6 text-rouge-300" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-0.5">
                    <h3 className="text-sm font-bold text-rouge-200">🎬 {t('gameDetails.fmvGameDetected') || 'Gioco FMV rilevato'}</h3>
                    <span className="text-2xs px-1.5 py-0.5 rounded bg-rouge-500/20 text-rouge-300 border border-rouge-500/30 font-semibold uppercase tracking-wider">
                      {fmvInfo.totalFiles} {t('common.fileVideo') || 'file video'}
                    </span>
                  </div>
                  <p className="text-xs text-rouge-300/70">
                    {fmvInfo.totalSizeMB.toFixed(0)}  {t('gameDetails.mbUnit')} {fmvInfo.formats.slice(0, 3).join(', ')}
                    {fmvInfo.formats.length > 3 ? ` +${fmvInfo.formats.length - 3}` : ''}
                    {' — '}{t('gameDetails.fmvExtractHint') || 'estrai, converti e traduci i video del gioco'}
                  </p>
                </div>
                <Link
                  href={`/video-extractor?gamePath=${encodeURIComponent(game.installPath || '')}&gameName=${encodeURIComponent(game.title || game.name || '')}&gameId=${encodeURIComponent(game.appid?.toString() || game.id || '')}`}
                  className="shrink-0 h-9 px-4 flex items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-rouge-500 to-rouge-500 hover:from-rouge-400 hover:to-rouge-400 text-white text-xs font-bold uppercase tracking-wider shadow-lg shadow-rouge-500/30 transition-all no-underline"
                >
                  <Play className="h-3.5 w-3.5" />
                  {t('gameDetails.extractVideos') || 'Estrai Video'}
                </Link>
              </div>
            </motion.div>
          )}

          {/* ═══ SCREENSHOT GALLERY — horizontal scroll ═══ */}
          <ScreenshotGallery
            screenshots={game.screenshots || []}
            onScreenshotClick={setSelectedScreenshotIndex}
          />

          {/* Scan progress */}
          {isScanning && (
            <div className="flex items-center gap-3 bg-white/[0.02] p-4 rounded-xl border border-white/[0.06]">
              <Progress value={scanProgress} className="h-2 flex-1 bg-noir-800" />
              <span className="text-xs font-bold text-rouge-400 tabular-nums">{scanProgress}%</span>
            </div>
          )}

          {/* ═══ AVANZATE — tutto ciò che non serve al primo clic ═══
              String it! da solo copre il caso normale (rileva → estrai → traduci
              → applica). Gli strumenti qui sotto restano raggiungibili ma chiusi:
              una schermata che offre sette strade diverse per la stessa cosa
              costa fiducia quanto una funzione che non parte (lezione dei 64
              feedback: la gente non trovava funzioni che c'erano già). */}
          <button
            type="button"
            onClick={() => setShowAdvancedTools((v) => !v)}
            aria-expanded={showAdvancedTools}
            className="w-full flex items-center justify-between gap-2 px-4 py-2.5 rounded-xl bg-noir-900/40 border border-white/5 hover:border-white/10 text-noir-400 hover:text-[#c7d5e0] text-xs font-semibold transition-all"
          >
            <span className="flex items-center gap-2">
              <Wrench className="h-3.5 w-3.5" />
              {t('gameDetail.advancedTools')}
            </span>
            <ChevronDown className={`h-4 w-4 transition-transform ${showAdvancedTools ? 'rotate-180' : ''}`} />
          </button>

          {showAdvancedTools && (
          <>
          {/* ═══ «Strategia Ottimale» RIMOSSA da questa pagina — 10/08/2026 ═══
              Era una SECONDA pipeline completa, parallela e concorrente a
              «String it!», con un suo «Traduci Tutto». Due motivi per toglierla,
              il secondo dei quali è dirimente:

              1. Duplicazione: due pulsanti che promettono la stessa cosa sulla
                 stessa schermata, più una terza copia del motore rilevato e una
                 seconda fonte per lo stato della patch. La regola di questo
                 progetto è UN pulsante (String it!), e due CTA in concorrenza
                 la violano nel punto più visibile dell'app.

              2. ⛔ «Traduci Tutto» DICHIARAVA FALSI SUCCESSI: per Wolf RPG,
                 KiriKiri e GameMaker mostrava solo un toast «usa il tool X», e
                 il ramo `default` SIMULAVA la barra da 0 a 100; dopodiché tutti
                 gli step risultavano completati e si apriva il pannello
                 «Traduzione completata!» con «GIOCA ORA». Nessuna stringa
                 tradotta, successo annunciato — la famiglia di difetti che
                 questo progetto insegue da mesi ([fallimenti-muti]), e che nello
                 stepper di String it! era già stata estirpata.

              Il componente resta nel repo (non è stato cancellato): se serve,
              va ricablato DOPO aver sostituito la barra simulata con un esito
              onesto. Le informazioni che dava e che valeva la pena tenere —
              lingue del gioco, motore — sono già nell'hero. */}

          {/* ═══ BANNER TRADUZIONE COMUNITARIA (gamestranslator.it) ═══ */}
          <CommunityTranslationsBanner
            translations={communityTranslations}
            installPath={game.installPath}
            isInstallingZip={isInstallingCommunityZip}
            onInstallZip={installCommunityZip}
          />

          {/* ═══ BANNER AGGIORNAMENTO GIOCO ═══ */}
          {updateStatus && (updateStatus.update_detected || (!updateStatus.patch_intact && updateStatus.patch_type !== 'none')) && (
            <GameUpdateBanner
              updateStatus={updateStatus}
              installPath={game.installPath}
              targetLang={targetLang}
              isDismissing={isDismissingUpdate}
              isUntracking={isUntrackingGame}
              isUeAiUpgrading={isUeAiUpgrading}
              onDismiss={dismissUpdate}
              onUntrack={untrackGame}
              onUpgradeUEWithAI={upgradeUEWithAI}
            />
          )}

          {/* ═══ COMPATIBILITÀ COMMUNITY + CONFERMA BOOT (telemetria opt-in) ═══ */}
          <CompatCard game={compatRefFor(game)} targetLang={targetLang || language} />

          {/* ═══ VERIFICA FONT (glifi mancanti → □□□) ═══ */}
          <FontCheckCard
            installPath={game.installPath}
            engine={game.engine || engineInfo?.engine}
            targetLang={targetLang || language}
          />

          {/* ═══ INIEZIONE GLIFI GAMEMAKER (ADR-005: accenti/cirillico nel data.win) ═══ */}
          <GmGlyphCard
            installPath={game.installPath}
            engine={game.engine || engineInfo?.engine}
            targetLang={targetLang || language}
          />

          {/* ═══ DETTAGLI & STRUMENTI ═══ */}
          <GameToolsPanel
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            game={game as any}
            gameId={gameId}
            engineInfo={engineInfo}
            patchStatus={patchStatus}
            isScanning={isScanning}
            isInstallingPatch={isInstallingPatch}
            isAiUpgrading={isAiUpgrading}
            isUeAiUpgrading={isUeAiUpgrading}
            aiUpgradeProgress={aiUpgradeProgress}
            ueAiProgress={ueAiProgress}
            dlcGames={dlcGames}
            onScan={scanGameFiles}
            onInstallUnityPatch={handleInstallUnityPatch}
            onInstallUnrealPatch={handleInstallUnrealPatch}
            onUpgradeWithAI={upgradeWithAI}
            onUpgradeUEWithAI={upgradeUEWithAI}
            onOpenCoverPicker={() => setIsCoverPickerOpen(true)}
            onOpenGspackExport={() => setShowGspackExport(true)}
            onOpenGspackImport={() => setShowGspackImport(true)}
          />

          {/* ── Unreal Localization Panel ── */}
          {(game.engine === 'Unreal Engine' || engineInfo?.engine?.toLowerCase().includes('unreal')) && game.installPath && (
            <UnrealLocalizationPanel
              installPath={game.installPath}
              ueLocStatus={ueLocStatus}
              showPanel={showUeLocPanel}
              isUeAiUpgrading={isUeAiUpgrading}
              ueAiProgress={ueAiProgress}
              onTogglePanel={() => setShowUeLocPanel(v => !v)}
              onLoadStatus={loadUeLocStatus}
              onUpgradeUEWithAI={upgradeUEWithAI}
            />
          )}

          {/* ── Unity Assets Panel ── */}
          {(game.engine === 'Unity' || engineInfo?.engine?.toLowerCase().includes('unity')) && game.installPath && (
            <UnityAssetsPanel
              installPath={game.installPath}
              uabeaStatus={uabeaStatus}
              assetsFiles={assetsFiles}
              showPanel={showAssetsPanel}
              isDownloadingUabea={isDownloadingUabea}
              onTogglePanel={() => setShowAssetsPanel(v => !v)}
              onStatusLoaded={setUabeaStatus}
              onAssetsLoaded={setAssetsFiles}
              onDownloadingChange={setIsDownloadingUabea}
            />
          )}

          {/* ── Godot Translator (ponte alla pagina dedicata) ── */}
          {(game.engine?.toLowerCase().includes('godot') || engineInfo?.engine?.toLowerCase().includes('godot')) && game.installPath && (
            <div className="rounded-xl border border-noir-500/20 bg-gradient-to-r from-noir-950/50 to-noir-950/40 p-4 flex items-center gap-4">
              <div className="shrink-0 h-11 w-11 rounded-xl bg-noir-500/15 border border-noir-500/25 flex items-center justify-center">
                <Languages className="h-5 w-5 text-noir-300" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-sm font-bold text-noir-200">{t('gameDetail.godotDetected')}</h3>
                <p className="text-xs text-noir-300/70">{t('gameDetail.godotBridgeDesc')}</p>
              </div>
              <Link
                href={`/godot-translator?gamePath=${encodeURIComponent(game.installPath)}&gameName=${encodeURIComponent(game.title || game.name || '')}`}
                className="shrink-0 h-9 px-4 flex items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-noir-500 to-noir-500 hover:from-noir-400 hover:to-noir-400 text-white text-xs font-bold uppercase tracking-wider shadow-lg shadow-noir-500/25 transition-all no-underline"
              >
                <Languages className="h-3.5 w-3.5" />
                {t('gameDetail.openGodotTranslator')}
              </Link>
            </div>
          )}

          {/* ── Wolf RPG Patcher (ponte alla pagina dedicata) ── */}
          {(game.engine?.toLowerCase().includes('wolf') || engineInfo?.engine?.toLowerCase().includes('wolf')) && game.installPath && (
            <div className="rounded-xl border border-emerald-500/20 bg-gradient-to-r from-emerald-950/50 to-noir-950/40 p-4 flex items-center gap-4">
              <div className="shrink-0 h-11 w-11 rounded-xl bg-emerald-500/15 border border-emerald-500/25 flex items-center justify-center">
                <Wrench className="h-5 w-5 text-emerald-300" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-sm font-bold text-emerald-200">{t('gameDetail.wolfDetected')}</h3>
                <p className="text-xs text-emerald-300/70">{t('gameDetail.wolfBridgeDesc')}</p>
              </div>
              <Link
                href={`/wolfrpg-patcher?gamePath=${encodeURIComponent(game.installPath)}&gameName=${encodeURIComponent(game.title || game.name || '')}`}
                className="shrink-0 h-9 px-4 flex items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-emerald-500 to-noir-500 hover:from-emerald-400 hover:to-noir-400 text-white text-xs font-bold uppercase tracking-wider shadow-lg shadow-emerald-500/25 transition-all no-underline"
              >
                <Wrench className="h-3.5 w-3.5" />
                {t('gameDetail.openWolfPatcher')}
              </Link>
            </div>
          )}

          {/* ── GameMaker Translator ── */}
          {(game.engine?.toLowerCase().includes('gamemaker') || game.engine?.toLowerCase().includes('game maker') || engineInfo?.engine?.toLowerCase().includes('gamemaker')) && game.installPath && (
            <div className="rounded-xl bg-noir-900/60 border border-amber-500/20 p-3.5">
              <GameMakerTranslator gamePath={game.installPath} gameName={game.title || game.name || ''} targetLang={targetLang || language} />
            </div>
          )}
          </>
          )}
        </div>
      </div>

      {/* ═══ MODALS & DIALOGS (outside scroll container) ═══ */}

      {game && (
        <>
          {/* gameId: DEVE essere lo stesso identificatore con cui l'apply ha
              persistito le stringhe (riga ~1150/1168: game.id || appid), perché
              load_translation_strings cerca strings_<gameId>_<lang>.json. Con il
              solo appid («3200460» invece di «steam_3200460») il dialog non
              trovava nulla e rifiutava l'export ANCHE su un gioco tradotto —
              falso negativo trovato il 05/08 guardando il file su disco prima
              della prova in-app. */}
          <GspackExportDialog open={showGspackExport} onOpenChange={setShowGspackExport} gameName={game.title || game.name || ''} gameAppId={game.appid} platform={game.platform || 'Steam'} engine={engineInfo?.engine || game.engine} gameId={game.id || game.appid?.toString() || gameId || ''} targetLanguage={targetLang} />
          <GspackImportDialog open={showGspackImport} onOpenChange={setShowGspackImport} />
        </>
      )}

      {/* Screenshot Lightbox */}
      {selectedScreenshotIndex !== null && game?.screenshots && (
        <ScreenshotLightbox
          screenshots={game.screenshots}
          selectedIndex={selectedScreenshotIndex}
          onClose={() => setSelectedScreenshotIndex(null)}
          onNavigate={setSelectedScreenshotIndex}
        />
      )}

      {/* Cover Picker (Supporta giochi Steam e non-Steam) */}
      {isCoverPickerOpen && game && (
        <CoverPicker
          isOpen={isCoverPickerOpen}
          onClose={() => setIsCoverPickerOpen(false)}
          appId={game.appid || 0}
          gameName={game.title || game.name || ''}
          onCoverSelected={(url) => {
            // Salva la nuova cover
            import('@tauri-apps/api/core').then(({ invoke }) => {
              const gameIdentifier = game.appid ? game.appid.toString() : (game.id || game.title || 'unknown');
              invoke('save_cover_cache', { gameId: gameIdentifier, imageUrl: url })
                .then(() => {
                  setGame({ ...game, headerUrl: url, heroUrl: url, coverUrl: url });
                  setFallbackImage(url);
                  setIsCoverPickerOpen(false);
                  import('sonner').then(({ toast }) => {
                    toast.success(t('common.copertinaAggiornataConSuccesso'));
                  });
                })
                .catch(err => clientLogger.error('Errore salvataggio cover:', err));
            });
          }}
        />
      )}
      
      {/* P.T. Confirmation Dialog */}
      {/* Avviso: il gioco ha già la lingua di destinazione */}
      {langPresentGateOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="lang-present-gate-title"
            className="bg-noir-900 border border-noir-700/50 rounded-2xl shadow-2xl max-w-md w-full mx-4 overflow-hidden"
          >
            <div className="bg-gradient-to-r from-amber-500/20 to-noir-500/20 border-b border-amber-500/20 p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-500/20 flex items-center justify-center">
                  <Languages className="w-5 h-5 text-amber-400" />
                </div>
                <h3 id="lang-present-gate-title" className="text-lg font-bold text-white">
                  {t('gameDetail.langPresentGateTitle').replace('{lang}', currentFlag?.label ?? targetLang.toUpperCase())}
                </h3>
              </div>
            </div>
            <div className="p-5">
              <p className="text-sm text-noir-300">{t('gameDetail.langPresentGateBody')}</p>
              <LanguageSourceLeds presence={languagePresence()} className="mt-3" />
            </div>
            <div className="flex gap-3 p-4 pt-0">
              <button
                autoFocus
                onClick={() => setLangPresentGateOpen(false)}
                className="flex-1 h-10 rounded-xl text-sm font-medium bg-noir-800 hover:bg-noir-700 text-noir-300 border border-noir-600/50 transition-all"
              >
                {t('gameDetail.legalGateCancel')}
              </button>
              <button
                onClick={() => {
                  setLangPresentGateOpen(false);
                  langPresentAckRef.current = true;
                  handleStringIt();
                }}
                className="flex-1 h-10 rounded-xl text-sm font-bold bg-amber-500 hover:bg-amber-400 text-noir-950 transition-all"
              >
                {t('gameDetail.translateAnyway')}
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {/* Gate anti-pirateria: conferma possesso copia legale (una-tantum) */}
      {legalGateOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-noir-900 border border-noir-700/50 rounded-2xl shadow-2xl max-w-md w-full mx-4 overflow-hidden"
          >
            <div className="bg-gradient-to-r from-emerald-500/20 to-noir-500/20 border-b border-emerald-500/20 p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/20 flex items-center justify-center">
                  <ShieldCheck className="w-5 h-5 text-emerald-400" />
                </div>
                <h3 className="text-lg font-bold text-white">
                  {t('gameDetail.legalGateTitle') || 'Possiedi una copia legale?'}
                </h3>
              </div>
            </div>
            <div className="p-5">
              <p className="text-sm text-noir-300">
                {t('gameDetail.legalGateBody') ||
                  'GameStringer applica patch solo a giochi che possiedi legalmente. Confermando, dichiari di avere una copia legittima di questo gioco.'}
              </p>
              <a
                href="https://github.com/rouges78/GameStringer/blob/main/docs/LEGAL.md"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block mt-3 text-xs text-emerald-400 hover:text-emerald-300 underline"
              >
                {t('gameDetail.legalGateLink') || 'Leggi le note legali'}
              </a>
            </div>
            <div className="flex gap-3 p-4 pt-0">
              <button
                onClick={() => setLegalGateOpen(false)}
                className="flex-1 h-10 rounded-xl text-sm font-medium bg-noir-800 hover:bg-noir-700 text-noir-300 border border-noir-600/50 transition-all"
              >
                {t('gameDetail.legalGateCancel') || 'Annulla'}
              </button>
              <button
                onClick={() => {
                  try {
                    localStorage.setItem('gamestringer_legal_copy_ack', '1');
                  } catch {
                    /* no-op */
                  }
                  setLegalGateOpen(false);
                  handleStringIt();
                }}
                className="flex-1 h-10 rounded-xl text-sm font-bold bg-gradient-to-r from-emerald-500 to-noir-500 hover:from-emerald-400 hover:to-noir-400 text-white shadow-lg shadow-emerald-500/25 transition-all"
              >
                {t('gameDetail.legalGateConfirm') || 'Confermo, possiedo il gioco'}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </div>
  );
}

