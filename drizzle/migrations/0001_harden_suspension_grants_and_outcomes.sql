-- 1. Company scope only for an active profile in an active organisation
CREATE OR REPLACE FUNCTION public.my_company_id()
 RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT p.company_id
  FROM public.profiles p
  JOIN public.companies c ON c.id = p.company_id
  WHERE p.id = auth.uid()
    AND p.statut = 'actif'
    AND COALESCE(c.statut, 'actif') = 'actif'
$function$;

CREATE POLICY "Users can read own profile" ON public.profiles
  FOR SELECT TO authenticated USING (id = auth.uid());

-- 2. Entity permission check: caller-bound, active account and organisation first
CREATE OR REPLACE FUNCTION public.check_entity_permission(_user_id uuid, _entity_type text, _entity_id uuid, _action text)
 RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _has_entity_perm boolean;
  _role_perm text;
BEGIN
  IF _user_id IS NULL OR (_user_id IS DISTINCT FROM auth.uid() AND COALESCE(auth.role(), '') <> 'service_role') THEN
    RETURN false;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
    JOIN public.companies c ON c.id = p.company_id
    WHERE p.id = _user_id AND p.statut = 'actif' AND COALESCE(c.statut, 'actif') = 'actif'
  ) THEN
    RETURN false;
  END IF;

  SELECT
    CASE _action
      WHEN 'view' THEN ep.can_view
      WHEN 'edit' THEN ep.can_edit
      WHEN 'delete' THEN ep.can_delete
      WHEN 'comment' THEN ep.can_comment
      ELSE false
    END
  INTO _has_entity_perm
  FROM public.entity_permissions ep
  WHERE ep.entity_type = _entity_type
    AND ep.entity_id = _entity_id
    AND ep.user_id = _user_id;

  IF _has_entity_perm IS NOT NULL THEN
    RETURN _has_entity_perm;
  END IF;

  _role_perm := CASE
    WHEN _entity_type IN ('document') AND _action = 'view' THEN 'consulter_documents'
    WHEN _entity_type IN ('document') AND _action IN ('edit', 'delete') THEN 'gerer_documents'
    WHEN _entity_type IN ('document') AND _action = 'comment' THEN 'consulter_documents'
    WHEN _entity_type IN ('minute') AND _action = 'view' THEN 'consulter_documents'
    WHEN _entity_type IN ('minute') AND _action IN ('edit', 'delete') THEN 'valider_pv'
    WHEN _entity_type IN ('minute') AND _action = 'comment' THEN 'consulter_documents'
    WHEN _entity_type IN ('session', 'meeting') AND _action = 'view' THEN 'consulter_documents'
    WHEN _entity_type IN ('session', 'meeting') AND _action IN ('edit', 'delete') THEN 'modifier_session'
    WHEN _entity_type IN ('session', 'meeting') AND _action = 'comment' THEN 'consulter_documents'
    WHEN _entity_type = 'decision' AND _action = 'view' THEN 'consulter_documents'
    WHEN _entity_type = 'decision' AND _action IN ('edit', 'delete') THEN 'creer_decisions'
    WHEN _entity_type = 'decision' AND _action = 'comment' THEN 'consulter_documents'
    ELSE NULL
  END;

  IF _role_perm IS NULL THEN
    RETURN false;
  END IF;

  RETURN COALESCE(public.user_has_permission(_user_id, _role_perm), false);
END;
$function$;

