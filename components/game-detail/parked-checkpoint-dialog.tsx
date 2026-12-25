'use client';

import { useTranslation } from '@/lib/i18n';
import type { ParkedCheckpoint } from '@/lib/string-it/restore';

interface Props {
  parked: ParkedCheckpoint;
  onReuse: () => void;
  onFresh: () => void;
  onCancel: () => void;
}

/** Prima di String it: riusare le righe di una corsa precedente o ripartire (AR-13). */
export function ParkedCheckpointDialog({ parked, onReuse, onFresh, onCancel }: Props) {
  const { t, language } = useTranslation();
  const body = t('gameDetail.parkedBody')
    .replace('{rows}', parked.rows.toLocaleString(language))
    .replace('{date}', new Date(parked.savedAt * 1000).toLocaleDateString(language));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="parked-checkpoint-title"
        className="bg-noir-900 border border-noir-700/50 rounded-2xl shadow-2xl max-w-md w-full mx-4 p-5"
      >
        <h3 id="parked-checkpoint-title" className="text-lg font-bold text-white">{t('gameDetail.parkedTitle')}</h3>
        <p className="mt-2 text-sm text-noir-300">{body}</p>
        <div className="mt-5 flex gap-3">
          <button onClick={onCancel} className="flex-1 h-10 rounded-xl text-sm font-medium text-noir-300 hover:bg-noir-800 transition-colors">
            {t('gameDetail.legalGateCancel')}
          </button>
          <button onClick={onFresh} className="flex-1 h-10 rounded-xl text-sm font-medium bg-noir-800 hover:bg-noir-700 text-noir-200 border border-noir-600/50 transition-colors">
            {t('gameDetail.parkedFresh')}
          </button>
          <button autoFocus onClick={onReuse} className="flex-1 h-10 rounded-xl text-sm font-bold bg-amber-500 hover:bg-amber-400 text-noir-950 transition-colors">
            {t('gameDetail.parkedReuse')}
          </button>
        </div>
      </div>
    </div>
  );
}
