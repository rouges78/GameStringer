'use client';

import { useEffect, useState } from 'react';
import { probeStringItRestore } from '@/lib/string-it/restore';
import { useTranslation } from '@/lib/i18n';
import { estimateMinutes, loadRate } from '@/lib/string-it/estimate';

/** «≈ N righe · R/min misurate qui → circa M min», solo se entrambe le cose si sanno. */
export function StringItEstimate({ engineId, gamePath, counts }: { engineId?: string; gamePath?: string; counts?: { extracted: number; written: number } }) {
  const { t, language } = useTranslation();
  const rate = engineId ? loadRate(engineId) : null;
  // Con la traduzione ancora nel gioco la corsa riprende: restano solo le righe mancanti.
  const [resumes, setResumes] = useState<boolean | null>(null);
  useEffect(() => {
    if (!gamePath) return;
    let alive = true;
    probeStringItRestore(gamePath)
      .then(p => { if (alive) setResumes(p.restorable.length > 0); })
      .catch(() => { if (alive) setResumes(false); });
    return () => { alive = false; };
  }, [gamePath, counts]);
  const lines = counts && resumes !== null ? counts.extracted - (resumes ? counts.written : 0) : 0;
  if (!rate || !lines) return null;
  return (
    <p className="mt-1.5 text-xs text-noir-400">
      {t('gameDetail.runEstimate')
        .replace('{lines}', lines.toLocaleString(language))
        .replace('{rate}', rate.toLocaleString(language))
        .replace('{min}', estimateMinutes(lines, rate).toLocaleString(language))}
    </p>
  );
}
