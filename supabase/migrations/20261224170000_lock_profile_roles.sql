-- ════════════════════════════════════════════════════════════════════════════
-- Nessuno può darsi da solo ruoli o punteggi — 2026-12-24
-- ════════════════════════════════════════════════════════════════════════════
-- Le policy di user_profiles controllano la RIGA (id = auth.uid()), non le
-- colonne: un utente registrato poteva mettere is_moderator o verified_translator
-- a true sul proprio profilo. enforce_pack_status si fida di quelle colonne:
-- verified_translator pubblica senza revisione, is_moderator rimette online un
-- pack ritirato per segnalazione.
--
-- Un trigger, non un revoke di colonna: i client installati fanno insert/update
-- dell'intera riga, che con un revoke fallirebbero. Il valore proposto dal client
-- viene ignorato in silenzio, come già fa enforce_pack_status.
--
-- current_user è 'authenticated'/'anon' solo per le scritture dirette via API:
-- dentro le funzioni SECURITY DEFINER (follow_user, handle_new_user), dal pannello
-- e con la service key è un altro ruolo, e lì le colonne restano scrivibili.
-- Per questo la funzione NON deve diventare SECURITY DEFINER.
--
-- Idempotente: rieseguibile.
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.user_profiles_lock_roles()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.is_moderator        := false;
    NEW.is_admin            := false;
    NEW.is_verified         := false;
    NEW.verified_translator := false;
    NEW.reputation          := 0;
    NEW.total_contributions := 0;
    NEW.followers_count     := 0;
    NEW.following_count     := 0;
    NEW.badges              := '[]'::jsonb;
  ELSE
    NEW.is_moderator        := OLD.is_moderator;
    NEW.is_admin            := OLD.is_admin;
    NEW.is_verified         := OLD.is_verified;
    NEW.verified_translator := OLD.verified_translator;
    NEW.reputation          := OLD.reputation;
    NEW.total_contributions := OLD.total_contributions;
    NEW.followers_count     := OLD.followers_count;
    NEW.following_count     := OLD.following_count;
    NEW.badges              := OLD.badges;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.user_profiles_lock_roles() FROM public, anon, authenticated;

DROP TRIGGER IF EXISTS user_profiles_lock_roles ON public.user_profiles;
CREATE TRIGGER user_profiles_lock_roles
  BEFORE INSERT OR UPDATE ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.user_profiles_lock_roles();
