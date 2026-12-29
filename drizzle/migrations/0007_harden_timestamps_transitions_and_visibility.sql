-- 1. Server-side timestamps and actors -------------------------------------------------
CREATE OR REPLACE FUNCTION public.stamp_created_at()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  -- Signed-in callers never choose a creation time; maintenance without a user keeps its values.
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN NEW.created_at := now(); ELSE NEW.created_at := OLD.created_at; END IF;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.stamp_actor()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  NEW := jsonb_populate_record(NEW, jsonb_build_object(TG_ARGV[0], auth.uid()));
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.stamp_permission_grantor()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.granted_by := auth.uid();
    NEW.created_at := now();
  ELSE
    NEW.created_at := OLD.created_at;
    IF (NEW.can_view, NEW.can_edit, NEW.can_delete, NEW.can_comment, NEW.user_id, NEW.entity_type, NEW.entity_id)
       IS DISTINCT FROM (OLD.can_view, OLD.can_edit, OLD.can_delete, OLD.can_comment, OLD.user_id, OLD.entity_type, OLD.entity_id) THEN
      NEW.granted_by := auth.uid();
    ELSE
      NEW.granted_by := OLD.granted_by;
    END IF;
  END IF;
  RETURN NEW;
END; $$;

REVOKE ALL ON FUNCTION public.stamp_created_at() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.stamp_actor() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.stamp_permission_grantor() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER stamp_created_at_trg BEFORE INSERT ON public.audit_log FOR EACH ROW EXECUTE FUNCTION public.stamp_created_at();
CREATE TRIGGER stamp_created_at_trg BEFORE INSERT ON public.admin_audit_log FOR EACH ROW EXECUTE FUNCTION public.stamp_created_at();
CREATE TRIGGER stamp_actor_trg BEFORE INSERT ON public.admin_audit_log FOR EACH ROW EXECUTE FUNCTION public.stamp_actor('user_id');
CREATE TRIGGER stamp_created_at_trg BEFORE INSERT OR UPDATE ON public.decisions FOR EACH ROW EXECUTE FUNCTION public.stamp_created_at();
CREATE TRIGGER stamp_created_at_trg BEFORE INSERT OR UPDATE ON public.approval_requests FOR EACH ROW EXECUTE FUNCTION public.stamp_created_at();
CREATE TRIGGER stamp_created_at_trg BEFORE INSERT ON public.minute_versions FOR EACH ROW EXECUTE FUNCTION public.stamp_created_at();
CREATE TRIGGER stamp_actor_trg BEFORE INSERT ON public.minute_versions FOR EACH ROW EXECUTE FUNCTION public.stamp_actor('modified_by');
CREATE TRIGGER stamp_created_at_trg BEFORE INSERT ON public.document_downloads FOR EACH ROW EXECUTE FUNCTION public.stamp_created_at();
CREATE TRIGGER stamp_created_at_trg BEFORE UPDATE ON public.companies FOR EACH ROW EXECUTE FUNCTION public.stamp_created_at();
CREATE TRIGGER stamp_created_at_trg BEFORE INSERT OR UPDATE ON public.api_keys FOR EACH ROW EXECUTE FUNCTION public.stamp_created_at();
CREATE TRIGGER stamp_permission_grantor_trg BEFORE INSERT OR UPDATE ON public.entity_permissions FOR EACH ROW EXECUTE FUNCTION public.stamp_permission_grantor();

-- 2. References must stay inside the row's organisation ---------------------------------
CREATE OR REPLACE FUNCTION public.enforce_same_company_refs()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _row jsonb := to_jsonb(NEW);
  _old jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) END;
  _i int := 0;
  _col text;
  _ref uuid;
  _ref_company uuid;
