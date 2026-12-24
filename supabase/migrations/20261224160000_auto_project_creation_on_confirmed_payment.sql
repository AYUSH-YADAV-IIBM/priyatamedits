-- =============================================================================
-- PRIYATAM EDITS — AUTOMATIC IDEMPOTENT PROJECT CREATION ON CONFIRMED PAYMENT
-- Migration: 20261224160000_auto_project_creation_on_confirmed_payment.sql
-- Project ref: fsigcsdmaerpvyqyszwx
-- =============================================================================
-- Fixes workflow gap:
-- 1. Links public.projects back to source_booking_id, source_payment_request_id,
--    and service_type with a partial unique index preventing duplicate projects.
-- 2. Adds private.sync_project_for_paid_booking() + public.ensure_project_for_paid_booking()
--    (service_role / admin guarded, advisory-locked, idempotent) + trigger so
--    confirmed Cashfree payments (verify-payment & webhook retries) automatically
--    create or promote a client project ONLY once payment is server-confirmed.
-- 3. Backfills existing confirmed-paid bookings (e.g. PE-261218-10DBD1) without
--    duplicating projects or altering historical Razorpay/Cashfree records.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Extend public.projects with booking/payment linkage & service_type
-- -----------------------------------------------------------------------------
ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS source_booking_id uuid REFERENCES public.bookings(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS source_payment_request_id uuid REFERENCES public.payment_requests(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS service_type text;

-- Guarantee at most 1 project per booking (webhook + verify-payment race safe).
CREATE UNIQUE INDEX IF NOT EXISTS projects_unique_source_booking_idx
  ON public.projects (source_booking_id)
  WHERE source_booking_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS projects_source_payment_request_idx
  ON public.projects (source_payment_request_id)
  WHERE source_payment_request_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 2. Advisory-locked idempotent project creation / sync for confirmed payments
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.sync_project_for_paid_booking(
  p_booking_id uuid,
  p_payment_request_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_booking public.bookings%ROWTYPE;
  v_project_id uuid;
  v_pr_id uuid;
  v_proj_status text;
  v_proj_progress smallint;
  v_title text;
  v_desc text;
BEGIN
  IF p_booking_id IS NULL THEN
    RETURN NULL;
  END IF;

  -- Serialize concurrent verify-payment + webhook executions per booking_id.
  PERFORM pg_advisory_xact_lock(hashtext('booking_project:' || p_booking_id::text));

  SELECT * INTO v_booking
  FROM public.bookings
  WHERE id = p_booking_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  -- Strictly require verified confirmed payment before auto-creating a project.
  -- Merely accepting a quotation without payment MUST NOT create a paid project.
  IF COALESCE(v_booking.amount_paid_paise, 0) <= 0
     OR v_booking.payment_status NOT IN ('paid', 'partial_paid', 'partially_refunded') THEN
    RETURN v_booking.project_id;
  END IF;

  -- Resolve latest paid payment_request_id for audit linkage if not explicitly passed.
  v_pr_id := p_payment_request_id;
  IF v_pr_id IS NULL THEN
    SELECT id INTO v_pr_id
    FROM public.payment_requests
    WHERE booking_id = v_booking.id
      AND status = 'paid'
    ORDER BY updated_at DESC NULLS LAST, created_at DESC
    LIMIT 1;
  END IF;

  -- Locate existing linked project across any valid link before inserting.
  v_project_id := v_booking.project_id;

  IF v_project_id IS NULL THEN
    SELECT id INTO v_project_id
    FROM public.projects
    WHERE source_booking_id = v_booking.id
    LIMIT 1;
  END IF;

  IF v_project_id IS NULL AND v_booking.service_request_id IS NOT NULL THEN
    SELECT project_id INTO v_project_id
    FROM public.service_requests
    WHERE id = v_booking.service_request_id
      AND project_id IS NOT NULL
    LIMIT 1;

    IF v_project_id IS NULL THEN
      SELECT id INTO v_project_id
      FROM public.projects
      WHERE source_service_request_id = v_booking.service_request_id
      LIMIT 1;
    END IF;
  END IF;

  v_proj_status := CASE v_booking.order_status
    WHEN 'completed' THEN 'completed'
    WHEN 'review' THEN 'review'
    WHEN 'revision_requested' THEN 'review'
    WHEN 'cancelled' THEN 'on_hold'
    WHEN 'refunded' THEN 'on_hold'
    ELSE 'in_progress'
  END;

  v_proj_progress := CASE v_booking.order_status
    WHEN 'completed' THEN 100
    WHEN 'review' THEN 85
    WHEN 'revision_requested' THEN 75
    ELSE 10
  END;

  IF v_project_id IS NULL THEN
    v_title := COALESCE(
      NULLIF(left(btrim(COALESCE(v_booking.project_title, '')), 160), ''),
      NULLIF(left(btrim(COALESCE(v_booking.service_type, '')), 160), ''),
      'Editing Project'
    );
    v_desc := COALESCE(v_booking.project_description, '');

    INSERT INTO public.projects (
      client_id,
      title,
      description,
      service_type,
      status,
      progress,
      due_date,
      source_service_request_id,
      source_booking_id,
      source_payment_request_id
    )
    VALUES (
      v_booking.client_id,
      v_title,
      v_desc,
      v_booking.service_type,
      v_proj_status,
      v_proj_progress,
      COALESCE(v_booking.expected_delivery_date, v_booking.preferred_deadline),
      v_booking.service_request_id,
      v_booking.id,
      v_pr_id
    )
    ON CONFLICT (source_booking_id) WHERE source_booking_id IS NOT NULL
    DO NOTHING
    RETURNING id INTO v_project_id;

    IF v_project_id IS NULL THEN
      SELECT id INTO v_project_id
      FROM public.projects
      WHERE source_booking_id = v_booking.id
      LIMIT 1;
    END IF;
  ELSE
    -- Link existing project (e.g. from portal service_request) & activate if still 'planned'.
    UPDATE public.projects
    SET
      source_booking_id = COALESCE(source_booking_id, v_booking.id),
      source_payment_request_id = COALESCE(source_payment_request_id, v_pr_id),
      source_service_request_id = COALESCE(source_service_request_id, v_booking.service_request_id),
      service_type = COALESCE(NULLIF(btrim(service_type), ''), v_booking.service_type),
      status = CASE WHEN status = 'planned' THEN 'in_progress' ELSE status END,
      due_date = COALESCE(due_date, v_booking.expected_delivery_date, v_booking.preferred_deadline)
    WHERE id = v_project_id;
  END IF;

  -- Link booking -> project idempotently.
  IF v_project_id IS NOT NULL AND v_booking.project_id IS DISTINCT FROM v_project_id THEN
    UPDATE public.bookings
    SET project_id = v_project_id
    WHERE id = v_booking.id
      AND project_id IS NULL;
  END IF;

  -- Link service_request -> project idempotently and advance status from pending/accepted to in_progress.
  IF v_project_id IS NOT NULL AND v_booking.service_request_id IS NOT NULL THEN
    UPDATE public.service_requests
    SET
      project_id = COALESCE(project_id, v_project_id),
      status = CASE WHEN status IN ('pending', 'accepted') THEN 'in_progress' ELSE status END
    WHERE id = v_booking.service_request_id;
  END IF;

  RETURN v_project_id;
END;
$function$;

REVOKE ALL ON FUNCTION private.sync_project_for_paid_booking(uuid, uuid)
  FROM PUBLIC, anon, authenticated;

-- Service-role / admin RPC callable cleanly from Edge Functions.
CREATE OR REPLACE FUNCTION public.ensure_project_for_paid_booking(
  p_booking_id uuid,
  p_payment_request_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF session_user NOT IN ('postgres', 'service_role', 'supabase_admin')
     AND (SELECT (auth.jwt() ->> 'role')) IS DISTINCT FROM 'service_role'
     AND NOT private.is_admin() THEN
    RAISE EXCEPTION 'Only server processes or studio administrators can synchronize paid projects.'
      USING ERRCODE = '42501';
  END IF;

  RETURN private.sync_project_for_paid_booking(p_booking_id, p_payment_request_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.ensure_project_for_paid_booking(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_project_for_paid_booking(uuid, uuid)
  TO service_role;

-- Safety-net trigger: whenever any booking becomes confirmed paid with project_id IS NULL,
-- ensure the project exists and is linked automatically. Non-recursive because project_id IS NULL
-- only fires once.
CREATE OR REPLACE FUNCTION private.trg_bookings_after_paid_project()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  PERFORM private.sync_project_for_paid_booking(NEW.id, NULL);
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.trg_bookings_after_paid_project()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS bookings_after_paid_ensure_project ON public.bookings;
CREATE TRIGGER bookings_after_paid_ensure_project
  AFTER INSERT OR UPDATE OF amount_paid_paise, payment_status ON public.bookings
  FOR EACH ROW
  WHEN (
    NEW.project_id IS NULL
    AND NEW.amount_paid_paise > 0
    AND NEW.payment_status IN ('paid', 'partial_paid', 'partially_refunded')
  )
  EXECUTE FUNCTION private.trg_bookings_after_paid_project();

-- -----------------------------------------------------------------------------
-- 3. Backfill service_type on existing projects + confirmed-paid bookings
-- -----------------------------------------------------------------------------
UPDATE public.projects AS p
SET service_type = COALESCE(
  NULLIF(btrim(p.service_type), ''),
  (SELECT sr.service_type FROM public.service_requests AS sr WHERE sr.id = p.source_service_request_id LIMIT 1),
  (SELECT b.service_type FROM public.bookings AS b WHERE b.project_id = p.id LIMIT 1),
  'Custom Editing'
)
WHERE p.service_type IS NULL OR btrim(p.service_type) = '';

DO $backfill_paid$
DECLARE
  rec record;
BEGIN
  FOR rec IN
    SELECT id
    FROM public.bookings
    WHERE amount_paid_paise > 0
      AND payment_status IN ('paid', 'partial_paid', 'partially_refunded')
      AND project_id IS NULL
    ORDER BY created_at ASC
  LOOP
    PERFORM private.sync_project_for_paid_booking(rec.id, NULL);
  END LOOP;
END;
$backfill_paid$;

COMMIT;
