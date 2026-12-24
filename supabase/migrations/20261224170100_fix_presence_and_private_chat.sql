-- ════════════════════════════════════════════════════════════════════════════
-- Presenza funzionante, chat privata senza ricorsione — 2026-12-24
-- ════════════════════════════════════════════════════════════════════════════
-- Idempotente: rieseguibile. Non tocca righe: solo una funzione e delle policy.

-- ── 1. Presenza ─────────────────────────────────────────────────────────────
-- Due update_user_presence con gli stessi nomi di parametro (text e uuid):
-- PostgREST non sa quale scegliere e risponde 300 a ogni battito. user_presence
-- restava vuota, e l'elenco degli utenti online legge proprio quella.
-- Quella con p_user_id text non può comunque funzionare: la colonna è uuid.
DROP FUNCTION IF EXISTS public.update_user_presence(text, text, text, text);

-- Con la presenza che torna a scriversi, la tabella contiene gioco e attività
-- in corso: leggibili da chi ha fatto l'accesso, non da chiunque abbia la anon key.
DROP POLICY IF EXISTS "Users can read user presence" ON public.user_presence;
DROP POLICY IF EXISTS "upres_select_all" ON public.user_presence;
DROP POLICY IF EXISTS "upres_select_signed_in" ON public.user_presence;
CREATE POLICY "upres_select_signed_in" ON public.user_presence
  FOR SELECT TO authenticated USING (true);

-- ── 2. Chat privata: ricorsione ─────────────────────────────────────────────
-- La prima policy interroga chat_participants da dentro chat_participants →
-- "infinite recursion"; le altre due la richiamano. Le sostitute basate su
-- is_conversation_participant esistono già dal 2026-07-04.
DROP POLICY IF EXISTS "Users can read participants in their conversations" ON public.chat_participants;
DROP POLICY IF EXISTS "Users can read their conversations" ON public.chat_conversations;
DROP POLICY IF EXISTS "Users can read messages in their conversations" ON public.chat_messages;

-- ── 3. Chat privata: si entra solo se invitati ──────────────────────────────
-- Tolta la ricorsione, che bloccava tutto, resterebbero aperti tre passaggi:
-- aggiungersi da soli a una conversazione altrui conoscendone l'id, spostarvi la
-- propria riga con un UPDATE, spostarvi un proprio messaggio.
DROP POLICY IF EXISTS "conv_insert_auth" ON public.chat_conversations;
CREATE POLICY "conv_insert_auth" ON public.chat_conversations
  FOR INSERT TO authenticated WITH CHECK (created_by = auth.uid());

-- Chi crea la conversazione deve poterla leggere prima di avere partecipanti.
DROP POLICY IF EXISTS "conv_select_participant" ON public.chat_conversations;
CREATE POLICY "conv_select_participant" ON public.chat_conversations
  FOR SELECT TO authenticated
  USING (created_by = auth.uid() OR public.is_conversation_participant(id));

DROP POLICY IF EXISTS "part_insert_self" ON public.chat_participants;
CREATE POLICY "part_insert_self" ON public.chat_participants
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_conversation_participant(conversation_id)
    OR EXISTS (SELECT 1 FROM public.chat_conversations c
               WHERE c.id = conversation_id AND c.created_by = auth.uid())
  );

DROP POLICY IF EXISTS "Update own participant" ON public.chat_participants;
CREATE POLICY "Update own participant" ON public.chat_participants
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid() AND public.is_conversation_participant(conversation_id));

DROP POLICY IF EXISTS "msg_update_own" ON public.chat_messages;
CREATE POLICY "msg_update_own" ON public.chat_messages
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid() AND public.is_conversation_participant(conversation_id));
