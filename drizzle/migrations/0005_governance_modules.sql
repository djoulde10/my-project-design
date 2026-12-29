-- ===== Document full-text content =====
CREATE TABLE public.document_contents (
  document_id uuid PRIMARY KEY REFERENCES public.documents(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'indexed',
  content_text text NOT NULL DEFAULT '',
  page_count integer,
  used_ocr boolean NOT NULL DEFAULT false,
  indexed_at timestamptz NOT NULL DEFAULT now(),
  search_vector tsvector GENERATED ALWAYS AS (to_tsvector('french'::regconfig, left(content_text, 400000))) STORED
);
CREATE INDEX document_contents_search_idx ON public.document_contents USING gin (search_vector);
CREATE INDEX document_contents_company_idx ON public.document_contents (company_id);
GRANT SELECT ON public.document_contents TO authenticated;
GRANT ALL ON public.document_contents TO service_role;
ALTER TABLE public.document_contents ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Readers of a document read its text" ON public.document_contents
  FOR SELECT TO authenticated
  USING (company_id = (select public.my_company_id())
         AND EXISTS (SELECT 1 FROM public.documents d WHERE d.id = document_contents.document_id));

CREATE OR REPLACE FUNCTION public.search_documents(_query text, _limit integer DEFAULT 20)
RETURNS TABLE(id uuid, name text, category text, session_id uuid, session_title text, created_at timestamptz, snippet text, in_content boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public
AS $$
  WITH q AS (SELECT websearch_to_tsquery('french'::regconfig, left(coalesce(_query, ''), 200)) AS tsq)
  SELECT d.id, d.name, d.category, d.session_id, s.title, d.created_at,
         CASE WHEN c.search_vector @@ q.tsq
              THEN ts_headline('french'::regconfig, left(c.content_text, 200000), q.tsq,
                               'StartSel=[[, StopSel=]], MaxWords=28, MinWords=12, MaxFragments=2, FragmentDelimiter= … ')
              ELSE NULL END,
         coalesce(c.search_vector @@ q.tsq, false)
  FROM public.documents d
  CROSS JOIN q
  LEFT JOIN public.document_contents c ON c.document_id = d.id
  LEFT JOIN public.sessions s ON s.id = d.session_id
  WHERE numnode(q.tsq) > 0
    AND (c.search_vector @@ q.tsq OR to_tsvector('french'::regconfig, d.name) @@ q.tsq)
  ORDER BY coalesce(ts_rank(c.search_vector, q.tsq), 0) DESC, d.created_at DESC, d.id
  LIMIT least(greatest(coalesce(_limit, 20), 1), 50);
$$;
REVOKE EXECUTE ON FUNCTION public.search_documents(text, integer) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.search_documents(text, integer) TO authenticated, service_role;

-- ===== Proxy rules =====
CREATE OR REPLACE FUNCTION public.enforce_proxy_rules()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  -- A member who attends votes in person: the proxy falls.
  IF NEW.is_present IS TRUE THEN
    NEW.proxy_member_id := NULL;
  END IF;
  IF NEW.proxy_member_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.proxy_member_id IS NOT DISTINCT FROM OLD.proxy_member_id
     AND NEW.session_id = OLD.session_id AND NEW.member_id = OLD.member_id THEN
    RETURN NEW;
  END IF;
  IF NEW.proxy_member_id = NEW.member_id THEN
    RAISE EXCEPTION 'Un membre ne peut pas se donner procuration à lui-même.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.session_attendees a
                 WHERE a.session_id = NEW.session_id AND a.member_id = NEW.proxy_member_id) THEN
    RAISE EXCEPTION 'Le mandataire doit figurer parmi les participants de la séance.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.session_attendees a
             WHERE a.session_id = NEW.session_id AND a.member_id = NEW.proxy_member_id AND a.proxy_member_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Ce membre a lui-même donné procuration : il ne peut pas en recevoir.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.session_attendees a
             WHERE a.session_id = NEW.session_id AND a.proxy_member_id = NEW.member_id AND a.id <> NEW.id) THEN
    RAISE EXCEPTION 'Ce membre porte déjà une procuration : il ne peut pas donner la sienne.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.session_attendees a
             WHERE a.session_id = NEW.session_id AND a.proxy_member_id = NEW.proxy_member_id AND a.id <> NEW.id) THEN
    RAISE EXCEPTION 'Ce mandataire porte déjà une procuration pour cette séance (une seule par membre).';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER enforce_proxy_rules_trg BEFORE INSERT OR UPDATE ON public.session_attendees
  FOR EACH ROW EXECUTE FUNCTION public.enforce_proxy_rules();
CREATE INDEX IF NOT EXISTS session_attendees_session_idx ON public.session_attendees (session_id);

