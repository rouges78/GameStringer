'use client';

import { useState } from 'react';
import { Flag, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useTranslation } from '@/lib/i18n';
import { clientLogger } from '@/lib/client-logger';
import { REPORT_LOGIN_REQUIRED, REPORT_THROTTLED, reportPack, reportThread } from '@/lib/social/community-hub-backend';

/** Per i titolari dei diritti, che di solito non hanno un profilo. Vedi docs/DMCA.md. */
const RIGHTS_EMAIL = 'dmca@gamestringer.ai';
const MIN_REASON = 10;

interface ReportDialogProps {
  target: { kind: 'pack' | 'thread'; id: string };
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Segnala una patch del Patch Hub o una discussione del forum. */
export function ReportDialog({ target, open, onOpenChange }: ReportDialogProps) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [sending, setSending] = useState(false);

  const send = async () => {
    setSending(true);
    try {
      await (target.kind === 'pack' ? reportPack : reportThread)(target.id, reason.trim());
      toast.success(t('reportDialog.sent'));
      setReason('');
      onOpenChange(false);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      clientLogger.warn('[report] segnalazione non inviata:', msg);
      const key = msg === REPORT_LOGIN_REQUIRED ? 'loginRequired' : msg === REPORT_THROTTLED ? 'throttled' : 'failed';
      toast.error(t(`reportDialog.${key}`).replace('{email}', RIGHTS_EMAIL));
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Flag className="h-4 w-4 text-amber-400" /> {t('reportDialog.title')}</DialogTitle>
          <DialogDescription>{t('reportDialog.hint')}</DialogDescription>
        </DialogHeader>
        <Textarea
          value={reason}
          onChange={e => setReason(e.target.value)}
          maxLength={1000}
          rows={4}
          aria-label={t('reportDialog.placeholder')}
          placeholder={t('reportDialog.placeholder')}
        />
        <p className="text-xs text-noir-400">{t('reportDialog.rights').replace('{email}', RIGHTS_EMAIL)}</p>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t('patchHubPage.cancel')}</Button>
          <Button onClick={send} disabled={sending || reason.trim().length < MIN_REASON}>
            {sending && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
            {t('reportDialog.send')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
