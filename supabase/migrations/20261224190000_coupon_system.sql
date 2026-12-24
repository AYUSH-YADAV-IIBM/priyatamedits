-- =============================================================================
-- PRIYATAM EDITS — PUBLIC & PRIVATE COUPON SYSTEM WITH SERVER-SIDE VALIDATION
-- Migration: 20261224190000_coupon_system.sql
-- Project ref: fsigcsdmaerpvyqyszwx
-- =============================================================================
-- Additive, Cashfree & Razorpay safe upgrade:
-- 1. Creates public.coupons, public.coupon_assignments, public.coupon_redemptions
--    with strict RLS (public.coupons & coupon_assignments are Admin-only;
--    customers only see their own redemptions and validate coupons server-side).
-- 2. Adds non-destructive coupon audit & original-amount columns on
--    payment_requests, booking_payments, and bookings while preserving all rows.
-- 3. Extends private.enforce_payment_request_integrity() so customers cannot
--    tamper with coupon or discounted pricing columns directly.
-- 4. Provides advisory-locked server RPCs (validate_or_reserve_coupon,
--    confirm_coupon_redemption, release_coupon_redemption) granted strictly to
--    service_role.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Coupons Table
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.coupons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (
    code = upper(btrim(code))
    AND code ~ '^[A-Z0-9_-]{3,40}$'
  ),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 120),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 500),
  visibility text NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'private')),
  discount_type text NOT NULL CHECK (discount_type IN ('percentage', 'fixed')),
  discount_percent numeric(5,2) CHECK (discount_percent IS NULL OR (discount_percent > 0 AND discount_percent <= 100)),
  discount_amount_paise integer CHECK (discount_amount_paise IS NULL OR discount_amount_paise >= 100),
  max_discount_paise integer CHECK (max_discount_paise IS NULL OR max_discount_paise >= 100),
  min_order_paise integer NOT NULL DEFAULT 0 CHECK (min_order_paise >= 0),
  starts_at timestamptz,
  expires_at timestamptz,
  max_total_uses integer CHECK (max_total_uses IS NULL OR max_total_uses >= 1),
  max_uses_per_customer integer NOT NULL DEFAULT 1 CHECK (max_uses_per_customer >= 1),
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT coupons_discount_shape_check CHECK (
    (discount_type = 'percentage' AND discount_percent IS NOT NULL AND discount_amount_paise IS NULL)
    OR (discount_type = 'fixed' AND discount_amount_paise IS NOT NULL AND discount_percent IS NULL)
  ),
  CONSTRAINT coupons_date_range_check CHECK (
    expires_at IS NULL OR starts_at IS NULL OR expires_at > starts_at
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS coupons_code_upper_uidx
  ON public.coupons (upper(btrim(code)));

CREATE INDEX IF NOT EXISTS coupons_active_visibility_idx
  ON public.coupons (is_active, visibility, expires_at);

CREATE OR REPLACE FUNCTION private.normalize_coupon_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  NEW.code := upper(btrim(COALESCE(NEW.code, '')));
  NEW.title := btrim(COALESCE(NEW.title, ''));
  NEW.description := btrim(COALESCE(NEW.description, ''));
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.normalize_coupon_fields()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS coupons_normalize_trigger ON public.coupons;
CREATE TRIGGER coupons_normalize_trigger
  BEFORE INSERT OR UPDATE ON public.coupons
  FOR EACH ROW EXECUTE FUNCTION private.normalize_coupon_fields();

ALTER TABLE public.coupons ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.coupons FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.coupons TO authenticated, service_role;

DROP POLICY IF EXISTS coupons_admin_all ON public.coupons;
CREATE POLICY coupons_admin_all
  ON public.coupons FOR ALL TO authenticated
  USING ((SELECT private.is_admin()))
  WITH CHECK ((SELECT private.is_admin()));

-- -----------------------------------------------------------------------------
-- 2. Private Coupon Assignments (Selected Clients or Specific Emails)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.coupon_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id uuid NOT NULL REFERENCES public.coupons(id) ON DELETE CASCADE,
  client_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  target_email text CHECK (
    target_email IS NULL
    OR (
      char_length(btrim(target_email)) BETWEEN 3 AND 254
      AND target_email ~* '^[^\s@]+@[^\s@]+\.[^\s@]+$'
    )
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT coupon_assignments_target_check CHECK (
    client_id IS NOT NULL OR target_email IS NOT NULL
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS coupon_assignments_client_uidx
  ON public.coupon_assignments (coupon_id, client_id)
  WHERE client_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS coupon_assignments_email_uidx
  ON public.coupon_assignments (coupon_id, lower(btrim(target_email)))
  WHERE target_email IS NOT NULL;

CREATE INDEX IF NOT EXISTS coupon_assignments_coupon_idx
  ON public.coupon_assignments (coupon_id);

CREATE OR REPLACE FUNCTION private.normalize_coupon_assignment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF NEW.target_email IS NOT NULL THEN
    NEW.target_email := NULLIF(lower(btrim(NEW.target_email)), '');
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.normalize_coupon_assignment()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS coupon_assignments_normalize_trigger ON public.coupon_assignments;
CREATE TRIGGER coupon_assignments_normalize_trigger
  BEFORE INSERT OR UPDATE ON public.coupon_assignments
  FOR EACH ROW EXECUTE FUNCTION private.normalize_coupon_assignment();

ALTER TABLE public.coupon_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.coupon_assignments FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.coupon_assignments TO authenticated, service_role;

DROP POLICY IF EXISTS coupon_assignments_admin_all ON public.coupon_assignments;
CREATE POLICY coupon_assignments_admin_all
  ON public.coupon_assignments FOR ALL TO authenticated
  USING ((SELECT private.is_admin()))
  WITH CHECK ((SELECT private.is_admin()));

-- -----------------------------------------------------------------------------
-- 3. Coupon Redemptions Audit & Reservation Table
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.coupon_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id uuid NOT NULL REFERENCES public.coupons(id) ON DELETE RESTRICT,
  client_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  client_email text NOT NULL,
  booking_id uuid NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  payment_request_id uuid NOT NULL REFERENCES public.payment_requests(id) ON DELETE CASCADE,
  booking_payment_id uuid REFERENCES public.booking_payments(id) ON DELETE SET NULL,
  gateway_order_id text,
  original_payable_paise integer NOT NULL CHECK (original_payable_paise >= 100),
  discount_paise integer NOT NULL CHECK (discount_paise > 0),
  final_payable_paise integer NOT NULL CHECK (final_payable_paise >= 100),
  status text NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'applied', 'released', 'refunded')),
  reserved_expires_at timestamptz,
  applied_at timestamptz,
  released_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT coupon_redemptions_math_check CHECK (
    final_payable_paise = original_payable_paise - discount_paise
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS coupon_redemptions_order_uidx
  ON public.coupon_redemptions (gateway_order_id)
  WHERE gateway_order_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS coupon_redemptions_applied_pr_uidx
  ON public.coupon_redemptions (payment_request_id)
  WHERE status = 'applied';

CREATE INDEX IF NOT EXISTS coupon_redemptions_coupon_status_idx
  ON public.coupon_redemptions (coupon_id, status, reserved_expires_at);

CREATE INDEX IF NOT EXISTS coupon_redemptions_client_idx
  ON public.coupon_redemptions (client_id, created_at DESC);

DROP TRIGGER IF EXISTS coupon_redemptions_touch_updated_at ON public.coupon_redemptions;
CREATE TRIGGER coupon_redemptions_touch_updated_at
  BEFORE UPDATE ON public.coupon_redemptions
  FOR EACH ROW EXECUTE FUNCTION private.touch_updated_at();

ALTER TABLE public.coupon_redemptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.coupon_redemptions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.coupon_redemptions TO authenticated, service_role;
GRANT INSERT, UPDATE, DELETE ON TABLE public.coupon_redemptions TO service_role;

DROP POLICY IF EXISTS coupon_redemptions_select_own ON public.coupon_redemptions;
CREATE POLICY coupon_redemptions_select_own
  ON public.coupon_redemptions FOR SELECT TO authenticated
  USING (client_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));

DROP POLICY IF EXISTS coupon_redemptions_require_active_access ON public.coupon_redemptions;
CREATE POLICY coupon_redemptions_require_active_access
  ON public.coupon_redemptions AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT private.is_active_user()));

