'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, AlertTriangle, XCircle, Info, RotateCcw, Loader2, Eye, ShieldCheck, Table2, Coffee } from 'lucide-react';

import { useTranslation } from '@/lib/i18n';
import { MISS_CAUSES, type MissCause, type RunLogEntry, type RunLogLevel, type RunResult } from '@/lib/string-it/run-log';
import { compareGameFolder, probeStringItRestore, restoreStringIt, steamAppState, steamValidation } from '@/lib/string-it/restore';
import { forgetVisionaireCheckpoint } from '@/lib/visionaire-translate';
import { hintLanguage } from '@/lib/string-it/display-hint';
import { thresholdBar, TICKS } from '@/lib/string-it/threshold';
import { shouldAskForSupport, markSupportAsked } from '@/lib/donation-gate';
import { sampleFlags } from '@/lib/string-it/sample';
import { StringItSampleTable } from '@/components/game-detail/string-it-sample-table';
import { StringItRejectsTable } from '@/components/game-detail/string-it-rejects-table';
import { loadRejects } from '@/lib/string-it/reject-edits';
import type { RejectLine } from '@/lib/string-it/rejects';

const ICON: Record<RunLogLevel, typeof Info> = {
  success: CheckCircle2,
  error: XCircle,
  warning: AlertTriangle,
  info: Info,
};

const TONE: Record<RunLogLevel, string> = {
  success: 'text-emerald-400',
  error: 'text-rouge-400',
  warning: 'text-amber-400',
  info: 'text-noir-400',
};

/** Un colore per causa: la tacca vuota senza causa resta grigio scuro. */
const CAUSE_TONE: Record<MissCause, string> = {
  incomplete: 'bg-noir-600',
  tags: 'bg-rouge-500',
  untranslated: 'bg-sky-600',
  tooLong: 'bg-fuchsia-600',
};

const VISIBLE = 6;
/** Una verifica Steam di un gioco piccolo dura secondi; una grande, minuti. */
const VERIFY_POLL_MS = 2000;
const VERIFY_TIMEOUT_MS = 15 * 60 * 1000;

/**
 * Esito dell'ultima corsa di String it e ritorno ai file originali.
 * Resta sotto il pulsante anche dopo che i toast sono spariti.
 */
