-- =============================================================================
-- PRIYATAM EDITS — USER MANAGEMENT, PROFILE FIELDS, AVATARS, BLOCKING & AUDIT
-- Migration: 20261224150000_user_management_profiles_and_blocking.sql
-- Project ref: fsigcsdmaerpvyqyszwx
-- =============================================================================
-- Additive, non-destructive upgrade:
-- 1. Extends public.profiles with mobile_number, country_code, date_of_birth,
--    avatar_path, account_status ('active'|'blocked'|'deleted'), block/delete
--    metadata, updated_at, safe indexes, and column-locking UPDATE trigger.
-- 2. Updates public.handle_new_user() + adds auth.users email-sync trigger.
-- 3. Creates private Storage bucket `avatars` with per-user & admin RLS.
-- 4. Enforces `account_status = 'active'` via AS RESTRICTIVE DB/Storage RLS
--    and updated private.is_admin() + private.is_active_user().
-- 5. Creates private.admin_audit_logs + admin-gated read RPC.
-- Preserves all bookings, Cashfree & historical Razorpay rows & FKs intact.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Extend public.profiles safely
-- -----------------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS country_code text NOT NULL DEFAULT '+91',
  ADD COLUMN IF NOT EXISTS mobile_number text,
  ADD COLUMN IF NOT EXISTS date_of_birth date,
  ADD COLUMN IF NOT EXISTS avatar_path text,
  ADD COLUMN IF NOT EXISTS account_status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS blocked_at timestamptz,
  ADD COLUMN IF NOT EXISTS blocked_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS block_reason text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS deletion_reason text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass AND conname = 'profiles_country_code_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_country_code_check
      CHECK (country_code ~ '^\+[1-9][0-9]{0,3}$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass AND conname = 'profiles_mobile_number_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_mobile_number_check
      CHECK (mobile_number IS NULL OR mobile_number ~ '^[0-9]{7,15}$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass AND conname = 'profiles_dob_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_dob_check
      CHECK (date_of_birth IS NULL OR (date_of_birth <= CURRENT_DATE AND date_of_birth >= DATE '1900-01-01'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass AND conname = 'profiles_avatar_path_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_avatar_path_check
      CHECK (avatar_path IS NULL OR avatar_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]+$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass AND conname = 'profiles_account_status_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_account_status_check
      CHECK (account_status IN ('active', 'blocked', 'deleted'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass AND conname = 'profiles_block_reason_len_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_block_reason_len_check
      CHECK (char_length(block_reason) <= 500);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass AND conname = 'profiles_deletion_reason_len_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_deletion_reason_len_check
      CHECK (char_length(deletion_reason) <= 500);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS profiles_status_created_idx
  ON public.profiles (account_status, created_at DESC);

CREATE INDEX IF NOT EXISTS profiles_mobile_idx
  ON public.profiles (mobile_number)
  WHERE mobile_number IS NOT NULL;

DROP TRIGGER IF EXISTS profiles_touch_updated_at ON public.profiles;
CREATE TRIGGER profiles_touch_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION private.touch_updated_at();

-- -----------------------------------------------------------------------------
-- 2. Account status helpers (preserve existing signature & search_path='')
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = (SELECT auth.uid())
      AND role = 'admin'
      AND account_status = 'active'
  );
$function$;

REVOKE ALL ON FUNCTION private.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_admin() TO authenticated;

CREATE OR REPLACE FUNCTION private.is_active_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = (SELECT auth.uid())
      AND account_status = 'active'
  );
$function$;

REVOKE ALL ON FUNCTION private.is_active_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_active_user() TO authenticated;

-- -----------------------------------------------------------------------------
-- 3. Profile integrity trigger (`session_user` guard, locks role/status/email)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.enforce_profile_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  caller_uid uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF session_user IN ('postgres', 'service_role', 'supabase_admin')
       OR (SELECT (auth.jwt() ->> 'role')) = 'service_role'
       OR private.is_admin() THEN
      caller_uid := auth.uid();
      -- Prevent direct admin self-demotion/self-block via browser RPC.
      IF (SELECT (auth.jwt() ->> 'role')) IS DISTINCT FROM 'service_role'
         AND caller_uid IS NOT NULL
         AND NEW.id = caller_uid
         AND (NEW.account_status IS DISTINCT FROM OLD.account_status OR NEW.role IS DISTINCT FROM OLD.role) THEN
        RAISE EXCEPTION 'Administrators cannot alter their own role or account status here.'
          USING ERRCODE = '42501';
      END IF;
      NEW.block_reason := COALESCE(NEW.block_reason, '');
      NEW.deletion_reason := COALESCE(NEW.deletion_reason, '');
      NEW.updated_at := now();
      RETURN NEW;
    END IF;

    IF OLD.account_status <> 'active' THEN
      RAISE EXCEPTION 'Restricted accounts cannot update profile settings.'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.role IS DISTINCT FROM OLD.role
       OR NEW.email IS DISTINCT FROM OLD.email
       OR NEW.account_status IS DISTINCT FROM OLD.account_status
       OR NEW.blocked_at IS DISTINCT FROM OLD.blocked_at
       OR NEW.blocked_by IS DISTINCT FROM OLD.blocked_by
       OR NEW.block_reason IS DISTINCT FROM OLD.block_reason
       OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
       OR NEW.deleted_by IS DISTINCT FROM OLD.deleted_by
       OR NEW.deletion_reason IS DISTINCT FROM OLD.deletion_reason
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Users cannot alter role, email, or account status directly.'
        USING ERRCODE = '42501';
    END IF;

    NEW.full_name := btrim(COALESCE(NEW.full_name, ''));
    IF char_length(NEW.full_name) < 2 OR char_length(NEW.full_name) > 120 THEN
      RAISE EXCEPTION 'Full name must be between 2 and 120 characters.'
        USING ERRCODE = '22023';
    END IF;

    NEW.country_code := COALESCE(NULLIF(btrim(NEW.country_code), ''), '+91');
    IF NEW.country_code !~ '^\+[1-9][0-9]{0,3}$' THEN
      RAISE EXCEPTION 'Invalid country code.'
        USING ERRCODE = '22023';
    END IF;

    IF NEW.mobile_number IS NOT NULL THEN
      NEW.mobile_number := NULLIF(regexp_replace(NEW.mobile_number, '[^0-9]', '', 'g'), '');
      IF NEW.mobile_number IS NOT NULL AND NEW.mobile_number !~ '^[0-9]{7,15}$' THEN
        RAISE EXCEPTION 'Mobile number must be 7 to 15 digits.'
          USING ERRCODE = '22023';
      END IF;
    END IF;

    IF NEW.date_of_birth IS NOT NULL AND (NEW.date_of_birth > CURRENT_DATE OR NEW.date_of_birth < DATE '1900-01-01') THEN
      RAISE EXCEPTION 'Date of birth cannot be in the future.'
        USING ERRCODE = '22023';
    END IF;

    IF NEW.avatar_path IS NOT NULL THEN
      NEW.avatar_path := NULLIF(btrim(NEW.avatar_path), '');
      IF NEW.avatar_path IS NOT NULL AND (
        split_part(NEW.avatar_path, '/', 1) <> NEW.id::text
        OR NEW.avatar_path !~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]+$'
      ) THEN
        RAISE EXCEPTION 'Invalid profile avatar path.'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.enforce_profile_integrity()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS profiles_enforce_integrity ON public.profiles;
CREATE TRIGGER profiles_enforce_integrity
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION private.enforce_profile_integrity();

-- Grant UPDATE on profiles safely (strictly guarded by RLS + enforce_profile_integrity trigger).
GRANT UPDATE ON TABLE public.profiles TO authenticated;

DROP POLICY IF EXISTS profiles_update_own_active ON public.profiles;
CREATE POLICY profiles_update_own_active
  ON public.profiles FOR UPDATE TO authenticated
  USING ((SELECT auth.uid()) = id AND account_status = 'active')
  WITH CHECK ((SELECT auth.uid()) = id AND account_status = 'active');

DROP POLICY IF EXISTS profiles_update_admin ON public.profiles;
CREATE POLICY profiles_update_admin
  ON public.profiles FOR UPDATE TO authenticated
  USING ((SELECT private.is_admin()))
  WITH CHECK ((SELECT private.is_admin()));

-- -----------------------------------------------------------------------------
-- 4. Update handle_new_user() + sync confirmed email changes from auth.users
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_name text;
  v_cc text;
  v_mobile text;
  v_dob_raw text;
  v_dob date;
BEGIN
  v_name := NULLIF(btrim(COALESCE(NEW.raw_user_meta_data ->> 'full_name', '')), '');
  v_cc := COALESCE(NULLIF(btrim(COALESCE(NEW.raw_user_meta_data ->> 'country_code', '')), ''), '+91');
  IF v_cc !~ '^\+[1-9][0-9]{0,3}$' THEN
    v_cc := '+91';
  END IF;

  v_mobile := NULLIF(regexp_replace(COALESCE(NEW.raw_user_meta_data ->> 'mobile_number', ''), '[^0-9]', '', 'g'), '');
  IF v_mobile IS NOT NULL AND v_mobile !~ '^[0-9]{7,15}$' THEN
    v_mobile := NULL;
  END IF;

  v_dob := NULL;
  v_dob_raw := NULLIF(btrim(COALESCE(NEW.raw_user_meta_data ->> 'date_of_birth', '')), '');
  IF v_dob_raw ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
    BEGIN
      v_dob := v_dob_raw::date;
      IF v_dob > CURRENT_DATE OR v_dob < DATE '1900-01-01' THEN
        v_dob := NULL;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_dob := NULL;
    END;
  END IF;

  INSERT INTO public.profiles (id, full_name, email, country_code, mobile_number, date_of_birth, role, account_status)
  VALUES (
    NEW.id,
    v_name,
    NEW.email,
    v_cc,
    v_mobile,
    v_dob,
    'customer',
    'active'
  );

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.sync_profile_email_from_auth()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF OLD.email IS DISTINCT FROM NEW.email AND NEW.email IS NOT NULL THEN
    UPDATE public.profiles
    SET email = NEW.email,
        updated_at = now()
    WHERE id = NEW.id
      AND account_status <> 'deleted';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.sync_profile_email_from_auth()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_email_updated ON auth.users;
CREATE TRIGGER on_auth_user_email_updated
  AFTER UPDATE OF email ON auth.users
  FOR EACH ROW
  WHEN (OLD.email IS DISTINCT FROM NEW.email)
  EXECUTE FUNCTION public.sync_profile_email_from_auth();

-- -----------------------------------------------------------------------------
-- 5. Private Storage bucket `avatars` & policies
-- -----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'avatars',
  'avatars',
  false,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 5242880,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS avatars_owner_insert ON storage.objects;
CREATE POLICY avatars_owner_insert
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'avatars'
    AND split_part(name, '/', 1) = (SELECT auth.uid())::text
    AND char_length(btrim(split_part(name, '/', 2))) > 0
    AND (SELECT private.is_active_user())
  );

DROP POLICY IF EXISTS avatars_owner_update ON storage.objects;
CREATE POLICY avatars_owner_update
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'avatars'
    AND split_part(name, '/', 1) = (SELECT auth.uid())::text
    AND (SELECT private.is_active_user())
  )
  WITH CHECK (
    bucket_id = 'avatars'
    AND split_part(name, '/', 1) = (SELECT auth.uid())::text
    AND (SELECT private.is_active_user())
  );

DROP POLICY IF EXISTS avatars_owner_or_admin_delete ON storage.objects;
CREATE POLICY avatars_owner_or_admin_delete
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (
      (split_part(name, '/', 1) = (SELECT auth.uid())::text AND (SELECT private.is_active_user()))
      OR (SELECT private.is_admin())
    )
  );

