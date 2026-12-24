-- =============================================================================
-- Priyatam Edits — Admin-Created Freelance Editor Accounts & Assignments
-- Migration: 20261224235000_editor_provisioning_and_assignments.sql
--
-- LOCAL DRAFT — DO NOT APPLY TO PRODUCTION WITHOUT EXPLICIT APPROVAL.
--
-- Security invariants:
--   1. Reuses public.profiles (role='editor' already permitted by profiles_role_check).
--   2. Zero plaintext passwords or hashes stored anywhere in public/private schema.
--   3. Public/customer signup CANNOT create role='editor' accounts.
--   4. Only active Admin (private.is_admin()) can create/manage editor_profiles
--      or editor_assignments (or Edge Function using service_role after admin check).
--   5. Editors can ONLY read/update safe columns on their own records.
--   6. Customers/anon have ZERO access to editor_profiles or editor_assignments.
--   7. Editors NEVER see customer private contact info, quotes, or studio revenue.
-- =============================================================================

BEGIN;

-- 1. Editor profile metadata table (1:1 extension of public.profiles; no passwords)
CREATE TABLE IF NOT EXISTS public.editor_profiles (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  specialization text NOT NULL CHECK (char_length(pg_catalog.btrim(specialization)) BETWEEN 2 AND 120),
  bio text NOT NULL DEFAULT '' CHECK (char_length(bio) <= 1000),
  portfolio_url text CHECK (portfolio_url IS NULL OR char_length(portfolio_url) <= 500),
  instagram_handle text CHECK (instagram_handle IS NULL OR char_length(instagram_handle) <= 80),
  per_video_rate_paise bigint NOT NULL DEFAULT 0 CHECK (per_video_rate_paise >= 0),
  per_project_rate_paise bigint NOT NULL DEFAULT 0 CHECK (per_project_rate_paise >= 0),
  availability_status text NOT NULL DEFAULT 'available'
    CHECK (availability_status IN ('available', 'busy', 'inactive')),
  account_status text NOT NULL DEFAULT 'active'
    CHECK (account_status IN ('active', 'inactive', 'suspended')),
  must_change_password boolean NOT NULL DEFAULT true,
  password_changed_at timestamptz,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_editor_profiles_status
  ON public.editor_profiles (account_status, availability_status);

-- 2. Helper: active verified editor role check (created after editor_profiles)
CREATE OR REPLACE FUNCTION private.is_editor()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    LEFT JOIN public.editor_profiles ep ON ep.user_id = p.id
    WHERE p.id = (SELECT auth.uid())
      AND p.role = 'editor'
      AND p.account_status = 'active'
      AND COALESCE(ep.account_status, 'active') = 'active'
  );
$$;

REVOKE ALL ON FUNCTION private.is_editor() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.is_editor() TO authenticated, service_role;

-- 3. Editor project assignments table (isolated from bookings/payments)
CREATE TABLE IF NOT EXISTS public.editor_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  editor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  assigned_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  role_label text NOT NULL DEFAULT 'Lead Editor' CHECK (char_length(role_label) BETWEEN 2 AND 80),
  brief_for_editor text NOT NULL DEFAULT '' CHECK (char_length(brief_for_editor) <= 4000),
  source_url text CHECK (source_url IS NULL OR char_length(source_url) <= 1000),
  delivery_url text CHECK (delivery_url IS NULL OR char_length(delivery_url) <= 1000),
  delivery_note text CHECK (delivery_note IS NULL OR char_length(delivery_note) <= 2000),
  revision_note text CHECK (revision_note IS NULL OR char_length(revision_note) <= 2000),
  due_date date,
  status text NOT NULL DEFAULT 'assigned'
    CHECK (status IN ('assigned', 'in_progress', 'submitted', 'revision_requested', 'approved', 'completed')),
  editor_payout_paise bigint NOT NULL DEFAULT 0 CHECK (editor_payout_paise >= 0),
  payout_status text NOT NULL DEFAULT 'pending' CHECK (payout_status IN ('pending', 'paid')),
  paid_at timestamptz,
  submitted_at timestamptz,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_editor_assignments_project_editor UNIQUE (project_id, editor_id)
);

CREATE INDEX IF NOT EXISTS idx_editor_assignments_editor
  ON public.editor_assignments (editor_id, status);
