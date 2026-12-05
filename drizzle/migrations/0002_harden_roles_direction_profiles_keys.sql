-- A. Admin roles only count for an active account
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role app_role)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT (_user_id = auth.uid() OR auth.role() = 'service_role') AND EXISTS (
    SELECT 1 FROM public.user_roles ur
    JOIN public.profiles p ON p.id = ur.user_id
    WHERE ur.user_id = _user_id AND ur.role = _role AND p.statut = 'actif');
$$;

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles ur
    JOIN public.profiles p ON p.id = ur.user_id
    WHERE ur.user_id = auth.uid() AND ur.role = 'super_admin' AND p.statut = 'actif');
$$;

CREATE OR REPLACE FUNCTION public.is_platform_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles ur
    JOIN public.profiles p ON p.id = ur.user_id
    WHERE ur.user_id = auth.uid() AND p.statut = 'actif'
      AND ur.role IN ('super_admin','super_admin_readonly','admin_support','admin_billing','admin_security'));
$$;

CREATE OR REPLACE FUNCTION public.has_admin_capability(_capability text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles ur
    JOIN public.profiles p ON p.id = ur.user_id
    WHERE ur.user_id = auth.uid() AND p.statut = 'actif' AND (
      ur.role = 'super_admin'
      OR (ur.role = 'super_admin_readonly' AND _capability = 'read')
      OR (ur.role = 'admin_support' AND _capability IN ('read','support'))
      OR (ur.role = 'admin_billing' AND _capability IN ('read','billing'))
      OR (ur.role = 'admin_security' AND _capability IN ('read','security'))));
$$;

-- An organisation manager must not be able to switch off a platform administrator.
CREATE OR REPLACE FUNCTION public.prevent_profile_privilege_escalation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  _is_super boolean := public.is_super_admin();
  _can_manage_users boolean := public.user_has_permission(auth.uid(), 'gerer_utilisateurs');
BEGIN
  IF NEW.company_id IS DISTINCT FROM OLD.company_id AND NOT _is_super THEN
    RAISE EXCEPTION 'Modification de l''organisation interdite. Contactez un super administrateur.';
  END IF;

  IF (NEW.role_id IS DISTINCT FROM OLD.role_id OR NEW.statut IS DISTINCT FROM OLD.statut)
     AND NOT _is_super
     AND NOT _can_manage_users THEN
    RAISE EXCEPTION 'Modification du rôle ou du statut interdite. Permission « gerer_utilisateurs » requise.';
  END IF;

  IF NEW.statut IS DISTINCT FROM OLD.statut AND NOT _is_super AND auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.user_roles ur WHERE ur.user_id = OLD.id
      AND ur.role IN ('super_admin','super_admin_readonly','admin_support','admin_billing','admin_security')
  ) THEN
    RAISE EXCEPTION 'Seul un super administrateur peut modifier le statut d''un compte d''administration de la plateforme.';
  END IF;

  RETURN NEW;
END;
$$;

-- B. « Membre de la Direction » only reads audit-committee material
CREATE OR REPLACE FUNCTION public.direction_restricted()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p JOIN public.roles r ON r.id = p.role_id
    WHERE p.id = auth.uid() AND r.nom = 'Membre de la Direction');
$$;

