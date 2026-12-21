'use client';

import { useEffect, useMemo, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useTranslation } from '@/lib/i18n';
import { missingGlyphs, sampleFlags, type SamplePair, type SampleFlag } from '@/lib/string-it/sample';

/**
 * Prima/dopo di una corsa, senza aprire il gioco (UI-05): una riga per coppia,
 * con i difetti che si vedono già qui. I font si leggono solo all'apertura;
 * senza font sciolti nella cartella la colonna dei □ resta vuota.
 */
export function StringItSampleTable({
  open,
  onOpenChange,
  sample,
  gamePath,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sample: SamplePair[];
  gamePath?: string;
}) {
  const { t } = useTranslation();
  const [hasGlyph, setHasGlyph] = useState<((cp: number) => boolean) | null>(null);

  useEffect(() => {
    if (!open || !gamePath || hasGlyph) return;
    let alive = true;
    import('@/lib/font-check')
      .then(m => m.loadGameFontCoverages(gamePath))
      .then(fonts => {
        if (alive && fonts.length > 0) setHasGlyph(() => (cp: number) => fonts.some(f => f.hasGlyph(cp)));
      })
      .catch(() => { /* senza font leggibili non si segnano □ */ });
    return () => { alive = false; };
  }, [open, gamePath, hasGlyph]);

  const rows = useMemo(() => sample.map(p => ({
    ...p,
    flags: sampleFlags(p),
    glyphs: hasGlyph ? missingGlyphs(p.target, hasGlyph) : [],
  })), [sample, hasGlyph]);
  const flagged = rows.filter(r => r.flags.length > 0 || r.glyphs.length > 0).length;

  const chip = (f: SampleFlag) => (
    <span key={f} className="rounded-[2px] border border-rouge-500/40 bg-rouge-500/15 px-1 text-rouge-300">
      {t(`stringItSample.flag.${f}`)}
    </span>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl">
        <DialogHeader>
          <DialogTitle>{t('stringItSample.title')}</DialogTitle>
          <DialogDescription>
            {t('stringItSample.summary').replace('{n}', String(rows.length)).replace('{flagged}', String(flagged))}
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[65vh] overflow-auto rounded-md border border-noir-800">
          <table className="w-full border-collapse font-mono text-2xs">
            <thead className="sticky top-0 bg-noir-900 text-left uppercase tracking-wider text-noir-500">
              <tr>
                <th scope="col" className="px-2 py-1 font-medium">{t('stringItSample.key')}</th>
                <th scope="col" className="px-2 py-1 font-medium">{t('stringItSample.source')}</th>
                <th scope="col" className="px-2 py-1 font-medium">{t('stringItSample.target')}</th>
                <th scope="col" className="px-2 py-1 text-right font-medium">Δ</th>
                <th scope="col" className="px-2 py-1 font-medium">{t('stringItSample.checks')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const delta = r.target.length - r.source.length;
                const bad = r.flags.length > 0 || r.glyphs.length > 0;
                return (
                  <tr key={i} className={`border-t border-noir-800 align-top ${bad ? 'bg-rouge-500/5' : ''}`}>
                    <td className="max-w-[8rem] truncate px-2 py-1 text-noir-600" title={r.key}>{r.key ?? i + 1}</td>
                    <td className="whitespace-pre-wrap break-words px-2 py-1 text-noir-400">{r.source}</td>
                    <td className="whitespace-pre-wrap break-words px-2 py-1 text-noir-100">{r.target}</td>
                    <td className={`px-2 py-1 text-right tabular-nums ${delta > 0 ? 'text-amber-400' : 'text-noir-500'}`}>
                      {delta > 0 ? `+${delta}` : delta}
                    </td>
                    <td className="px-2 py-1">
                      <span className="flex flex-wrap gap-1">
                        {r.flags.map(chip)}
                        {r.glyphs.length > 0 && (
                          <span className="rounded-[2px] border border-rouge-500/40 bg-rouge-500/15 px-1 text-rouge-300"
                            title={t('stringItSample.glyphsTitle').replace('{chars}', r.glyphs.join(' '))}>
                            □ {r.glyphs.slice(0, 6).join('')}
                          </span>
                        )}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </DialogContent>
    </Dialog>
  );
}
