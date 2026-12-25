'use client';

import { useMemo, useState } from 'react';
import { Loader2, ScanText } from 'lucide-react';
import { useTranslation } from '@/lib/i18n';
import type { RunLogEntry } from '@/lib/string-it/run-log';
import type { TranslationPlan } from '@/lib/string-it/plan';
import { clearTrace, NOT_SEEN, saveTrace, traceVerdict } from '@/lib/string-it/trace-order';
import { runTrace, traceableMethods, type TracePhase } from '@/lib/string-it/trace-run';

/**
 * Tracciante (SG-01): prima di tradurre, si guarda se il metodo del piano
 * scrive proprio il testo che il gioco mostra. L'esito va nel pannello della
 * corsa e riordina il piano (`onVerdict`).
 */
export function StringItTrace({ plan, gamePath, gameKey, appId, targetLang, busy, onActive, onEntry, onVerdict }: {
  plan: TranslationPlan | null;
  gamePath?: string;
  gameKey?: string;
  /** Solo giochi Steam: è l'unico avvio che il Tracciante sa fare. */
  appId?: number;
  targetLang: string;
  busy: boolean;
  onActive: (active: boolean) => void;
  onEntry: (entry: RunLogEntry) => void;
  /** Gli esiti salvati per questo gioco sono cambiati: il piano va riordinato. */
  onVerdict: () => void;
}) {
  const { t } = useTranslation();
  const [phase, setPhase] = useState<{ id: TracePhase; seen: number } | null>(null);
  const methods = useMemo(() => traceableMethods(plan), [plan]);
  if (!gamePath || !gameKey || !appId || appId <= 0 || methods.length === 0) return null;

  const handleTrace = async () => {
    const { confirmDialog } = await import('@/lib/confirm-dialog');
    if (!(await confirmDialog(t('stringItTrace.confirm'), t('stringItTrace.button')))) return;
    const note = (level: RunLogEntry['level'], message: string, description?: string) =>
      onEntry({ level, message, ...(description ? { description } : {}), at: Date.now() });
    onActive(true);
    setPhase({ id: 'writing', seen: 0 });
    try {
      const r = await runTrace({
        gamePath, gameKey, appId: String(appId), targetLang, methods,
        onPhase: (id, seen) => setPhase({ id, seen }),
      });
      const method = r.method ?? '';
      const verdict = traceVerdict(r);
      if (r.method && verdict) { saveTrace(gameKey, r.method, verdict); onVerdict(); }
      if (r.status === 'read' && r.hits.length > 0) {
        note('success', t('stringItTrace.seen').replace('{n}', String(r.hits.length)).replace('{method}', method),
          r.hits.slice(0, 8).map(h => h.text.slice(0, 40)).join(' · '));
      } else if (r.status === 'read') note('warning', t('stringItTrace.notSeen').replace('{method}', method));
      else if (r.status === 'not-clean') note('info', t('stringItTrace.notClean'));
      else if (r.status === 'game-open') note('info', t('stringItTrace.gameOpen'));
      else if (r.status === 'no-window') note('warning', t('stringItTrace.noWindow'));
      else if (r.status === 'nothing') note('info', t('stringItTrace.nothing'), r.reason);
      else note('error', t('stringItTrace.failed'), r.reason);

      const diff = r.restore?.diff;
      if (r.restore?.error) note('error', t('stringItTrace.restoreFailed'), r.restore.error);
      else if (diff && diff.added + diff.removed + diff.changed === 0) note('success', t('stringItResult.folderSame').replace('{files}', String(diff.files)));
      else if (diff) {
        note('warning', t('stringItResult.folderDiffers')
          .replace('{added}', String(diff.added)).replace('{removed}', String(diff.removed)).replace('{changed}', String(diff.changed)),
          diff.examples.join(' · '));
      }
    } catch (e: unknown) {
      note('error', t('stringItTrace.failed'), String(e));
    } finally {
      setPhase(null);
      onActive(false);
    }
  };

  return (
    <div className="mt-2 text-xs" aria-live="polite">
      <button
        type="button"
        onClick={handleTrace}
        disabled={busy || phase !== null}
        className="inline-flex items-center gap-1 rounded-md border border-noir-700 px-2 py-1 font-semibold text-noir-200 hover:border-noir-500 hover:text-white disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rouge-300"
      >
        {phase ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <ScanText className="h-3 w-3" aria-hidden="true" />}
        {t('stringItTrace.button')}
      </button>
      <p className="mt-1 text-noir-400">
        {phase ? t(`stringItTrace.phase.${phase.id}`).replace('{n}', String(phase.seen)) : t('stringItTrace.hint')}
      </p>
      {!phase && plan?.methods.some(m => m.skip_reason === NOT_SEEN) && (
        <button
          type="button"
          onClick={() => { clearTrace(gameKey); onVerdict(); }}
          disabled={busy}
          className="mt-1 underline text-noir-400 hover:text-white disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rouge-300 rounded"
        >
          {t('stringItTrace.ignore')}
        </button>
      )}
    </div>
  );
}