BEGIN
  WHILE _i < TG_NARGS LOOP
    _col := TG_ARGV[_i];
    _ref := (_row->>_col)::uuid;
    IF _ref IS NOT NULL AND (_old IS NULL
         OR (_old->>_col) IS DISTINCT FROM (_row->>_col)
         OR (_old->>'company_id') IS DISTINCT FROM (_row->>'company_id')) THEN
      EXECUTE format('SELECT company_id FROM public.%I WHERE id = $1', TG_ARGV[_i + 1]) INTO _ref_company USING _ref;
      IF _ref_company IS DISTINCT FROM (_row->>'company_id')::uuid THEN
        RAISE EXCEPTION 'Cet élément ne peut pas être rattaché à une donnée d''une autre organisation.' USING ERRCODE = '42501';
      END IF;
    END IF;
    _i := _i + 2;
  END LOOP;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.enforce_same_company_refs() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER enforce_same_company_refs_trg BEFORE INSERT OR UPDATE ON public.actions
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_company_refs('decision_id', 'decisions', 'responsible_member_id', 'members');
CREATE TRIGGER enforce_same_company_refs_trg BEFORE INSERT OR UPDATE ON public.members
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_company_refs('organ_id', 'organs');
CREATE TRIGGER enforce_same_company_refs_trg BEFORE INSERT OR UPDATE ON public.agenda_items
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_company_refs('session_id', 'sessions', 'presenter_member_id', 'members');

-- 3. Settled stages stay settled -------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_session_stage_order()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  _stages text[] := ARRAY['brouillon', 'validee', 'tenue', 'cloturee', 'archivee'];
BEGIN
  IF auth.uid() IS NOT NULL AND NEW.status IS DISTINCT FROM OLD.status
     AND array_position(_stages, NEW.status::text) < array_position(_stages, OLD.status::text) THEN
    RAISE EXCEPTION 'Une séance ne peut pas revenir à une étape antérieure.';
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.enforce_session_stage_order() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER enforce_session_stage_order_trg BEFORE UPDATE OF status ON public.sessions
  FOR EACH ROW EXECUTE FUNCTION public.enforce_session_stage_order();