CREATE INDEX IF NOT EXISTS idx_editor_assignments_project
  ON public.editor_assignments (project_id);

-- 4. Updated-at triggers
CREATE OR REPLACE FUNCTION private.touch_editor_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_editor_profiles_touch ON public.editor_profiles;
CREATE TRIGGER trg_editor_profiles_touch
  BEFORE UPDATE ON public.editor_profiles
  FOR EACH ROW EXECUTE FUNCTION private.touch_editor_updated_at();

DROP TRIGGER IF EXISTS trg_editor_assignments_touch ON public.editor_assignments;
CREATE TRIGGER trg_editor_assignments_touch
  BEFORE UPDATE ON public.editor_assignments
  FOR EACH ROW EXECUTE FUNCTION private.touch_editor_updated_at();

-- 5. Column-level integrity guard for non-admin updates on editor_profiles
CREATE OR REPLACE FUNCTION private.guard_editor_profile_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Trusted backend roles and active admins may update all columns
  IF session_user IN ('postgres', 'supabase_admin', 'service_role')
     OR current_setting('request.jwt.claim.role', true) = 'service_role'
     OR private.is_admin() THEN
    RETURN NEW;
  END IF;

  -- Editors updating their own profile may ONLY edit safe self-fields
  IF NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.per_video_rate_paise IS DISTINCT FROM OLD.per_video_rate_paise
     OR NEW.per_project_rate_paise IS DISTINCT FROM OLD.per_project_rate_paise
     OR NEW.account_status IS DISTINCT FROM OLD.account_status
     OR NEW.must_change_password IS DISTINCT FROM OLD.must_change_password
     OR NEW.password_changed_at IS DISTINCT FROM OLD.password_changed_at
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Editors cannot modify pricing, account status, or security fields.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_editor_profile_update ON public.editor_profiles;
CREATE TRIGGER trg_guard_editor_profile_update
  BEFORE UPDATE ON public.editor_profiles
  FOR EACH ROW EXECUTE FUNCTION private.guard_editor_profile_update();

-- 6. Column-level integrity guard for non-admin updates on editor_assignments
CREATE OR REPLACE FUNCTION private.guard_editor_assignment_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF session_user IN ('postgres', 'supabase_admin', 'service_role')
     OR current_setting('request.jwt.claim.role', true) = 'service_role'
     OR private.is_admin() THEN
    RETURN NEW;
  END IF;

  -- Editors cannot alter ownership, payout, approval, revision notes, or due dates
  IF NEW.project_id IS DISTINCT FROM OLD.project_id
     OR NEW.editor_id IS DISTINCT FROM OLD.editor_id
     OR NEW.assigned_by IS DISTINCT FROM OLD.assigned_by
     OR NEW.role_label IS DISTINCT FROM OLD.role_label
     OR NEW.brief_for_editor IS DISTINCT FROM OLD.brief_for_editor
     OR NEW.source_url IS DISTINCT FROM OLD.source_url
     OR NEW.due_date IS DISTINCT FROM OLD.due_date
     OR NEW.revision_note IS DISTINCT FROM OLD.revision_note
     OR NEW.editor_payout_paise IS DISTINCT FROM OLD.editor_payout_paise
     OR NEW.payout_status IS DISTINCT FROM OLD.payout_status
     OR NEW.paid_at IS DISTINCT FROM OLD.paid_at
     OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Editors cannot modify assignment ownership, payout, or approval fields.'
      USING ERRCODE = '42501';
  END IF;

  -- Editors may only transition to assigned / in_progress / submitted
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NEW.status NOT IN ('in_progress', 'submitted') THEN
    RAISE EXCEPTION 'Only studio administrators can approve, complete, or request revisions.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.status = 'submitted' AND OLD.status IS DISTINCT FROM 'submitted' THEN
    IF NEW.delivery_url IS NULL OR pg_catalog.btrim(NEW.delivery_url) = '' THEN
      RAISE EXCEPTION 'A delivery link is required before submitting.'
        USING ERRCODE = '22023';
    END IF;
    NEW.submitted_at := now();
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_editor_assignment_update ON public.editor_assignments;
CREATE TRIGGER trg_guard_editor_assignment_update
  BEFORE UPDATE ON public.editor_assignments
  FOR EACH ROW EXECUTE FUNCTION private.guard_editor_assignment_update();