-- ===== Session reminders log =====
CREATE TABLE public.session_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.sessions(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  kind text NOT NULL,
  email text NOT NULL,
  status text NOT NULL DEFAULT 'sent',
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, member_id, kind)
);
CREATE INDEX session_reminders_member_idx ON public.session_reminders (member_id);
GRANT SELECT ON public.session_reminders TO authenticated;
GRANT ALL ON public.session_reminders TO service_role;
ALTER TABLE public.session_reminders ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Session managers read reminders" ON public.session_reminders
  FOR SELECT TO authenticated
  USING ((select public.user_has_permission((select auth.uid()), 'modifier_session'))
         AND session_id IN (SELECT s.id FROM public.sessions s WHERE s.company_id = (select public.my_company_id())));

-- ===== Fiscal year closure =====
CREATE TABLE public.fiscal_year_closures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  year integer NOT NULL CHECK (year BETWEEN 1990 AND 2200),
  notes text,
  closed_by uuid,
  closed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, year)
);
GRANT SELECT, INSERT, DELETE ON public.fiscal_year_closures TO authenticated;
GRANT ALL ON public.fiscal_year_closures TO service_role;
ALTER TABLE public.fiscal_year_closures ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Company reads closures" ON public.fiscal_year_closures
  FOR SELECT TO authenticated USING (company_id = (select public.my_company_id()));
CREATE POLICY "Validators close a year" ON public.fiscal_year_closures
  FOR INSERT TO authenticated
  WITH CHECK (company_id = (select public.my_company_id())
              AND ((select public.has_role((select auth.uid()), 'admin'))
                   OR (select public.user_has_permission((select auth.uid()), 'valider_pv'))));
CREATE POLICY "Validators reopen a year" ON public.fiscal_year_closures
  FOR DELETE TO authenticated
  USING (company_id = (select public.my_company_id())
         AND ((select public.has_role((select auth.uid()), 'admin'))
              OR (select public.user_has_permission((select auth.uid()), 'valider_pv'))));

CREATE OR REPLACE FUNCTION public.stamp_fiscal_year_closure()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    NEW.closed_by := auth.uid();
    NEW.closed_at := now();
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER stamp_fiscal_year_closure_trg BEFORE INSERT ON public.fiscal_year_closures
  FOR EACH ROW EXECUTE FUNCTION public.stamp_fiscal_year_closure();
CREATE TRIGGER audit_fiscal_year_closures AFTER INSERT OR DELETE ON public.fiscal_year_closures
  FOR EACH ROW EXECUTE FUNCTION public.audit_trigger_func();

CREATE OR REPLACE FUNCTION public.enforce_fiscal_year_lock()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  _row jsonb;
  _company uuid;
  _date timestamptz;
  _year integer;
BEGIN
  FOR _row IN
    SELECT r FROM (VALUES (CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END),
                          (CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END)) AS v(r)
    WHERE r IS NOT NULL
  LOOP
    IF TG_TABLE_NAME = 'sessions' THEN
      _company := (_row->>'company_id')::uuid;
      _date := (_row->>'session_date')::timestamptz;
    ELSE
      SELECT s.company_id, s.session_date INTO _company, _date
      FROM public.sessions s WHERE s.id = (_row->>'session_id')::uuid;
    END IF;
    IF _company IS NOT NULL AND _date IS NOT NULL THEN
      _year := extract(year FROM _date AT TIME ZONE 'UTC')::integer;
      IF EXISTS (SELECT 1 FROM public.fiscal_year_closures c WHERE c.company_id = _company AND c.year = _year) THEN
        RAISE EXCEPTION 'L''exercice % est clôturé : ses séances, ordres du jour, procès-verbaux et résolutions ne peuvent plus être modifiés.', _year;
      END IF;
    END IF;
  END LOOP;
  RETURN COALESCE(NEW, OLD);
END;
$$;
CREATE TRIGGER fiscal_year_lock_sessions BEFORE INSERT OR UPDATE OR DELETE ON public.sessions
  FOR EACH ROW EXECUTE FUNCTION public.enforce_fiscal_year_lock();
CREATE TRIGGER fiscal_year_lock_agenda_items BEFORE INSERT OR UPDATE OR DELETE ON public.agenda_items
  FOR EACH ROW EXECUTE FUNCTION public.enforce_fiscal_year_lock();
CREATE TRIGGER fiscal_year_lock_minutes BEFORE INSERT OR UPDATE OR DELETE ON public.minutes
  FOR EACH ROW EXECUTE FUNCTION public.enforce_fiscal_year_lock();
CREATE TRIGGER fiscal_year_lock_decisions BEFORE INSERT OR UPDATE OR DELETE ON public.decisions
  FOR EACH ROW EXECUTE FUNCTION public.enforce_fiscal_year_lock();

REVOKE EXECUTE ON FUNCTION public.enforce_proxy_rules(), public.stamp_fiscal_year_closure(), public.enforce_fiscal_year_lock() FROM public, anon, authenticated;