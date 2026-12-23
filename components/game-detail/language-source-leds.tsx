'use client';

import { useTranslation } from '@/lib/i18n';
import type { LanguagePresence } from '@/components/game-detail/target-language';

/**
 * Da dove viene la risposta «il gioco ha già la lingua?» (UI-04): un LED per
 * lo store e uno per i file, es. «store: no · file: sì (14)». Grigio = la fonte
 * non dice niente, che non è la stessa cosa di «no».
 * `wrap`: può andare a capo, quindi senza il puntino in mezzo.
 */
export function LanguageSourceLeds({ presence, className = '', wrap = false }: { presence: LanguagePresence; className?: string; wrap?: boolean }) {
  const { t } = useTranslation();
  const word = (v: boolean | null) =>
    v === null ? t('languagePresence.unknown') : v ? t('languagePresence.yes') : t('languagePresence.no');
  const led = (v: boolean | null) =>
    v === null ? 'bg-noir-600' : v ? 'bg-emerald-400' : 'bg-rouge-400';
  const files = presence.files ? `${word(true)} (${presence.fileLanguages})` : word(presence.files);
  return (
    <span className={`${wrap ? 'flex flex-wrap items-center gap-x-3' : 'inline-flex items-center gap-1.5'} font-mono text-2xs text-noir-400 ${className}`}>
      <span className="inline-flex items-center gap-1">
        <span aria-hidden="true" className={`w-1.5 h-1.5 rounded-sm ${led(presence.store)}`} />
        {t('languagePresence.store')}: {word(presence.store)}
      </span>
      {!wrap && <span aria-hidden="true">·</span>}
      <span className="inline-flex items-center gap-1">
        <span aria-hidden="true" className={`w-1.5 h-1.5 rounded-sm ${led(presence.files)}`} />
        {t('languagePresence.files')}: {files}
      </span>
    </span>
  );
}
