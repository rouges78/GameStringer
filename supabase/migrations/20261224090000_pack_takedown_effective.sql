-- ════════════════════════════════════════════════════════════════════════════
-- Ritirare una patch deve ritirarla davvero — 2026-12-24
--
-- ✅ APPLICATA in produzione il 2026-12-24 (versione online 20261224124004).
--
-- 1. AUTO-RITIRO. pack_reports_autoflag (20260713) porta il pack a 'pending' alla
--    terza segnalazione, ma trg_enforce_pack_status (20260809) guarda auth.uid():
--    chi segnala non è moderatore, quindi lo status tornava com'era mentre
--    moderation_log scriveva 'auto-flag'. Ora il ritiro (solo verso 'pending')
--    passa quando arriva da un altro trigger: un client non può produrlo.
-- 2. CHI SEGNALA. Le segnalazioni anonime contavano ognuna come una persona: col
--    ritiro funzionante, uno solo potrebbe togliere qualsiasi patch. Contano solo
--    i profili distinti, e reporter_id lo decide il database.
--    E contano solo quelle arrivate dopo l'ultimo cambio di status: senza, un pack
--    ripristinato da un moderatore sparirebbe di nuovo alla prima segnalazione.
--    E solo da account con almeno 7 giorni: tre account creati apposta non devono
--    poter togliere una patch altrui. L'età viene da auth.users, che l'utente non
--    può modificare. Quelle dei più nuovi restano agli atti per il moderatore.
--    moderated_at lo decide il database, così l'autore non può azzerare il conto.
-- 3. FILE. Il bucket era pubblico: chi aveva l'URL scaricava anche una patch
--    ritirata. Ora è privato e la lettura segue lo status del pack. L'app usa
--    .download(), che rispetta le policy; smettono i vecchi URL pubblici diretti.
--
-- Idempotente.
-- ════════════════════════════════════════════════════════════════════════════

-- Date future già scritte dai client. Prima della funzione nuova, che le
-- rimetterebbe com'erano.
update public.translation_packs set moderated_at = null where moderated_at > now();

create or replace function public.enforce_pack_status()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_verified  boolean := false;
  v_moderator boolean := false;
begin
  select coalesce(verified_translator, false), coalesce(is_moderator, false)
    into v_verified, v_moderator
    from public.user_profiles
   where id = auth.uid();

  if tg_op = 'INSERT' then
    -- Lo status proposto dal client viene IGNORATO, sempre.
    new.status := case when coalesce(v_verified, false) then 'published' else 'pending' end;
    -- Una data futura scritta dal client renderebbe il pack immune alle segnalazioni.
    new.moderated_at := null;
    return new;
  end if;

  if new.status is distinct from old.status and not coalesce(v_moderator, false) then
    -- Profondità > 1: l'UPDATE parte da un altro trigger (l'auto-ritiro).
    if not (new.status = 'pending' and pg_trigger_depth() > 1) then
      new.status := old.status;
    end if;
  end if;
  new.moderated_at := case when new.status is distinct from old.status then now() else old.moderated_at end;
  return new;
end;
$$;

revoke all on function public.enforce_pack_status() from public, anon, authenticated;

-- reporter_id = chi è collegato davvero, se ha un profilo; altrimenti null.
-- Da console e service role (auth.role() diverso) resta quello scritto a mano.
create or replace function public.pack_reports_set_reporter()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() in ('anon', 'authenticated') then
    new.reporter_id := (select p.id from public.user_profiles p where p.id = auth.uid());
    new.created_at := now();
  end if;
  return new;
end;
$$;

revoke all on function public.pack_reports_set_reporter() from public, anon, authenticated;

drop trigger if exists pack_reports_set_reporter_trg on public.pack_reports;
create trigger pack_reports_set_reporter_trg
  before insert on public.pack_reports
  for each row execute function public.pack_reports_set_reporter();

create or replace function public.pack_reports_autoflag()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  distinct_reporters int;
begin
  -- count(distinct) ignora i null: le segnalazioni anonime restano agli atti ma non ritirano.
  select count(distinct r.reporter_id) into distinct_reporters
  from public.pack_reports r
  join auth.users u on u.id = r.reporter_id
  where r.pack_id = new.pack_id
    and u.created_at <= now() - interval '7 days'
    and not coalesce(u.is_anonymous, false)
    and r.created_at > coalesce(
      (select p.moderated_at from public.translation_packs p where p.id = new.pack_id), '-infinity');

  if distinct_reporters >= 3 then
    update public.translation_packs
    set status = 'pending',
        moderation_note = 'auto-flag: ' || distinct_reporters || ' segnalazioni distinte',
        moderated_at = now()
    where id = new.pack_id
      and status in ('published', 'verified', 'featured');

    if found then
      insert into public.moderation_log (pack_id, action, reason)
      values (new.pack_id, 'auto-flag', distinct_reporters || ' distinct reports');
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.pack_reports_autoflag() from public, anon, authenticated;

-- ── File ────────────────────────────────────────────────────────────────────
-- Percorso: packs/<pack_id>/<file> (publishPack). `objects.name` va qualificato:
-- anche translation_packs ha una colonna `name`.
update storage.buckets set public = false where id = 'translation-packs';

drop policy if exists "Public read pack files" on storage.objects;
drop policy if exists "Read files of visible packs" on storage.objects;
create policy "Read files of visible packs"
on storage.objects for select to public
using (
  bucket_id = 'translation-packs'
  and exists (
    select 1 from public.translation_packs p
    where p.id::text = split_part(objects.name, '/', 2)
      and (p.status in ('published', 'verified', 'featured') or p.author_id = auth.uid())
  )
);
