-- ════════════════════════════════════════════════════════════════════════════
-- Email fuori da user_profiles, presenza solo per sé stessi — 2026-12-18
-- ════════════════════════════════════════════════════════════════════════════
-- Contesto: la policy "Public profiles are viewable by everyone" (SELECT, USING
-- true, ruolo public) fa leggere tutte le colonne di user_profiles a chiunque
-- abbia la anon key, che è pubblica (nel binario e nel repo). Fra quelle colonne
-- c'è `email`. Oggi sono tutte email sintetiche `gs_<id locale>@gamestringer.local`,
-- ma l'id locale è anche l'ingrediente della password legacy della community
-- (`legacyDerivedPasswordForMigrationOnly` in lib/social/auth-bridge.ts, nel
-- codice pubblico): email visibile + formula nota = accesso all'account di chi
-- non ha ancora aperto una versione che ruota la password.
--
-- L'email in user_profiles non serve a niente: il login usa l'email salvata in
-- locale, e auth.users resta la fonte vera. Quindi:
--   1. un trigger la svuota a ogni INSERT/UPDATE, così anche i client vecchi che
--      la scrivono (insert diretto, RPC ensure_user_profile) non la ripubblicano;
--   2. si svuotano le righe esistenti.
-- Niente revoke di colonna: i client installati fanno `select('*')` e join
-- `user_profiles(*)`, che con un revoke fallirebbero.
--
--   3. update_user_presence(uuid) è SECURITY DEFINER ed eseguibile dalla anon:
--      chiunque poteva scrivere la presenza di qualunque utente. Ora accetta solo
--      p_user_id = auth.uid() e non è più eseguibile dalla anon.
--
-- Idempotente: rieseguibile.
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.user_profiles_drop_email()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  NEW.email := NULL;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS user_profiles_drop_email ON public.user_profiles;
CREATE TRIGGER user_profiles_drop_email
  BEFORE INSERT OR UPDATE ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.user_profiles_drop_email();

UPDATE public.user_profiles SET email = NULL WHERE email IS NOT NULL;

DO $$
BEGIN
  IF to_regprocedure('public.update_user_presence(uuid, text, text, text)') IS NOT NULL THEN
    EXECUTE $f$
      CREATE OR REPLACE FUNCTION public.update_user_presence(
        p_user_id uuid, p_status text DEFAULT 'offline', p_activity text DEFAULT NULL, p_game text DEFAULT NULL)
      RETURNS void
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path TO 'public', 'pg_temp'
      AS $body$
      BEGIN
        IF auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid() THEN
          RAISE EXCEPTION 'presence: solo per il proprio utente' USING ERRCODE = '42501';
        END IF;
        INSERT INTO user_presence (user_id, status, current_activity, current_game, last_heartbeat, updated_at)
        VALUES (p_user_id, p_status, p_activity, p_game, now(), now())
        ON CONFLICT (user_id) DO UPDATE SET
          status = EXCLUDED.status,
          current_activity = EXCLUDED.current_activity,
          current_game = EXCLUDED.current_game,
          last_heartbeat = now(),
          updated_at = now();
      END;
      $body$;
    $f$;
    REVOKE EXECUTE ON FUNCTION public.update_user_presence(uuid, text, text, text) FROM anon, public;
    GRANT EXECUTE ON FUNCTION public.update_user_presence(uuid, text, text, text) TO authenticated;
  END IF;
END $$;