export function StringItResultPanel({
  lastRun,
  gamePath,
  gameKey,
  busy,
  onEntry,
  onRetry,
}: {
  lastRun: RunResult | null;
  gamePath?: string;
  /** Chiave del referto su disco: serve a trovare la foto della cartella. */
  gameKey?: string;
  busy: boolean;
  onEntry: (entry: RunLogEntry) => void;
  /** Rilancia String it: riprende dal checkpoint e riprova solo le righe mancanti. */
  onRetry?: () => void;
}) {
  const { t } = useTranslation();
  const [restorable, setRestorable] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [showAll, setShowAll] = useState(false);
  // Dopo un ripristino si offre la verifica di Steam (solo giochi Steam).
  const [verifyOffer, setVerifyOffer] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [sampleOpen, setSampleOpen] = useState(false);
  // Le righe scartate (UI-11): le salva solo chi ha il registro (oggi Visionaire).
  const [rejects, setRejects] = useState<RejectLine[]>([]);
  const [cause, setCause] = useState<MissCause | null>(null);
  const runAt = lastRun?.startedAt;
  const hasMisses = !!lastRun?.counts?.byCause;
  useEffect(() => {
    setRejects([]);
    if (!gameKey || runAt === undefined || !hasMisses || busy) return;
    let alive = true;
    loadRejects(gameKey, runAt).then(list => { if (alive && Array.isArray(list)) setRejects(list); });
    return () => { alive = false; };
  }, [gameKey, runAt, hasMisses, busy]);

  // Si ricontrolla a fine corsa e dopo ogni ripristino.
  useEffect(() => {
    if (!gamePath || busy) return;
    let cancelled = false;
    probeStringItRestore(gamePath)
      .then(probe => { if (!cancelled) setRestorable(probe.restorable.length > 0); })
      .catch(() => { if (!cancelled) setRestorable(false); });
    return () => { cancelled = true; };
  }, [gamePath, busy, restoring]);

  // Richiesta di un contributo: solo con la traduzione nel gioco e sopra soglia,
  // mai un blocco. Stessa cadenza del dialogo dello stepper (una ogni 30 giorni),
  // così i due non si sommano.
  const [askedRun, setAskedRun] = useState<number | null>(null);
  const succeeded = !busy && restorable && !!thresholdBar(lastRun?.counts)?.holds;
  const startedAt = lastRun?.startedAt;
  useEffect(() => {
    if (!succeeded || startedAt === undefined || !shouldAskForSupport()) return;
    markSupportAsked();
    setAskedRun(startedAt);
  }, [succeeded, startedAt]);

  const openCoffee = async () => {
    setAskedRun(null);
    const url = 'https://ko-fi.com/gamestringer';
    try { const { open: shellOpen } = await import('@tauri-apps/plugin-shell'); await shellOpen(url); }
    catch { window.open(url, '_blank', 'noopener,noreferrer'); }
  };

  const handleRestore = async () => {
    if (!gamePath) return;
    const { confirmDialog } = await import('@/lib/confirm-dialog');
    if (!(await confirmDialog(t('stringItResult.restoreConfirm'), t('stringItResult.restore')))) return;
    setRestoring(true);
    try {
      const report = await restoreStringIt(gamePath);
      if (report.restored.some(r => r.method === 'visionaire')) await forgetVisionaireCheckpoint(gamePath).catch(() => {});
      const at = Date.now();
      for (const r of report.restored) onEntry({ level: 'success', message: t('stringItResult.restored').replace('{method}', r.method), description: r.detail, at });
      for (const s of report.skipped) onEntry({ level: 'warning', message: t('stringItResult.restoreManual').replace('{method}', s.method), description: s.reason, at });
      for (const e of report.errors) onEntry({ level: 'error', message: t('stringItResult.restoreError').replace('{method}', e.method), description: e.error, at });
      // La cartella torna come nella foto dell'avvio? Solo percorso e dimensione (AR-04).
      const diff = report.restored.length > 0 && gameKey ? await compareGameFolder(gameKey, gamePath).catch(() => null) : null;
      if (diff) {
        const same = diff.added + diff.removed + diff.changed === 0;
        onEntry(same
          ? { level: 'success', message: t('stringItResult.folderSame').replace('{files}', String(diff.files)), at }
          : {
            level: 'warning',
            message: t('stringItResult.folderDiffers')
              .replace('{added}', String(diff.added)).replace('{removed}', String(diff.removed)).replace('{changed}', String(diff.changed)),
            description: diff.examples.join(' · '),
            at,
          });
      }
      if (report.restored.length > 0) setVerifyOffer((await steamAppState(gamePath).catch(() => null)) !== null);
      if (report.restored.length + report.skipped.length + report.errors.length === 0) {
        onEntry({ level: 'info', message: t('stringItResult.restoreNothing'), at });
      }
    } catch (err: unknown) {
      onEntry({ level: 'error', message: t('stringItResult.restoreError').replace('{method}', 'String it'), description: String(err), at: Date.now() });
    } finally {
      setRestoring(false);
    }
  };

  // steam://validate fa ricontrollare a Steam i file del gioco; la fine si legge
  // nel content_log di Steam, perché il manifest non cambia durante la verifica.
  const handleVerify = async () => {
    if (!gamePath) return;
    const state = await steamAppState(gamePath).catch(() => null);
    if (!state) { setVerifyOffer(false); return; }
    setVerifying(true);
    try {
      const url = `steam://validate/${state.appId}`;
      try { const { open: shellOpen } = await import('@tauri-apps/plugin-shell'); await shellOpen(url); } catch { window.location.href = url; }
      onEntry({ level: 'info', message: t('stringItResult.verifyStarted'), at: Date.now() });
      const deadline = Date.now() + VERIFY_TIMEOUT_MS;
      while (Date.now() < deadline) {
        await new Promise(r => setTimeout(r, VERIFY_POLL_MS));
        const v = await steamValidation(gamePath, state.logOffset).catch(() => null);
        if (!v?.finished) continue;
        const ok = v.result === 'No Error';
        onEntry({
          level: ok ? 'success' : 'warning',
          message: (ok ? t('stringItResult.verifyDone') : t('stringItResult.verifyFailed')).replace('{result}', v.result ?? '?'),
          description: v.fixes.length > 0 ? t('stringItResult.verifyFixes').replace('{n}', String(v.fixes.length)) + ' ' + v.fixes.join(' · ') : undefined,
          at: Date.now(),
        });
        setVerifyOffer(false);
        return;
      }
      onEntry({ level: 'warning', message: t('stringItResult.verifyTimeout'), at: Date.now() });
    } finally {
      setVerifying(false);
    }
  };

  const entries = lastRun?.entries ?? [];
  if (entries.length === 0 && !restorable && !verifyOffer) return null;
  const bar = thresholdBar(lastRun?.counts);
  const shown = showAll ? entries : entries.slice(-VISIBLE);

  return (
    <section
      className="mt-4 rounded-lg border border-noir-800 bg-noir-950/80 p-3 text-xs"
      aria-label={t('stringItResult.title')}
      aria-live="polite"
    >
      <header className="mb-2 flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="font-semibold text-noir-200">{t('stringItResult.title')}</span>
        {lastRun && entries.length > 0 && (
          <time className="font-mono text-2xs text-noir-400" dateTime={new Date(lastRun.startedAt).toISOString()}>
            {new Date(lastRun.startedAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}
          </time>
        )}
      </header>
      {bar && lastRun?.counts && (
        <div className="mb-3" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(bar.ratio * 100)}
          aria-label={t('stringItResult.thresholdLabel')}>
          <div className="flex gap-px" aria-hidden="true">
            {Array.from({ length: TICKS }, (_, i) => {
              const done = bar.holds ? 'bg-emerald-500' : 'bg-amber-500';
              const kept = bar.holds ? 'bg-emerald-800' : 'bg-amber-800';
              const miss = bar.missTicks[i - bar.filled];
              const tone = i < bar.filled - bar.unchangedTicks ? done : i < bar.filled ? kept : miss ? CAUSE_TONE[miss] : 'bg-noir-800';
              return <span key={i} data-tick={i < bar.filled ? 'filled' : miss ?? 'empty'} className={`h-2 flex-1 rounded-[1px] ${tone} ${i === bar.goldTick ? 'ring-1 ring-gold' : ''}`} />;
            })}
          </div>
          <p className={`mt-1.5 font-mono ${bar.holds ? 'text-emerald-400' : 'text-amber-400'}`}>
            {(bar.holds ? t('stringItResult.thresholdHolds') : t('stringItResult.thresholdShort'))
              .replace('{written}', lastRun.counts.written.toLocaleString())
              .replace('{extracted}', lastRun.counts.extracted.toLocaleString())
              .replace('{pct}', String(Math.floor(bar.ratio * 100)))}
          </p>
          {(lastRun.counts.unchanged || lastRun.counts.byCause) && (
            <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-noir-400">
              {!!lastRun.counts.unchanged && (
                <span>{t('stringItResult.unchanged').replace('{n}', lastRun.counts.unchanged.toLocaleString())}</span>
              )}
              {MISS_CAUSES.filter(c => (lastRun.counts?.byCause?.[c] ?? 0) > 0).map(c => {
                const label = t(`stringItResult.cause.${c}`).replace('{n}', lastRun.counts!.byCause![c]!.toLocaleString());
                const swatch = <span className={`inline-block h-1.5 w-1.5 rounded-[1px] ${CAUSE_TONE[c]}`} aria-hidden="true" />;
                // Cliccabile solo se le righe ci sono e la traduzione è ancora nel gioco.
                return restorable && !busy && gamePath && rejects.some(r => r.rule === c) ? (
                  <button key={c} type="button" onClick={() => setCause(c)}
                    className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rouge-300">
                    {swatch}{label}
                  </button>
                ) : (
                  <span key={c} className="inline-flex items-center gap-1">{swatch}{label}</span>
                );
              })}
            </p>
          )}
        </div>
      )}
      {shown.length > 0 && (
        <ul className="space-y-1.5">
          {shown.map((e, i) => {
            const Icon = ICON[e.level];
            return (
              <li key={`${e.at}-${i}`} className="flex items-start gap-1.5">
                <Icon className={`mt-px h-3 w-3 shrink-0 ${TONE[e.level]}`} aria-hidden="true" />
                <span className="min-w-0 text-noir-300">
                  {e.message}
                  {e.description && <span className="block truncate text-noir-500" title={e.description}>{e.description}</span>}
                  {e.link && (
                    <Link href={e.link.href} className="mt-0.5 inline-block font-medium text-rouge-400 underline-offset-2 hover:underline">
                      {e.link.label} →
                    </Link>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {/* Solo finché la traduzione è nel gioco: dopo «Ripristina» non c'è più niente da vedere. */}
      {lastRun?.display && restorable && !busy && (
        <div className="mt-1.5 flex items-start gap-1.5 rounded-md border border-gold/40 bg-gold/5 px-2 py-1.5">
          <Eye className="mt-px h-3 w-3 shrink-0 text-gold" aria-hidden="true" />
          <p className="min-w-0 text-noir-200">
            <span className="block font-semibold text-gold">{t('stringItResult.howToSeeTitle')}</span>
            {(lastRun.display.kind === 'select-language' ? t('stringItResult.howToSeeSelect') : t('stringItResult.howToSeeSlot'))
              .replace('{language}', hintLanguage(lastRun.display))}
          </p>
        </div>
      )}
      {!!lastRun?.sample?.length && (
        <>
          <button
            type="button"
            onClick={() => setSampleOpen(true)}
            className="mt-1.5 inline-flex items-center gap-1 font-mono text-noir-300 underline-offset-2 hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rouge-300"
          >
            <Table2 className="h-3 w-3" aria-hidden="true" />
            {t('stringItSample.open').replace('{n}', String(lastRun.sample.length))}
            {(() => {
              const n = lastRun.sample.filter(p => sampleFlags(p).length > 0).length;
              return n > 0 ? <span className="text-rouge-400">· {t('stringItSample.flaggedShort').replace('{n}', String(n))}</span> : null;
            })()}
          </button>
          <StringItSampleTable open={sampleOpen} onOpenChange={setSampleOpen} sample={lastRun.sample} gamePath={gamePath} />
        </>
      )}
      {cause && gamePath && (
        <StringItRejectsTable
          lines={rejects.filter(r => r.rule === cause)}
          title={t(`stringItResult.cause.${cause}`).replace('{n}', String(rejects.filter(r => r.rule === cause).reduce((n, r) => n + r.rows, 0)))}
          gamePath={gamePath}
          onClose={() => setCause(null)}
          onRetry={onRetry}
        />
      )}
      {succeeded && lastRun?.counts && askedRun === lastRun.startedAt && (
        <div className="mt-1.5 rounded-md border border-noir-700 px-2 py-1.5">
          <p className="text-noir-200">
            {t('stringItResult.supportAsk').replace('{n}', (lastRun.counts.written - (lastRun.counts.unchanged ?? 0)).toLocaleString())}
          </p>
          <div className="mt-1 flex items-center gap-2">
            <button
              type="button"
              onClick={openCoffee}
              className="inline-flex items-center gap-1 rounded-md border border-gold/60 px-2 py-1 font-semibold text-gold hover:bg-gold/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rouge-300"
            >
              <Coffee className="h-3 w-3" aria-hidden="true" />
              {t('stringItResult.supportButton')}
            </button>
            <button type="button" onClick={() => setAskedRun(null)} className="text-noir-500 underline-offset-2 hover:text-noir-300 hover:underline">
              {t('stringItResult.supportLater')}
            </button>
          </div>
        </div>
      )}
      <div className="mt-3 flex items-center justify-between gap-2">
        {entries.length > VISIBLE ? (
          <button type="button" className="text-noir-500 underline-offset-2 hover:text-noir-300 hover:underline" onClick={() => setShowAll(v => !v)}>
            {showAll ? t('stringItResult.showLess') : t('stringItResult.showAll').replace('{n}', String(entries.length))}
          </button>
        ) : <span />}
        {verifyOffer && !restorable && (
          <button
            type="button"
            onClick={handleVerify}
            disabled={verifying || busy}
            className="inline-flex items-center gap-1 rounded-md border border-noir-700 px-2 py-1 font-semibold text-noir-200 hover:border-noir-500 hover:text-white disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rouge-300"
          >
            {verifying ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <ShieldCheck className="h-3 w-3" aria-hidden="true" />}
            {t('stringItResult.verifySteam')}
          </button>
        )}
        {restorable && (
          <button
            type="button"
            onClick={handleRestore}
            disabled={restoring || busy}
            className="inline-flex items-center gap-1 rounded-md border border-noir-700 px-2 py-1 font-semibold text-noir-200 hover:border-noir-500 hover:text-white disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rouge-300"
          >
            {restoring ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <RotateCcw className="h-3 w-3" aria-hidden="true" />}
            {t('stringItResult.restore')}
          </button>
        )}
      </div>
    </section>
  );
}
