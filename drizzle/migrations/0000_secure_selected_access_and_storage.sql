CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
 SELECT (_user_id = auth.uid() OR auth.role() = 'service_role') AND EXISTS (
 SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role);
$$;
CREATE OR REPLACE FUNCTION public.user_has_permission(_user_id uuid, _permission_nom text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
 SELECT (_user_id = auth.uid() OR auth.role() = 'service_role') AND EXISTS (
 SELECT 1 FROM public.profiles pr JOIN public.role_permissions rp ON rp.role_id = pr.role_id
 JOIN public.permissions p ON p.id = rp.permission_id
 WHERE pr.id = _user_id AND p.nom = _permission_nom AND pr.statut = 'actif');
$$;
CREATE OR REPLACE FUNCTION public.mark_convocation_viewed(_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE _row public.convocation_views; _session record;
BEGIN
 SELECT * INTO _row FROM public.convocation_views WHERE token = _token;
 IF NOT FOUND OR auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM _row.user_id THEN
 RETURN jsonb_build_object('success', false, 'error', 'Accès refusé'); END IF;
 IF NOT EXISTS (
 SELECT 1 FROM public.session_attendees sa JOIN public.members m ON m.id = sa.member_id
 JOIN public.sessions s ON s.id = sa.session_id JOIN public.profiles p ON p.id = auth.uid()
 WHERE sa.session_id = _row.session_id AND m.user_id = auth.uid() AND m.is_active
 AND s.company_id = p.company_id AND m.company_id = p.company_id
 AND p.company_id = _row.company_id AND p.statut = 'actif') THEN
 RETURN jsonb_build_object('success', false, 'error', 'Accès refusé'); END IF;
 IF _row.viewed_at IS NULL THEN UPDATE public.convocation_views SET viewed_at = now(), updated_at = now() WHERE id = _row.id; END IF;
 SELECT id, title, session_date, location, meeting_link, convocation_letter, organ_id INTO _session FROM public.sessions WHERE id = _row.session_id;
 RETURN jsonb_build_object('success', true, 'session_id', _row.session_id, 'session', to_jsonb(_session), 'already_viewed', _row.viewed_at IS NOT NULL);
END;
$$;
CREATE OR REPLACE FUNCTION public.queue_session_convocations(_session_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions
AS $$
DECLARE _company_id uuid; _count integer := 0; _att record;
BEGIN
 SELECT company_id INTO _company_id FROM public.sessions WHERE id = _session_id;
 IF auth.uid() IS NULL OR _company_id IS NULL OR _company_id IS DISTINCT FROM public.my_company_id() THEN
 RAISE EXCEPTION 'Accès refusé'; END IF;
 IF NOT (public.user_has_permission(auth.uid(), 'creer_session') OR public.user_has_permission(auth.uid(), 'modifier_session') OR public.has_role(auth.uid(), 'admin')) THEN
 RAISE EXCEPTION 'Permission insuffisante'; END IF;
 FOR _att IN
 SELECT DISTINCT m.user_id, m.id AS member_id, COALESCE(m.email, u.email) AS email
 FROM public.session_attendees sa JOIN public.members m ON m.id = sa.member_id
 JOIN public.profiles p ON p.id = m.user_id LEFT JOIN auth.users u ON u.id = m.user_id
 WHERE sa.session_id = _session_id AND m.company_id = _company_id AND p.company_id = _company_id
 AND m.is_active AND p.statut = 'actif' AND COALESCE(m.email, u.email) IS NOT NULL
 LOOP
 INSERT INTO public.convocation_views (session_id,user_id,member_id,company_id,email,token,email_status)
 VALUES (_session_id,_att.user_id,_att.member_id,_company_id,_att.email,encode(extensions.gen_random_bytes(24),'hex'),'pending')
 ON CONFLICT (session_id,user_id) DO UPDATE SET email_status = CASE WHEN convocation_views.email_status = 'failed' THEN 'pending' ELSE convocation_views.email_status END, updated_at = now();
 _count := _count + 1;
 END LOOP;
 RETURN _count;
END;
$$;
CREATE OR REPLACE FUNCTION public.enforce_minute_approval_transition()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
 IF auth.role() = 'service_role' THEN RETURN NEW; END IF;
 IF TG_OP = 'INSERT' AND (NEW.pv_status = 'valide' OR NEW.validated_at IS NOT NULL OR NEW.is_published) THEN
 RAISE EXCEPTION 'Un nouveau PV doit commencer en brouillon'; END IF;
 IF TG_OP = 'UPDATE' THEN
 IF NEW.session_id IS DISTINCT FROM OLD.session_id OR NEW.company_id IS DISTINCT FROM OLD.company_id THEN
 RAISE EXCEPTION 'Le rattachement du PV ne peut pas être modifié'; END IF;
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
$$;
REVOKE ALL ON FUNCTION public.enforce_minute_approval_transition() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER enforce_minute_approval_transition BEFORE INSERT OR UPDATE ON public.minutes
FOR EACH ROW EXECUTE FUNCTION public.enforce_minute_approval_transition();
ALTER POLICY "Auth users can read permissions" ON public.permissions
USING (public.is_platform_admin() OR EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.id = auth.uid() AND pr.statut = 'actif' AND pr.company_id IS NOT NULL));
ALTER POLICY "Anyone can read active plans" ON public.subscription_plans USING (is_active = true);
ALTER POLICY "Company scoped read meeting audio" ON storage.objects USING (
 bucket_id = 'meeting-audio' AND auth.uid() IS NOT NULL AND EXISTS (
 SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.statut = 'actif' AND p.company_id::text = (storage.foldername(name))[1]));
ALTER POLICY "Company scoped delete meeting audio" ON storage.objects USING (
 bucket_id = 'meeting-audio' AND auth.uid() IS NOT NULL AND EXISTS (
 SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.statut = 'actif' AND p.company_id::text = (storage.foldername(name))[1]));
ALTER POLICY "Company scoped upload meeting audio" ON storage.objects WITH CHECK (
 bucket_id = 'meeting-audio' AND owner_id = auth.uid()::text AND EXISTS (
 SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.statut = 'actif' AND p.company_id::text = (storage.foldername(name))[1]));
ALTER POLICY "Company scoped read pv templates" ON storage.objects USING (
 bucket_id = 'pv-templates' AND auth.uid() IS NOT NULL AND EXISTS (
 SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.statut = 'actif' AND p.company_id::text = (storage.foldername(name))[1]));
ALTER POLICY "Company scoped delete pv templates" ON storage.objects USING (
 bucket_id = 'pv-templates' AND auth.uid() IS NOT NULL AND EXISTS (
 SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.statut = 'actif' AND p.company_id::text = (storage.foldername(name))[1]));
ALTER POLICY "Company scoped upload pv templates" ON storage.objects WITH CHECK (
 bucket_id = 'pv-templates' AND owner_id = auth.uid()::text AND EXISTS (
 SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.statut = 'actif' AND p.company_id::text = (storage.foldername(name))[1]));
ALTER POLICY "Company scoped read session docs" ON storage.objects USING (
 bucket_id = 'session-documents' AND auth.uid() IS NOT NULL AND EXISTS (
 SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.statut = 'actif' AND p.company_id::text = (storage.foldername(name))[1]));
ALTER POLICY "Company scoped delete session docs" ON storage.objects USING (
 bucket_id = 'session-documents' AND auth.uid() IS NOT NULL AND EXISTS (
 SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.statut = 'actif' AND p.company_id::text = (storage.foldername(name))[1]));
ALTER POLICY "Company scoped upload session docs" ON storage.objects WITH CHECK (
 bucket_id = 'session-documents' AND owner_id = auth.uid()::text AND EXISTS (
 SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.statut = 'actif' AND p.company_id::text = (storage.foldername(name))[1]));