-- 3. Permissions list: own account only
CREATE OR REPLACE FUNCTION public.get_user_permissions(_user_id uuid)
 RETURNS TABLE(permission_nom text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT p.nom
  FROM public.profiles pr
  JOIN public.role_permissions rp ON rp.role_id = pr.role_id
  JOIN public.permissions p ON p.id = rp.permission_id
  WHERE pr.id = _user_id
    AND pr.statut = 'actif'
    AND (_user_id = auth.uid() OR COALESCE(auth.role(), '') = 'service_role')
$function$;

-- 4. Company colours: organisation administrators only
CREATE OR REPLACE FUNCTION public.update_company_colors(_couleur_principale text DEFAULT NULL::text, _couleur_secondaire text DEFAULT NULL::text, _couleur_accent text DEFAULT NULL::text, _couleur_fond text DEFAULT NULL::text, _couleur_sidebar text DEFAULT NULL::text, _couleur_carte text DEFAULT NULL::text)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _company_id uuid := public.my_company_id();
BEGIN
  IF _company_id IS NULL THEN
    RETURN false;
  END IF;
  IF NOT (public.has_role(auth.uid(), 'admin') OR public.is_super_admin()) THEN
    RAISE EXCEPTION 'Permission insuffisante pour modifier les couleurs de l''organisation';
  END IF;

  UPDATE public.companies SET
    couleur_principale = COALESCE(_couleur_principale, couleur_principale),
    couleur_secondaire = COALESCE(_couleur_secondaire, couleur_secondaire),
    couleur_accent = COALESCE(_couleur_accent, couleur_accent),
    couleur_fond = COALESCE(_couleur_fond, couleur_fond),
    couleur_sidebar = COALESCE(_couleur_sidebar, couleur_sidebar),
    couleur_carte = COALESCE(_couleur_carte, couleur_carte),
    updated_at = now()
  WHERE id = _company_id;

  RETURN true;
END;
$function$;

-- 5. Individual grants: never to oneself, never outside the organisation
CREATE POLICY "No self or cross-company grants on insert" ON public.entity_permissions
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (
    user_id <> auth.uid()
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = entity_permissions.user_id AND p.company_id = public.my_company_id())
  );

CREATE POLICY "No self or cross-company grants on update" ON public.entity_permissions
  AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (user_id <> auth.uid())
  WITH CHECK (
    user_id <> auth.uid()
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = entity_permissions.user_id AND p.company_id = public.my_company_id())
  );

-- 6. Members: nobody changes the activation or linking of their own record
CREATE OR REPLACE FUNCTION public.prevent_member_self_activation()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR public.is_super_admin() THEN
    RETURN NEW;
  END IF;
  IF (OLD.user_id = auth.uid() OR NEW.user_id = auth.uid())
     AND (NEW.is_active IS DISTINCT FROM OLD.is_active OR NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
    RAISE EXCEPTION 'Vous ne pouvez pas modifier l''activation ou le rattachement de votre propre fiche membre. Demandez à un autre gestionnaire.';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.prevent_member_self_activation() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER prevent_member_self_activation_trg
  BEFORE UPDATE OF is_active, user_id ON public.members
  FOR EACH ROW EXECUTE FUNCTION public.prevent_member_self_activation();

-- 7. Resolutions: the outcome is set by a president, not by whoever records it
ALTER TABLE public.decisions ALTER COLUMN statut SET DEFAULT 'en_attente';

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
REVOKE EXECUTE ON FUNCTION public.enforce_decision_outcome() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER enforce_decision_outcome_trg
  BEFORE INSERT OR UPDATE ON public.decisions
  FOR EACH ROW EXECUTE FUNCTION public.enforce_decision_outcome();

-- 8. API keys: a key never carries more rights than its creator
CREATE OR REPLACE FUNCTION public.enforce_api_key_scopes()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT (NEW.scopes <@ ARRAY['read', 'write', 'admin']::text[]) OR COALESCE(array_length(NEW.scopes, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Permissions de clé invalides';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.scopes IS NOT DISTINCT FROM OLD.scopes THEN
    RETURN NEW;
  END IF;
  IF auth.uid() IS NULL AND COALESCE(auth.role(), '') = 'service_role' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.created_by := auth.uid();
  END IF;
  IF public.has_role(auth.uid(), 'admin') OR public.is_super_admin() THEN
    RETURN NEW;
  END IF;
  IF 'admin' = ANY(NEW.scopes) THEN
    RAISE EXCEPTION 'Seul un administrateur de l''organisation peut créer une clé à accès complet.';
  END IF;
  IF 'write' = ANY(NEW.scopes) AND NOT COALESCE(
       public.user_has_permission(auth.uid(), 'modifier_session')
       AND public.user_has_permission(auth.uid(), 'creer_decisions')
       AND public.user_has_permission(auth.uid(), 'gerer_membres')
       AND public.user_has_permission(auth.uid(), 'gerer_utilisateurs'), false) THEN
    RAISE EXCEPTION 'Vos droits ne permettent pas de créer une clé en écriture.';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.enforce_api_key_scopes() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER enforce_api_key_scopes_trg
  BEFORE INSERT OR UPDATE OF scopes ON public.api_keys
  FOR EACH ROW EXECUTE FUNCTION public.enforce_api_key_scopes();