CREATE OR REPLACE FUNCTION public.enforce_minute_approval_transition()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
 IF auth.role() = 'service_role' THEN RETURN NEW; END IF;
 IF TG_OP = 'INSERT' AND (NEW.pv_status = 'valide' OR NEW.validated_at IS NOT NULL OR NEW.is_published) THEN
 RAISE EXCEPTION 'Un nouveau PV doit commencer en brouillon'; END IF;
 IF TG_OP = 'UPDATE' THEN
 IF NEW.session_id IS DISTINCT FROM OLD.session_id OR NEW.company_id IS DISTINCT FROM OLD.company_id THEN
 RAISE EXCEPTION 'Le rattachement du PV ne peut pas être modifié'; END IF;
 IF OLD.pv_status = 'valide' AND NEW.pv_status IS DISTINCT FROM OLD.pv_status THEN
 RAISE EXCEPTION 'Un PV validé ne peut plus changer de statut'; END IF;
 IF NEW.pv_status = 'valide' AND NEW.pv_status IS DISTINCT FROM OLD.pv_status THEN
 IF OLD.pv_status <> 'en_attente_validation' OR NOT COALESCE(public.user_has_permission(auth.uid(), 'valider_pv'), false) THEN
 RAISE EXCEPTION 'Validation du PV interdite'; END IF;
 NEW.validated_at := now();
 ELSIF NEW.validated_at IS DISTINCT FROM OLD.validated_at THEN
 RAISE EXCEPTION 'La date de validation est gérée lors de la validation';
 END IF;
 IF NEW.is_published AND NOT OLD.is_published THEN
 IF NEW.pv_status <> 'valide' OR NOT COALESCE(public.user_has_permission(auth.uid(), 'modifier_session'), false) THEN
 RAISE EXCEPTION 'Publication du PV interdite'; END IF;
 END IF;
 END IF;
 RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_decision_outcome()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _can_certify boolean := COALESCE(public.user_has_permission(auth.uid(), 'valider_pv'), false);
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT _can_certify OR NEW.statut IS NULL THEN
      NEW.statut := 'en_attente';
    END IF;
  ELSE
    IF OLD.statut IS DISTINCT FROM 'en_attente' AND NEW.statut IS DISTINCT FROM OLD.statut THEN
      RAISE EXCEPTION 'Le résultat de cette résolution est définitif et ne peut plus être modifié.';
    END IF;
    IF NOT _can_certify AND (
         NEW.statut IS DISTINCT FROM OLD.statut
         OR (OLD.statut IS DISTINCT FROM 'en_attente' AND (
               NEW.vote_pour IS DISTINCT FROM OLD.vote_pour
               OR NEW.vote_contre IS DISTINCT FROM OLD.vote_contre
               OR NEW.vote_abstention IS DISTINCT FROM OLD.vote_abstention
               OR NEW.type_vote IS DISTINCT FROM OLD.type_vote))
       ) THEN
      RAISE EXCEPTION 'Seul un président peut fixer le résultat d''une résolution ou en modifier les votes une fois le résultat fixé.';
    END IF;
  END IF;
  IF NEW.statut NOT IN ('en_attente', 'adoptee', 'rejetee', 'ajournee') THEN
    RAISE EXCEPTION 'Statut de résolution invalide';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.prevent_conflict_self_resolution()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status <> 'active'
     AND (NEW.status IS DISTINCT FROM OLD.status OR NEW.resolved_at IS DISTINCT FROM OLD.resolved_at) THEN
    RAISE EXCEPTION 'Ce conflit d''intérêts est clos et ne peut plus être rouvert ni modifié.';
  END IF;
  IF public.is_super_admin() THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'UPDATE'
     AND NEW.status IS NOT DISTINCT FROM OLD.status
     AND NEW.resolved_at IS NOT DISTINCT FROM OLD.resolved_at
     AND NEW.member_id IS NOT DISTINCT FROM OLD.member_id THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM public.members m WHERE m.id = OLD.member_id AND m.user_id = auth.uid()) THEN
    RAISE EXCEPTION 'Vous ne pouvez pas clore, lever ni supprimer un conflit d''intérêts qui vous concerne.';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.status NOT IN ('active', 'resolved', 'waived') THEN
      RAISE EXCEPTION 'Statut de conflit d''intérêts invalide';
    END IF;
    -- The closing date is the moment the register was closed, never a chosen one.
    NEW.resolved_at := CASE WHEN NEW.status = 'active' THEN NULL ELSE now() END;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_approval_review()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL AND COALESCE(auth.role(), '') = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.status := 'pending';
    NEW.requested_at := now();
    NEW.reviewed_by := NULL;
    NEW.reviewed_at := NULL;
    NEW.review_comment := NULL;
    RETURN NEW;
  END IF;

  IF NEW.requested_by IS DISTINCT FROM OLD.requested_by
     OR NEW.company_id IS DISTINCT FROM OLD.company_id
     OR NEW.entity_type IS DISTINCT FROM OLD.entity_type
     OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
     OR NEW.action IS DISTINCT FROM OLD.action
     OR NEW.requested_at IS DISTINCT FROM OLD.requested_at THEN
    RAISE EXCEPTION 'Une demande d''approbation ne peut pas être modifiée après son envoi.';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status
     OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
     OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
     OR NEW.review_comment IS DISTINCT FROM OLD.review_comment THEN
    IF OLD.status <> 'pending' THEN
      RAISE EXCEPTION 'Cette demande d''approbation a déjà été traitée et ne peut plus être modifiée.';
    END IF;
    IF OLD.requested_by = auth.uid() THEN
      RAISE EXCEPTION 'Vous ne pouvez pas traiter votre propre demande d''approbation.';
    END IF;
    IF NOT COALESCE(public.user_has_permission(auth.uid(), 'valider_pv'), false) THEN
      RAISE EXCEPTION 'Vos droits ne permettent pas de traiter une demande d''approbation.';
    END IF;
    IF NEW.status NOT IN ('pending', 'approved', 'rejected') THEN
      RAISE EXCEPTION 'Statut de demande invalide';
    END IF;
    NEW.reviewed_by := auth.uid();
    NEW.reviewed_at := now();
  END IF;
  RETURN NEW;
