'use client';

import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useTranslation } from '@/lib/i18n';
import { saveRejectEdit } from '@/lib/string-it/reject-edits';
import type { RejectLine } from '@/lib/string-it/rejects';

const PAGE = 500;
const BTN = 'rounded-md border border-noir-700 px-2 py-0.5 font-semibold text-noir-200 hover:border-noir-500 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rouge-300';

/** Le righe scartate per una causa (UI-11). Tasti: J/K muovono, E modifica, R riprova. */
export function StringItRejectsTable({
  lines,
  title,
  gamePath,
  onClose,
  onRetry,
}: {
  lines: RejectLine[];
  title: string;
  gamePath: string;
  onClose: () => void;
  onRetry?: () => void;
}) {
  const { t } = useTranslation();
  const [current, setCurrent] = useState(0);
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [edited, setEdited] = useState<Record<number, string>>({});
  const [limit, setLimit] = useState(PAGE);

  useEffect(() => {
    document.querySelector(`[data-reject="${current}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [current]);

  const edit = (i: number) => { setCurrent(i); setEditing(i); setDraft(edited[i] ?? lines[i].raw); setInvalid(false); };
  const retry = () => { onClose(); onRetry?.(); };
  const save = async () => {
    if (editing === null) return;
    const ok = await saveRejectEdit(gamePath, lines[editing], draft).catch(() => false);
    if (!ok) { setInvalid(true); return; }
    setEdited(prev => ({ ...prev, [editing]: draft.trim() }));
    setEditing(null);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (editing !== null || e.ctrlKey || e.metaKey || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === 'j') setCurrent(c => Math.min(c + 1, Math.min(limit, lines.length) - 1));
    else if (key === 'k') setCurrent(c => Math.max(c - 1, 0));
    else if (key === 'e') edit(current);
    else if (key === 'r' && onRetry) retry();
    else return;
    e.preventDefault();
  };

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="max-w-5xl" onKeyDown={onKeyDown}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t('stringItRejects.hint')}</DialogDescription>
        </DialogHeader>
        {onRetry && (
          <div className="flex justify-end text-xs">
            <button type="button" className={BTN} onClick={retry}>{t('stringItRejects.retry')}</button>
          </div>
        )}
        <div className="max-h-[60vh] overflow-auto rounded-md border border-noir-800">
          <table className="w-full border-collapse font-mono text-2xs">
            <thead className="sticky top-0 bg-noir-900 text-left uppercase tracking-wider text-noir-500">
              <tr>
                <th scope="col" className="px-2 py-1 font-medium">{t('stringItSample.key')}</th>
                <th scope="col" className="px-2 py-1 font-medium">{t('stringItSample.source')}</th>
                <th scope="col" className="px-2 py-1 font-medium">{t('stringItRejects.answer')}</th>
                <th scope="col" className="px-2 py-1" />
              </tr>
            </thead>
            <tbody>
              {lines.slice(0, limit).map((l, i) => (
                <tr key={l.key} data-reject={i} aria-selected={i === current} onClick={() => setCurrent(i)}
                  className={`border-t border-noir-800 align-top ${i === current ? 'bg-noir-800/60' : ''}`}>
                  <td className="px-2 py-1 text-noir-600">{l.key}{l.rows > 1 ? ` ×${l.rows}` : ''}</td>
                  <td className="whitespace-pre-wrap break-words px-2 py-1 text-noir-400">{l.source}</td>
                  <td className="whitespace-pre-wrap break-words px-2 py-1 text-noir-100">
                    {editing === i ? (
                      <>
                        <textarea autoFocus value={draft} onChange={e => setDraft(e.target.value)} rows={3}
                          aria-label={t('stringItRejects.answer')}
                          className="w-full rounded-md border border-noir-700 bg-noir-950 p-1 text-noir-100" />
                        {invalid && <p role="alert" className="text-rouge-400">{t('stringItRejects.invalid')}</p>}
                        <span className="flex gap-1">
                          <button type="button" className={BTN} onClick={save}>{t('stringItRejects.save')}</button>
                          <button type="button" className={BTN} onClick={() => setEditing(null)}>{t('stringItRejects.cancel')}</button>
                        </span>
                      </>
                    ) : edited[i] !== undefined ? (
                      <span className="text-emerald-400">{edited[i]}</span>
                    ) : l.raw}
                  </td>
                  <td className="px-2 py-1 text-right">
                    {editing !== i && <button type="button" className={BTN} onClick={() => edit(i)}>{t('stringItRejects.edit')}</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {lines.length > limit && (
            <button type="button" className={`m-2 ${BTN}`} onClick={() => setLimit(n => n + PAGE)}>
              {t('stringItResult.showAll').replace('{n}', String(lines.length))}
            </button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