CREATE OR REPLACE FUNCTION public.session_open_to_caller(_session_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT NOT public.direction_restricted() OR EXISTS (
    SELECT 1 FROM public.sessions s JOIN public.organs o ON o.id = s.organ_id
    WHERE s.id = _session_id AND o.type = 'comite_audit');
$$;

CREATE OR REPLACE FUNCTION public.action_open_to_caller(_decision_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT NOT public.direction_restricted() OR EXISTS (
    SELECT 1 FROM public.decisions d JOIN public.sessions s ON s.id = d.session_id JOIN public.organs o ON o.id = s.organ_id
    WHERE d.id = _decision_id AND o.type = 'comite_audit');
$$;

REVOKE EXECUTE ON FUNCTION public.direction_restricted() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.session_open_to_caller(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.action_open_to_caller(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.direction_restricted() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.session_open_to_caller(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.action_open_to_caller(uuid) TO authenticated, service_role;

CREATE POLICY "Direction members read audit committee sessions only" ON public.sessions
  AS RESTRICTIVE FOR SELECT TO authenticated USING (public.session_open_to_caller(id));
CREATE POLICY "Direction members read audit committee minutes only" ON public.minutes
  AS RESTRICTIVE FOR SELECT TO authenticated USING (public.session_open_to_caller(session_id));
CREATE POLICY "Direction members read audit committee decisions only" ON public.decisions
  AS RESTRICTIVE FOR SELECT TO authenticated USING (public.session_open_to_caller(session_id));
CREATE POLICY "Direction members read audit committee actions only" ON public.actions
  AS RESTRICTIVE FOR SELECT TO authenticated USING (public.action_open_to_caller(decision_id));

-- C. Actions are read by people who follow actions or consult documents
DROP POLICY "Company users can read actions" ON public.actions;
CREATE POLICY "Authorized users can read actions" ON public.actions
  FOR SELECT TO authenticated
  USING (company_id = public.my_company_id()
    AND (public.user_has_permission(auth.uid(), 'suivre_actions') OR public.user_has_permission(auth.uid(), 'consulter_documents')));

-- D. Full account records are for user managers; colleagues only get names
CREATE OR REPLACE FUNCTION public.company_directory(_active_only boolean DEFAULT false)
RETURNS TABLE(id uuid, full_name text, avatar_url text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT p.id, p.full_name, p.avatar_url FROM public.profiles p
  WHERE p.company_id = public.my_company_id() AND (NOT _active_only OR p.statut = 'actif');
$$;

CREATE OR REPLACE FUNCTION public.is_company_colleague(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _user_id AND p.company_id = public.my_company_id());
$$;

CREATE OR REPLACE FUNCTION public.company_uses_role(_role_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles p WHERE p.role_id = _role_id AND p.company_id = public.my_company_id());
$$;

REVOKE EXECUTE ON FUNCTION public.company_directory(boolean) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.is_company_colleague(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.company_uses_role(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.company_directory(boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_company_colleague(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.company_uses_role(uuid) TO authenticated, service_role;

ALTER POLICY "No self or cross-company grants on insert" ON public.entity_permissions
  WITH CHECK (user_id <> auth.uid() AND public.is_company_colleague(user_id));
ALTER POLICY "No self or cross-company grants on update" ON public.entity_permissions
  WITH CHECK (user_id <> auth.uid() AND public.is_company_colleague(user_id));
ALTER POLICY "Users read roles used by their company" ON public.roles
  USING (public.is_platform_admin() OR public.company_uses_role(id)
    OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role_id = roles.id));
ALTER POLICY "Users read role_permissions for their company roles" ON public.role_permissions
  USING (public.is_platform_admin() OR public.company_uses_role(role_id));

DROP POLICY "Company users can read own profiles" ON public.profiles;
DROP POLICY "Platform admins can read all profiles" ON public.profiles;
CREATE POLICY "User managers can read company profiles" ON public.profiles
  FOR SELECT TO authenticated
  USING (company_id = public.my_company_id()
    AND (public.user_has_permission(auth.uid(), 'gerer_utilisateurs') OR public.has_role(auth.uid(), 'admin')));
CREATE POLICY "Platform admins can read all profiles" ON public.profiles
  FOR SELECT TO authenticated USING (public.is_platform_admin());

-- E. Nobody settles a conflict of interest that concerns them
CREATE OR REPLACE FUNCTION public.prevent_conflict_self_resolution()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_super_admin() THEN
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
  RETURN COALESCE(NEW, OLD);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.prevent_conflict_self_resolution() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER prevent_conflict_self_resolution_trg
  BEFORE UPDATE OR DELETE ON public.conflict_of_interests
  FOR EACH ROW EXECUTE FUNCTION public.prevent_conflict_self_resolution();

-- F. A key's secret never changes, and re-enabling it needs the creation rights
CREATE OR REPLACE FUNCTION public.enforce_api_key_scopes()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NOT (NEW.scopes <@ ARRAY['read', 'write', 'admin']::text[]) OR COALESCE(array_length(NEW.scopes, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Permissions de clé invalides';
  END IF;
  IF auth.uid() IS NULL AND COALESCE(auth.role(), '') = 'service_role' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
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
  END IF;
  IF public.has_role(auth.uid(), 'admin') OR public.is_super_admin() THEN
    RETURN NEW;
  END IF;
  IF 'admin' = ANY(NEW.scopes) THEN
    RAISE EXCEPTION 'Seul un administrateur de l''organisation peut créer ou réactiver une clé à accès complet.';
  END IF;
  IF 'write' = ANY(NEW.scopes) AND NOT COALESCE(
       public.user_has_permission(auth.uid(), 'modifier_session')
       AND public.user_has_permission(auth.uid(), 'creer_decisions')
       AND public.user_has_permission(auth.uid(), 'gerer_membres')
       AND public.user_has_permission(auth.uid(), 'gerer_utilisateurs'), false) THEN
    RAISE EXCEPTION 'Vos droits ne permettent pas de créer ou réactiver une clé en écriture.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER enforce_api_key_scopes_trg ON public.api_keys;
CREATE TRIGGER enforce_api_key_scopes_trg
  BEFORE INSERT OR UPDATE ON public.api_keys
  FOR EACH ROW EXECUTE FUNCTION public.enforce_api_key_scopes();