DROP POLICY IF EXISTS avatars_owner_or_admin_select ON storage.objects;
CREATE POLICY avatars_owner_or_admin_select
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (
      split_part(name, '/', 1) = (SELECT auth.uid())::text
      OR (SELECT private.is_admin())
    )
  );

-- -----------------------------------------------------------------------------
-- 6. AS RESTRICTIVE policies enforcing account blocking across protected tables
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS bookings_require_active_insert ON public.bookings;
CREATE POLICY bookings_require_active_insert
  ON public.bookings AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.is_active_user()));

DROP POLICY IF EXISTS bookings_require_active_update ON public.bookings;
CREATE POLICY bookings_require_active_update
  ON public.bookings AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT private.is_active_user()))
  WITH CHECK ((SELECT private.is_active_user()));

DROP POLICY IF EXISTS service_requests_require_active_insert ON public.service_requests;
CREATE POLICY service_requests_require_active_insert
  ON public.service_requests AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.is_active_user()));

DROP POLICY IF EXISTS revision_requests_require_active_insert ON public.revision_requests;
CREATE POLICY revision_requests_require_active_insert
  ON public.revision_requests AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.is_active_user()));

DROP POLICY IF EXISTS booking_messages_require_active_insert ON public.booking_messages;
CREATE POLICY booking_messages_require_active_insert
  ON public.booking_messages AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.is_active_user()));