-- -----------------------------------------------------------------------------
-- 4. Additive Coupon Columns on Bookings, Payment Requests & Booking Payments
-- -----------------------------------------------------------------------------
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS coupon_discount_paise integer NOT NULL DEFAULT 0 CHECK (coupon_discount_paise >= 0);

ALTER TABLE public.payment_requests
  ADD COLUMN IF NOT EXISTS original_total_project_paise integer CHECK (original_total_project_paise IS NULL OR original_total_project_paise >= 100),
  ADD COLUMN IF NOT EXISTS original_payable_amount_paise integer CHECK (original_payable_amount_paise IS NULL OR original_payable_amount_paise >= 100),
  ADD COLUMN IF NOT EXISTS coupon_id uuid REFERENCES public.coupons(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS coupon_code text,
  ADD COLUMN IF NOT EXISTS discount_paise integer NOT NULL DEFAULT 0 CHECK (discount_paise >= 0);

UPDATE public.payment_requests
SET
  original_total_project_paise = COALESCE(original_total_project_paise, total_project_paise),
  original_payable_amount_paise = COALESCE(original_payable_amount_paise, payable_amount_paise)
WHERE original_total_project_paise IS NULL
   OR original_payable_amount_paise IS NULL;

ALTER TABLE public.booking_payments
  ADD COLUMN IF NOT EXISTS original_amount_paise integer CHECK (original_amount_paise IS NULL OR original_amount_paise >= 100),
  ADD COLUMN IF NOT EXISTS coupon_id uuid REFERENCES public.coupons(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS coupon_code text,
  ADD COLUMN IF NOT EXISTS discount_paise integer NOT NULL DEFAULT 0 CHECK (discount_paise >= 0);

UPDATE public.booking_payments
SET original_amount_paise = COALESCE(original_amount_paise, amount_paise)
WHERE original_amount_paise IS NULL;

-- Lock new coupon/original pricing columns against direct customer tampering
CREATE OR REPLACE FUNCTION private.enforce_payment_request_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  b_client uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT client_id INTO b_client FROM public.bookings WHERE id = NEW.booking_id;
    IF b_client IS NULL OR b_client IS DISTINCT FROM NEW.client_id THEN
      RAISE EXCEPTION 'Payment request client does not match booking owner.'
        USING ERRCODE = '22023';
    END IF;
    NEW.original_total_project_paise := COALESCE(NEW.original_total_project_paise, NEW.total_project_paise);
    NEW.original_payable_amount_paise := COALESCE(NEW.original_payable_amount_paise, NEW.payable_amount_paise);
    NEW.discount_paise := COALESCE(NEW.discount_paise, 0);
    NEW.instructions := COALESCE(NEW.instructions, '');
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF session_user IN ('postgres', 'service_role', 'supabase_admin')
       OR (SELECT (auth.jwt() ->> 'role')) = 'service_role'
       OR private.is_admin() THEN
      NEW.instructions := COALESCE(NEW.instructions, '');
      NEW.updated_at := now();
      RETURN NEW;
    END IF;

    -- Selected customer may ONLY update client_decision ('accepted' or 'rejected') before expiration.
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.request_code IS DISTINCT FROM OLD.request_code
       OR NEW.booking_id IS DISTINCT FROM OLD.booking_id
       OR NEW.client_id IS DISTINCT FROM OLD.client_id
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.total_project_paise IS DISTINCT FROM OLD.total_project_paise
       OR NEW.original_total_project_paise IS DISTINCT FROM OLD.original_total_project_paise
       OR NEW.payment_type IS DISTINCT FROM OLD.payment_type
       OR NEW.advance_percentage IS DISTINCT FROM OLD.advance_percentage
       OR NEW.payable_amount_paise IS DISTINCT FROM OLD.payable_amount_paise
       OR NEW.original_payable_amount_paise IS DISTINCT FROM OLD.original_payable_amount_paise
       OR NEW.remaining_balance_paise IS DISTINCT FROM OLD.remaining_balance_paise
       OR NEW.coupon_id IS DISTINCT FROM OLD.coupon_id
       OR NEW.coupon_code IS DISTINCT FROM OLD.coupon_code
       OR NEW.discount_paise IS DISTINCT FROM OLD.discount_paise
       OR NEW.currency IS DISTINCT FROM OLD.currency
       OR NEW.instructions IS DISTINCT FROM OLD.instructions
       OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
       OR NEW.email_status IS DISTINCT FROM OLD.email_status
       OR NEW.email_sent_at IS DISTINCT FROM OLD.email_sent_at
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Clients cannot alter quotation pricing, coupon fields, or terms.'
        USING ERRCODE = '42501';
    END IF;

    IF OLD.status NOT IN ('sent', 'accepted', 'failed') OR OLD.expires_at <= now() THEN
      RAISE EXCEPTION 'This quotation can no longer be updated.'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.client_decision NOT IN ('accepted', 'rejected') THEN
      RAISE EXCEPTION 'Invalid quotation decision.'
        USING ERRCODE = '22023';
    END IF;

    NEW.status := CASE WHEN NEW.client_decision = 'rejected' THEN 'rejected' ELSE 'accepted' END;
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.enforce_payment_request_integrity()
  FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 5. Advisory-Locked Server Coupon Validation, Reservation & Confirmation RPCs
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.validate_or_reserve_coupon(
  p_coupon_code text,
  p_client_id uuid,
  p_client_email text,
  p_payment_request_id uuid,
  p_booking_id uuid,
  p_original_payable_paise integer,
  p_gateway_order_id text DEFAULT NULL,
  p_reserve boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_code text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_coupon_code, '')));
  v_email text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_client_email, '')));
  v_coupon public.coupons%ROWTYPE;
  v_assigned boolean := false;
  v_total_used integer := 0;
  v_customer_used integer := 0;
  v_raw_discount integer := 0;
  v_discount integer := 0;
  v_final_payable integer := 0;
  v_redemption_id uuid;