END;
$function$;

-- 4. Key usage time is written by the API only -------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_api_key_scopes()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT (NEW.scopes <@ ARRAY['read', 'write', 'admin']::text[]) OR COALESCE(array_length(NEW.scopes, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Permissions de clé invalides';
  END IF;
  IF auth.uid() IS NULL AND COALESCE(auth.role(), '') = 'service_role' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    NEW.last_used_at := OLD.last_used_at;
    IF NEW.key_hash IS DISTINCT FROM OLD.key_hash
       OR NEW.key_prefix IS DISTINCT FROM OLD.key_prefix
       OR NEW.company_id IS DISTINCT FROM OLD.company_id
       OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
      RAISE EXCEPTION 'Une clé d''accès ne peut pas être remplacée. Révoquez-la et créez-en une nouvelle.';
    END IF;
    -- Revoking, renaming or shortening a key needs no more than the right to manage keys.
    IF NEW.scopes IS NOT DISTINCT FROM OLD.scopes
       AND NOT (NEW.is_active AND NOT OLD.is_active)
       AND NOT (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS NULL)
       AND NOT (OLD.expires_at IS NOT NULL AND (NEW.expires_at IS NULL OR NEW.expires_at > OLD.expires_at)) THEN
      RETURN NEW;
    END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.created_by := auth.uid();
    NEW.last_used_at := NULL;
  END IF;
  IF public.has_role(auth.uid(), 'admin') OR public.is_super_admin() THEN
    RETURN NEW;
  END IF;
  IF 'admin' = ANY(NEW.scopes) THEN
    RAISE EXCEPTION 'Seul un administrateur de l''organisation peut créer ou réactiver une clé à accès complet.';
  END IF;
  -- Every key, read-only included, returns the members' contact details.
  IF NOT COALESCE(public.user_has_permission(auth.uid(), 'gerer_membres'), false) THEN
    RAISE EXCEPTION 'Une clé d''accès donne accès aux coordonnées des membres : le droit de gérer les membres est requis pour en créer ou en réactiver une.';
  END IF;
  IF 'write' = ANY(NEW.scopes) AND NOT COALESCE(
       public.user_has_permission(auth.uid(), 'modifier_session')
       AND public.user_has_permission(auth.uid(), 'creer_decisions')
       AND public.user_has_permission(auth.uid(), 'gerer_utilisateurs'), false) THEN
    RAISE EXCEPTION 'Vos droits ne permettent pas de créer ou réactiver une clé en écriture.';
  END IF;
  RETURN NEW;
END;
$function$;

-- 5. Convocation links close with the organisation ----------------------------------------
CREATE OR REPLACE FUNCTION public.mark_convocation_viewed(_token text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _row public.convocation_views; _session record;
BEGIN
 SELECT * INTO _row FROM public.convocation_views WHERE token = _token;
 IF NOT FOUND OR auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM _row.user_id THEN
 RETURN jsonb_build_object('success', false, 'error', 'Accès refusé'); END IF;
 IF NOT EXISTS (
 SELECT 1 FROM public.session_attendees sa JOIN public.members m ON m.id = sa.member_id
 JOIN public.sessions s ON s.id = sa.session_id JOIN public.profiles p ON p.id = auth.uid()
 JOIN public.companies c ON c.id = p.company_id
 WHERE sa.session_id = _row.session_id AND m.user_id = auth.uid() AND m.is_active
 AND s.company_id = p.company_id AND m.company_id = p.company_id
 AND p.company_id = _row.company_id AND p.statut = 'actif'
 AND COALESCE(c.statut, 'actif') = 'actif') THEN
 RETURN jsonb_build_object('success', false, 'error', 'Accès refusé'); END IF;
 IF _row.viewed_at IS NULL THEN UPDATE public.convocation_views SET viewed_at = now(), updated_at = now() WHERE id = _row.id; END IF;
 SELECT id, title, session_date, location, meeting_link, convocation_letter, organ_id INTO _session FROM public.sessions WHERE id = _row.session_id;
 RETURN jsonb_build_object('success', true, 'session_id', _row.session_id, 'session', to_jsonb(_session), 'already_viewed', _row.viewed_at IS NOT NULL);
END;
$function$;

-- 6. Unpublished sessions and minutes are for those who prepare or validate them ----------
CREATE OR REPLACE FUNCTION public.can_see_unpublished()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(
    public.user_has_permission(auth.uid(), 'modifier_session')
    OR public.user_has_permission(auth.uid(), 'valider_pv')
    OR public.user_has_permission(auth.uid(), 'creer_session')
    OR public.has_role(auth.uid(), 'admin'::public.app_role), false);
$$;
REVOKE ALL ON FUNCTION public.can_see_unpublished() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_see_unpublished() TO authenticated, service_role;

CREATE POLICY "Unpublished sessions are for their preparers" ON public.sessions
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (is_published OR created_by = (SELECT auth.uid()) OR (SELECT public.can_see_unpublished()));

CREATE POLICY "Unpublished minutes are for their preparers" ON public.minutes
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (is_published OR (SELECT public.can_see_unpublished()));

CREATE POLICY "Agenda items follow their session" ON public.agenda_items
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.sessions s WHERE s.id = agenda_items.session_id));

CREATE POLICY "Analyses follow their minute" ON public.meeting_ai_analysis
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.minutes m WHERE m.id = meeting_ai_analysis.minute_id));