DROP POLICY IF EXISTS project_messages_require_active_insert ON public.project_messages;
CREATE POLICY project_messages_require_active_insert
  ON public.project_messages AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.is_active_user()));

DROP POLICY IF EXISTS projects_require_active_access ON public.projects;
CREATE POLICY projects_require_active_access
  ON public.projects AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT private.is_active_user()))
  WITH CHECK ((SELECT private.is_active_user()));

DROP POLICY IF EXISTS client_feedback_require_active_insert ON public.client_feedback;
CREATE POLICY client_feedback_require_active_insert
  ON public.client_feedback AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.is_active_user()));

DROP POLICY IF EXISTS payment_requests_require_active_update ON public.payment_requests;
CREATE POLICY payment_requests_require_active_update
  ON public.payment_requests AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT private.is_active_user()))
  WITH CHECK ((SELECT private.is_active_user()));

DROP POLICY IF EXISTS storage_require_active_user ON storage.objects;
CREATE POLICY storage_require_active_user
  ON storage.objects AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT private.is_active_user()))
  WITH CHECK ((SELECT private.is_active_user()));

-- -----------------------------------------------------------------------------
-- 7. Immutable Admin Audit Log & Admin-only Read RPC
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS private.admin_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid NOT NULL,
  target_user_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('block_user', 'unblock_user', 'delete_user', 'anonymize_deleted_user')),
  reason text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 500),
  target_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(target_snapshot) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS admin_audit_logs_created_idx
  ON private.admin_audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS admin_audit_logs_target_idx
  ON private.admin_audit_logs (target_user_id, created_at DESC);