-- 7. Strict RLS Policies
ALTER TABLE public.editor_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.editor_assignments ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.editor_profiles FROM anon, authenticated;
REVOKE ALL ON public.editor_assignments FROM anon, authenticated;

GRANT SELECT, UPDATE ON public.editor_profiles TO authenticated;
GRANT INSERT, DELETE ON public.editor_profiles TO authenticated;
GRANT SELECT, UPDATE ON public.editor_assignments TO authenticated;
GRANT INSERT, DELETE ON public.editor_assignments TO authenticated;

-- editor_profiles policies
DROP POLICY IF EXISTS editor_profiles_admin_all ON public.editor_profiles;
CREATE POLICY editor_profiles_admin_all ON public.editor_profiles
  FOR ALL TO authenticated
  USING (private.is_admin())
  WITH CHECK (private.is_admin());

DROP POLICY IF EXISTS editor_profiles_self_select ON public.editor_profiles;
CREATE POLICY editor_profiles_self_select ON public.editor_profiles
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) AND private.is_active_user());

DROP POLICY IF EXISTS editor_profiles_self_update ON public.editor_profiles;
CREATE POLICY editor_profiles_self_update ON public.editor_profiles
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()) AND private.is_editor())
  WITH CHECK (user_id = (SELECT auth.uid()) AND private.is_editor());

-- editor_assignments policies
DROP POLICY IF EXISTS editor_assignments_admin_all ON public.editor_assignments;
CREATE POLICY editor_assignments_admin_all ON public.editor_assignments
  FOR ALL TO authenticated
  USING (private.is_admin())
  WITH CHECK (private.is_admin());

DROP POLICY IF EXISTS editor_assignments_self_select ON public.editor_assignments;
CREATE POLICY editor_assignments_self_select ON public.editor_assignments
  FOR SELECT TO authenticated
  USING (editor_id = (SELECT auth.uid()) AND private.is_editor());

DROP POLICY IF EXISTS editor_assignments_self_update ON public.editor_assignments;
CREATE POLICY editor_assignments_self_update ON public.editor_assignments
  FOR UPDATE TO authenticated
  USING (editor_id = (SELECT auth.uid()) AND private.is_editor())
  WITH CHECK (editor_id = (SELECT auth.uid()) AND private.is_editor());

-- 8. Safe RPC: Editor reads ONLY own assignments with non-sensitive project summary
--    (Zero customer name/email/phone/address/booking price/payment info exposed!)
CREATE OR REPLACE FUNCTION public.get_editor_my_assignments()
RETURNS TABLE (
  id uuid,
  project_id uuid,
  project_title text,
  service_type text,
  role_label text,
  brief_for_editor text,
  source_url text,
  delivery_url text,
  delivery_note text,
  revision_note text,
  due_date date,
  status text,
  editor_payout_paise bigint,
  payout_status text,
  paid_at timestamptz,
  submitted_at timestamptz,
  approved_at timestamptz,
  updated_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT private.is_editor() THEN
    RAISE EXCEPTION 'Active editor account required.' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    ea.id,
    ea.project_id,
    p.title AS project_title,
    COALESCE(p.service_type, 'Video Editing') AS service_type,
    ea.role_label,
    ea.brief_for_editor,
    ea.source_url,
    ea.delivery_url,
    ea.delivery_note,
    ea.revision_note,
    COALESCE(ea.due_date, p.due_date) AS due_date,
    ea.status,
    ea.editor_payout_paise,
    ea.payout_status,
    ea.paid_at,
    ea.submitted_at,
    ea.approved_at,
    ea.updated_at
  FROM public.editor_assignments ea
  JOIN public.projects p ON p.id = ea.project_id
  WHERE ea.editor_id = (SELECT auth.uid())
  ORDER BY ea.updated_at DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_editor_my_assignments() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_editor_my_assignments() TO authenticated;

-- 9. Safe RPC: Editor clears first-login password change flag ONLY for self
--    after supabase.auth.updateUser({ password }) succeeds.
CREATE OR REPLACE FUNCTION public.complete_editor_password_change()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL OR NOT private.is_editor() THEN
    RAISE EXCEPTION 'Active editor account required.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.editor_profiles
  SET must_change_password = false,
      password_changed_at = now(),
      updated_at = now()
  WHERE user_id = v_uid;

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_editor_password_change() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_editor_password_change() TO authenticated;

COMMIT;
