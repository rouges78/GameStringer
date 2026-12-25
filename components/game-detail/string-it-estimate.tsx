'use client';

import { useTranslation } from '@/lib/i18n';
import { estimateMinutes, loadRate } from '@/lib/string-it/estimate';

/** «≈ N righe · R/min misurate qui → circa M min», solo se entrambe le cose si sanno. */
export function StringItEstimate({ engineId, lines }: { engineId?: string; lines?: number }) {
  const { t, language } = useTranslation();
  const rate = engineId ? loadRate(engineId) : null;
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