ALTER TABLE private.admin_audit_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.admin_audit_logs FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_admin_audit_logs(p_limit integer DEFAULT 50)
RETURNS TABLE (
  id uuid,
  admin_id uuid,
  target_user_id uuid,
  action text,
  reason text,
  target_snapshot jsonb,
  created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_limit integer;
BEGIN
  IF NOT private.is_admin() THEN
    RAISE EXCEPTION 'Administrator access required.'
      USING ERRCODE = '42501';
  END IF;

  v_limit := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);
  RETURN QUERY
  SELECT l.id, l.admin_id, l.target_user_id, l.action, l.reason, l.target_snapshot, l.created_at
  FROM private.admin_audit_logs l
  ORDER BY l.created_at DESC
  LIMIT v_limit;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_admin_audit_logs(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_audit_logs(integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.record_admin_audit_log(
  p_admin_id uuid,
  p_target_user_id uuid,
  p_action text,
  p_reason text DEFAULT '',
  p_target_snapshot jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF session_user NOT IN ('postgres', 'service_role', 'supabase_admin')
     AND (SELECT (auth.jwt() ->> 'role')) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role privileges required.'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO private.admin_audit_logs (admin_id, target_user_id, action, reason, target_snapshot)
  VALUES (
    p_admin_id,
    p_target_user_id,
    p_action,
    left(COALESCE(p_reason, ''), 500),
    CASE WHEN jsonb_typeof(p_target_snapshot) = 'object' THEN p_target_snapshot ELSE '{}'::jsonb END
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.record_admin_audit_log(uuid, uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_admin_audit_log(uuid, uuid, text, text, jsonb) TO service_role;

COMMIT;