-- 7. Documents: one file per record, readable only with the record ------------------------
CREATE UNIQUE INDEX IF NOT EXISTS documents_file_path_key ON public.documents (file_path);

CREATE OR REPLACE FUNCTION public.enforce_document_file_binding()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.file_path IS DISTINCT FROM OLD.file_path THEN
      RAISE EXCEPTION 'Le fichier d''un document ne peut pas être remplacé. Ajoutez un nouveau document.';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.company_id IS NULL OR NEW.file_path NOT LIKE NEW.company_id::text || '/%' OR NEW.file_path LIKE '%..%' THEN
    RAISE EXCEPTION 'Le fichier du document doit se trouver dans l''espace de l''organisation.';
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.enforce_document_file_binding() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER enforce_document_file_binding_trg BEFORE INSERT OR UPDATE ON public.documents
  FOR EACH ROW EXECUTE FUNCTION public.enforce_document_file_binding();

CREATE OR REPLACE FUNCTION public.session_document_readable(_name text, _owner_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM public.documents d WHERE d.file_path = _name) THEN
      EXISTS (SELECT 1 FROM public.documents d
              WHERE d.file_path = _name AND d.company_id = public.my_company_id()
                AND public.check_entity_permission(auth.uid(), 'document', d.id, 'view'))
    -- A file not yet (or no longer) attached to a record: its uploader and document managers only.
    ELSE _owner_id = auth.uid()::text OR COALESCE(public.user_has_permission(auth.uid(), 'gerer_documents'), false)
  END;
$$;
REVOKE ALL ON FUNCTION public.session_document_readable(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.session_document_readable(text, text) TO authenticated, service_role;

DROP POLICY IF EXISTS "Company scoped read session docs" ON storage.objects;
CREATE POLICY "Company scoped read session docs" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'session-documents' AND auth.uid() IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.profiles p
                WHERE p.id = auth.uid() AND p.statut = 'actif'
                  AND p.company_id::text = (storage.foldername(objects.name))[1])
    AND public.session_document_readable(objects.name, objects.owner_id));

DROP POLICY IF EXISTS "Users can insert own downloads" ON public.document_downloads;
CREATE POLICY "Users can insert own downloads" ON public.document_downloads
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND company_id = public.my_company_id()
    AND EXISTS (SELECT 1 FROM public.documents d
                WHERE d.id = document_downloads.document_id AND d.company_id = document_downloads.company_id));