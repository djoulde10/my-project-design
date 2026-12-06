-- 1. No self role change -------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_profile_privilege_escalation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

  -- A role is always granted by someone else, so nobody can award themselves new rights.
  IF NEW.role_id IS DISTINCT FROM OLD.role_id
     AND NOT _is_super
     AND auth.uid() IS NOT NULL
     AND OLD.id = auth.uid() THEN
    RAISE EXCEPTION 'Vous ne pouvez pas modifier votre propre rôle. Demandez à un autre gestionnaire des utilisateurs.';
  END IF;

  IF NEW.statut IS DISTINCT FROM OLD.statut AND NOT _is_super AND auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.user_roles ur WHERE ur.user_id = OLD.id
      AND ur.role IN ('super_admin','super_admin_readonly','admin_support','admin_billing','admin_security')
  ) THEN
    RAISE EXCEPTION 'Seul un super administrateur peut modifier le statut d''un compte d''administration de la plateforme.';
  END IF;

  RETURN NEW;
END;
$function$;

-- 2. Approval requests: independent review -------------------------------
CREATE OR REPLACE FUNCTION public.enforce_approval_review()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL AND COALESCE(auth.role(), '') = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.status := 'pending';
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

REVOKE EXECUTE ON FUNCTION public.enforce_approval_review() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS enforce_approval_review_trg ON public.approval_requests;
CREATE TRIGGER enforce_approval_review_trg
  BEFORE INSERT OR UPDATE ON public.approval_requests
  FOR EACH ROW EXECUTE FUNCTION public.enforce_approval_review();

DROP POLICY IF EXISTS "Authorized users can update approval_requests" ON public.approval_requests;
CREATE POLICY "Authorized users can update approval_requests"
  ON public.approval_requests FOR UPDATE TO authenticated
  USING (company_id = public.my_company_id()
         AND public.user_has_permission(auth.uid(), 'valider_pv')
         AND requested_by <> auth.uid())
  WITH CHECK (company_id = public.my_company_id()
         AND public.user_has_permission(auth.uid(), 'valider_pv')
         AND requested_by <> auth.uid());

-- 3. Keys of a suspended organisation are refused -------------------------
CREATE OR REPLACE FUNCTION public.validate_api_key(_key_hash text)
 RETURNS TABLE(company_id uuid, scopes text[], key_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT ak.company_id, ak.scopes, ak.id
  FROM public.api_keys ak
  JOIN public.companies c ON c.id = ak.company_id
  WHERE ak.key_hash = _key_hash
    AND ak.is_active = true
    AND ak.revoked_at IS NULL
    AND (ak.expires_at IS NULL OR ak.expires_at > now())
    AND COALESCE(c.statut, 'actif') = 'actif'
$function$;

-- 4. A key never reads more than its creator may ---------------------------
CREATE OR REPLACE FUNCTION public.enforce_api_key_scopes()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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