BEGIN
  IF session_user NOT IN ('postgres', 'service_role', 'supabase_admin')
     AND (SELECT (auth.jwt() ->> 'role')) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Server role required for coupon validation.'
      USING ERRCODE = '42501';
  END IF;

  IF v_code = '' OR p_original_payable_paise IS NULL OR p_original_payable_paise < 100 THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'error', 'Invalid coupon or quotation amount.');
  END IF;

  SELECT *
  INTO v_coupon
  FROM public.coupons
  WHERE pg_catalog.upper(pg_catalog.btrim(code)) = v_code
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'error', 'Coupon code not found.');
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('coupon:' || v_coupon.id::text, 0)
  );

  IF NOT v_coupon.is_active THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'error', 'This coupon is currently inactive.');
  END IF;

  IF v_coupon.starts_at IS NOT NULL AND pg_catalog.now() < v_coupon.starts_at THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'error', 'This coupon is not active yet.');
  END IF;

  IF v_coupon.expires_at IS NOT NULL AND pg_catalog.now() > v_coupon.expires_at THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'error', 'This coupon has expired.');
  END IF;

  IF v_coupon.visibility = 'private' THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.coupon_assignments AS a
      WHERE a.coupon_id = v_coupon.id
        AND (
          (p_client_id IS NOT NULL AND a.client_id = p_client_id)
          OR (v_email <> '' AND a.target_email IS NOT NULL AND pg_catalog.lower(pg_catalog.btrim(a.target_email)) = v_email)
        )
    ) INTO v_assigned;

    IF NOT v_assigned THEN
      RETURN pg_catalog.jsonb_build_object('ok', false, 'error', 'This private coupon is not assigned to your account.');
    END IF;
  END IF;

  IF p_original_payable_paise < v_coupon.min_order_paise THEN
    RETURN pg_catalog.jsonb_build_object(
      'ok', false,
      'error', 'Minimum payable amount of INR ' || pg_catalog.round((v_coupon.min_order_paise::numeric / 100.0), 2)::text || ' required for this coupon.'
    );
  END IF;

  -- Clean up expired unpaid reservations first
  UPDATE public.coupon_redemptions
  SET status = 'released',
      released_at = pg_catalog.now(),
      updated_at = pg_catalog.now()
  WHERE coupon_id = v_coupon.id
    AND status = 'reserved'
    AND reserved_expires_at IS NOT NULL
    AND reserved_expires_at < pg_catalog.now();

  -- If reserving for a fresh checkout attempt on this payment_request, release any older unused reservation on this PR
  IF COALESCE(p_reserve, false) AND p_payment_request_id IS NOT NULL THEN
    UPDATE public.coupon_redemptions
    SET status = 'released',
        released_at = pg_catalog.now(),
        updated_at = pg_catalog.now()
    WHERE payment_request_id = p_payment_request_id
      AND status = 'reserved'
      AND (p_gateway_order_id IS NULL OR gateway_order_id IS DISTINCT FROM p_gateway_order_id);
  END IF;

  -- Count applied + active unexpired reservations (excluding replaced reservation on same PR during preview)
  SELECT pg_catalog.count(*)::integer
  INTO v_total_used
  FROM public.coupon_redemptions
  WHERE coupon_id = v_coupon.id
    AND (
      status = 'applied'
      OR (
        status = 'reserved'
        AND (reserved_expires_at IS NULL OR reserved_expires_at >= pg_catalog.now())
        AND (p_payment_request_id IS NULL OR payment_request_id <> p_payment_request_id)
      )
    );

  IF v_coupon.max_total_uses IS NOT NULL AND v_total_used >= v_coupon.max_total_uses THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'error', 'This coupon has reached its maximum total redemptions.');
  END IF;

  SELECT pg_catalog.count(*)::integer
  INTO v_customer_used
  FROM public.coupon_redemptions
  WHERE coupon_id = v_coupon.id
    AND (
      client_id = p_client_id
      OR (v_email <> '' AND pg_catalog.lower(pg_catalog.btrim(client_email)) = v_email)
    )
    AND (
      status = 'applied'
      OR (
        status = 'reserved'
        AND (reserved_expires_at IS NULL OR reserved_expires_at >= pg_catalog.now())
        AND (p_payment_request_id IS NULL OR payment_request_id <> p_payment_request_id)
      )
    );

  IF v_customer_used >= v_coupon.max_uses_per_customer THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'error', 'You have already used this coupon up to its per-customer limit.');
  END IF;

  IF v_coupon.discount_type = 'percentage' THEN
    v_raw_discount := pg_catalog.round((p_original_payable_paise::numeric * v_coupon.discount_percent) / 100.0)::integer;
    IF v_coupon.max_discount_paise IS NOT NULL THEN
      v_raw_discount := LEAST(v_raw_discount, v_coupon.max_discount_paise);
    END IF;
  ELSE
    v_raw_discount := v_coupon.discount_amount_paise;
    IF v_coupon.max_discount_paise IS NOT NULL THEN
      v_raw_discount := LEAST(v_raw_discount, v_coupon.max_discount_paise);
    END IF;
  END IF;

  -- Cashfree minimum order payable is 100 paise (INR 1.00)
  v_discount := GREATEST(0, LEAST(v_raw_discount, p_original_payable_paise - 100));
  IF v_discount <= 0 THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'error', 'Coupon discount cannot reduce payable balance below INR 1.00.');
  END IF;

  v_final_payable := p_original_payable_paise - v_discount;

  IF COALESCE(p_reserve, false) THEN
    IF p_client_id IS NULL OR p_payment_request_id IS NULL OR p_booking_id IS NULL OR NULLIF(pg_catalog.btrim(COALESCE(p_gateway_order_id, '')), '') IS NULL THEN
      RAISE EXCEPTION 'Missing order reservation metadata.'
        USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.coupon_redemptions (
      coupon_id,
      client_id,
      client_email,
      booking_id,
      payment_request_id,
      gateway_order_id,
      original_payable_paise,
      discount_paise,
      final_payable_paise,
      status,
      reserved_expires_at
    )
    VALUES (
      v_coupon.id,
      p_client_id,
      COALESCE(NULLIF(v_email, ''), 'unknown@priyatamedits.in'),
      p_booking_id,
      p_payment_request_id,
      pg_catalog.btrim(p_gateway_order_id),
      p_original_payable_paise,
      v_discount,
      v_final_payable,
      'reserved',
      pg_catalog.now() + interval '25 minutes'
    )
    RETURNING id INTO v_redemption_id;
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'coupon_id', v_coupon.id,
    'coupon_code', v_coupon.code,
    'title', v_coupon.title,
    'visibility', v_coupon.visibility,
    'discount_type', v_coupon.discount_type,
    'discount_percent', v_coupon.discount_percent,
    'original_payable_paise', p_original_payable_paise,
    'discount_paise', v_discount,
    'final_payable_paise', v_final_payable,
    'redemption_id', v_redemption_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.validate_or_reserve_coupon(text, uuid, text, uuid, uuid, integer, text, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.validate_or_reserve_coupon(text, uuid, text, uuid, uuid, integer, text, boolean)
  TO service_role;

CREATE OR REPLACE FUNCTION public.confirm_coupon_redemption(
  p_gateway_order_id text,
  p_booking_payment_id uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order_id text := pg_catalog.btrim(COALESCE(p_gateway_order_id, ''));
  v_row public.coupon_redemptions%ROWTYPE;
BEGIN
  IF session_user NOT IN ('postgres', 'service_role', 'supabase_admin')
     AND (SELECT (auth.jwt() ->> 'role')) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Server role required.'
      USING ERRCODE = '42501';
  END IF;

  IF v_order_id = '' THEN
    RETURN false;
  END IF;

  SELECT *
  INTO v_row
  FROM public.coupon_redemptions
  WHERE gateway_order_id = v_order_id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  -- Serialize confirmation on payment_request_id to prevent duplicate applied redemptions.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('coupon_pr:' || v_row.payment_request_id::text, 0)
  );

  SELECT *
  INTO v_row
  FROM public.coupon_redemptions
  WHERE id = v_row.id
  FOR UPDATE;

  IF NOT FOUND OR v_row.status NOT IN ('reserved', 'released', 'applied') THEN
    RETURN false;
  END IF;

  -- Do not mark a second order applied if another order on the same quotation already succeeded.
  IF v_row.status <> 'applied' AND EXISTS (
    SELECT 1
    FROM public.coupon_redemptions AS existing_applied
    WHERE existing_applied.payment_request_id = v_row.payment_request_id
      AND existing_applied.status = 'applied'
      AND existing_applied.gateway_order_id IS DISTINCT FROM v_order_id
  ) THEN
    RETURN false;
  END IF;

  UPDATE public.coupon_redemptions
  SET status = 'applied',
      booking_payment_id = COALESCE(booking_payment_id, p_booking_payment_id),
      applied_at = COALESCE(applied_at, pg_catalog.now()),
      reserved_expires_at = NULL,
      released_at = NULL,
      updated_at = pg_catalog.now()
  WHERE id = v_row.id;

  RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION public.confirm_coupon_redemption(text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_coupon_redemption(text, uuid)
  TO service_role;

CREATE OR REPLACE FUNCTION public.release_coupon_redemption(
  p_gateway_order_id text,
  p_next_status text DEFAULT 'released'
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order_id text := pg_catalog.btrim(COALESCE(p_gateway_order_id, ''));
  v_status text := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_next_status, '')), ''), 'released');
BEGIN
  IF session_user NOT IN ('postgres', 'service_role', 'supabase_admin')
     AND (SELECT (auth.jwt() ->> 'role')) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Server role required.'
      USING ERRCODE = '42501';
  END IF;

  IF v_order_id = '' OR v_status NOT IN ('released', 'refunded') THEN
    RETURN false;
  END IF;

  UPDATE public.coupon_redemptions
  SET status = v_status,
      released_at = COALESCE(released_at, pg_catalog.now()),
      reserved_expires_at = NULL,
      updated_at = pg_catalog.now()
  WHERE gateway_order_id = v_order_id
    AND (
      (v_status = 'released' AND status = 'reserved')
      OR (v_status = 'refunded' AND status IN ('reserved', 'applied'))
    );

  RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION public.release_coupon_redemption(text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_coupon_redemption(text, text)
  TO service_role;

COMMIT;
