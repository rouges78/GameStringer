'use client';

import React, { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Loader2, User, Info, ExternalLink } from 'lucide-react';
import { useTranslation } from '@/lib/i18n';

interface GenericCredentialsModalProps {
  isOpen: boolean;
  onClose: () => void;
  // Solo l'email: per questi store il login non viene verificato e i giochi
  // si leggono dal disco, quindi la password non serve e non si chiede.
  onSubmit: (email: string) => Promise<void>;
  provider: string;
  isLoading?: boolean;
}

const providerInfo: Record<string, { title: string; description: string; helpUrl?: string; helpLinkText?: string }> = {
  gog: {
    title: 'GOG Galaxy',
    description: 'Accedi con le tue Credentials GOG',
    helpUrl: 'https://login.gog.com/register',
    helpLinkText: 'Gestisci il tuo account GOG',
  },
  origin: {
    title: 'EA App / Origin',
    description: 'Accedi con il tuo account EA',
    helpUrl: 'https://myaccount.ea.com/cp-ui/aboutme/index',
    helpLinkText: 'Gestisci il tuo account EA',
  },
  battlenet: {
    title: 'Battle.net',
    description: 'Accedi con il tuo account Blizzard',
    helpUrl: 'https://account.blizzard.com/overview',
    helpLinkText: 'Gestisci il tuo account Blizzard',
  },
  ubisoft: {
    title: 'Ubisoft Connect',
    description: 'Accedi con il tuo account Ubisoft',
    helpUrl: 'https://account.ubisoft.com/en-US/login',
    helpLinkText: 'Gestisci il tuo account Ubisoft',
  },
  itchio: {
    title: 'itch.io',
    description: 'Accedi con il tuo account itch.io',
    helpUrl: 'https://itch.io/user/settings/api-keys',
    helpLinkText: 'Ottieni la tua API Key su itch.io',
  },
  rockstar: {
    title: 'Rockstar Games',
    description: 'Accedi con il tuo account Rockstar Social Club',
    helpUrl: 'https://socialclub.rockstargames.com/settings',
    helpLinkText: 'Gestisci il tuo account Rockstar',
  },
  amazon: {
    title: 'Amazon Games',
    description: 'Accedi con il tuo account Amazon',
    helpUrl: 'https://gaming.amazon.com/home',
    helpLinkText: 'Apri Prime Gaming',
  }
};

export function GenericCredentialsModal({ isOpen, onClose, onSubmit, provider, isLoading = false }: GenericCredentialsModalProps) {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);

  const info = providerInfo[provider] || {
    title: provider,
    description: `Accedi con il tuo account ${provider}`
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    
    // Validazione Credentials
    if (!email.trim()) {
      return;
    }

    setError(null);
    
    // Procedi con la connection per tutti i provider
    try {
      await onSubmit(email.trim());
      handleClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Connection error.');
    }
  };



  const handleClose = () => {
    setEmail('');
    setError(null);
    onClose();
  };

  return (
    <Dialog open={isOpen} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <div className="h-10 w-10 rounded-lg bg-primary/10 flex items-center justify-center">
              <User className="h-5 w-5 text-primary" />
            </div>
            <div>
              <DialogTitle>Collega {info.title}</DialogTitle>
              <DialogDescription>{info.description}</DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="space-y-4 py-4">
          <Alert>
            <Info className="h-4 w-4" />
            <AlertDescription>{t('genericCredentialsModalComp.noPasswordNeeded')}</AlertDescription>
          </Alert>

          {info.helpUrl && (
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              <a
                href={info.helpUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs text-noir-400 hover:text-noir-300 underline underline-offset-2"
              >
                <ExternalLink className="h-3 w-3" />
                {info.helpLinkText || 'Gestisci account'}
              </a>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email">{t('genericCredentialsModalComp.email')}</Label>
              <Input
                id="email"
                type="email"
                placeholder="La tua email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={isLoading}
                autoComplete="email"
              />
            </div>

            {error && (
              <div className="bg-destructive/10 border border-destructive/20 rounded-md p-3">
                <p className="text-sm text-destructive">{error}</p>
              </div>
            )}

            <div className="flex gap-3 justify-end pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={handleClose}
                disabled={isLoading}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={isLoading || !email.trim()}
              >
                {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Connect Account
              </Button>
            </div>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  );
}




