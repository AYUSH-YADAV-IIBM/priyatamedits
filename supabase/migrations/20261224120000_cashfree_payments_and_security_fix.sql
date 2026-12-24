-- =============================================================================
-- PRIYATAM EDITS — CASHFREE PRODUCTION PG SCHEMA + SECURITY DEFINER GUARD FIX
-- Migration: 20261224120000_cashfree_payments_and_security_fix.sql
-- Project ref: fsigcsdmaerpvyqyszwx
-- =============================================================================
-- 1. Backward-compatible gateway columns on public.booking_payments:
--    Preserves existing razorpay_order_id / razorpay_payment_id / razorpay_refund_id
--    columns and any historical data while adding gateway-agnostic Cashfree fields.
-- 2. Security Fix (Phase 6):
--    Repairs caller-identity guard (`current_user` -> `session_user`) in all four
--    SECURITY DEFINER integrity trigger functions in `private` schema so
--    customer tampering restrictions are actively enforced.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- PART A: Gateway-agnostic / Cashfree columns on public.booking_payments
-- -----------------------------------------------------------------------------
ALTER TABLE public.booking_payments
  ADD COLUMN IF NOT EXISTS payment_gateway text,
  ADD COLUMN IF NOT EXISTS gateway_order_id text,
  ADD COLUMN IF NOT EXISTS gateway_payment_id text,
  ADD COLUMN IF NOT EXISTS gateway_refund_id text,
  ADD COLUMN IF NOT EXISTS payment_session_id text;

-- Tag pre-existing historical rows accurately without misclassifying manual/unknown records as Cashfree.
-- Historical `method` values remain untouched. Only future INSERTs receive the DEFAULT 'cashfree'.
UPDATE public.booking_payments
SET
  payment_gateway = CASE
    WHEN razorpay_order_id IS NOT NULL
      OR razorpay_payment_id IS NOT NULL
      OR razorpay_refund_id IS NOT NULL
      THEN 'razorpay'
    WHEN lower(btrim(COALESCE(method, ''))) IN ('manual', 'offline', 'cash', 'bank_transfer', 'neft', 'imps', 'rtgs')
      THEN 'manual'
    ELSE 'legacy_unknown'
  END,
  gateway_order_id = COALESCE(gateway_order_id, razorpay_order_id),
  gateway_payment_id = COALESCE(gateway_payment_id, razorpay_payment_id),
  gateway_refund_id = COALESCE(gateway_refund_id, razorpay_refund_id)
WHERE payment_gateway IS NULL
   OR (gateway_order_id IS NULL AND razorpay_order_id IS NOT NULL)
   OR (gateway_payment_id IS NULL AND razorpay_payment_id IS NOT NULL)
   OR (gateway_refund_id IS NULL AND razorpay_refund_id IS NOT NULL);

ALTER TABLE public.booking_payments
  ALTER COLUMN payment_gateway SET DEFAULT 'cashfree',
  ALTER COLUMN payment_gateway SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.booking_payments'::regclass
      AND conname = 'booking_payments_gateway_check'
  ) THEN
    ALTER TABLE public.booking_payments
      ADD CONSTRAINT booking_payments_gateway_check
      CHECK (payment_gateway IN ('cashfree', 'razorpay', 'manual', 'legacy_unknown'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS booking_payments_gateway_order_uidx
  ON public.booking_payments (gateway_order_id)
  WHERE gateway_order_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS booking_payments_gateway_payment_uidx
  ON public.booking_payments (gateway_payment_id)
  WHERE gateway_payment_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS booking_payments_gateway_refund_uidx
  ON public.booking_payments (gateway_refund_id)
  WHERE gateway_refund_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS booking_payments_gateway_idx
  ON public.booking_payments (payment_gateway, created_at DESC);

-- Re-assert strict least-privilege grants (clients can only SELECT their own rows via RLS).
REVOKE ALL ON TABLE public.booking_payments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.booking_payments TO authenticated;

-- -----------------------------------------------------------------------------
-- PART B: Repair caller-identity guards (`current_user` -> `session_user`)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.enforce_booking_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT (
      session_user IN ('postgres', 'service_role', 'supabase_admin')
      OR (SELECT (auth.jwt() ->> 'role')) = 'service_role'
      OR private.is_admin()
    ) THEN
      NEW.total_quoted_paise := NULL;
      NEW.amount_paid_paise := 0;
      NEW.payment_status := 'quote_pending';
      NEW.order_status := 'quote_requested';
      NEW.expected_delivery_date := NULL;
      NEW.service_request_id := NULL;
      NEW.project_id := NULL;
    END IF;
    NEW.special_instructions := COALESCE(NEW.special_instructions, '');
    NEW.whatsapp_number := COALESCE(NEW.whatsapp_number, '');
    NEW.currency := 'INR';
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF session_user IN ('postgres', 'service_role', 'supabase_admin')
       OR (SELECT (auth.jwt() ->> 'role')) = 'service_role'
       OR private.is_admin() THEN
      NEW.updated_at := now();
      RETURN NEW;
    END IF;

    -- Customers can never set or modify quoted prices, paid balances, creation time, delivery dates, or linked portal entities.
    IF NEW.client_id IS DISTINCT FROM OLD.client_id
       OR NEW.booking_code IS DISTINCT FROM OLD.booking_code
       OR NEW.service_request_id IS DISTINCT FROM OLD.service_request_id
       OR NEW.project_id IS DISTINCT FROM OLD.project_id
       OR NEW.total_quoted_paise IS DISTINCT FROM OLD.total_quoted_paise
       OR NEW.amount_paid_paise IS DISTINCT FROM OLD.amount_paid_paise
       OR NEW.currency IS DISTINCT FROM OLD.currency
       OR NEW.payment_status IS DISTINCT FROM OLD.payment_status
       OR NEW.expected_delivery_date IS DISTINCT FROM OLD.expected_delivery_date
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Clients cannot alter pricing, payment status, or delivery dates.'
        USING ERRCODE = '42501';
    END IF;

    -- Lock project brief fields after quotation issuance or payment; allow only reference-file additions and allowed status transitions.
    IF OLD.total_quoted_paise IS NOT NULL
       OR OLD.amount_paid_paise > 0
       OR OLD.payment_status <> 'quote_pending'
       OR OLD.order_status <> 'quote_requested' THEN
      IF NEW.client_name IS DISTINCT FROM OLD.client_name
         OR NEW.client_email IS DISTINCT FROM OLD.client_email
         OR NEW.whatsapp_number IS DISTINCT FROM OLD.whatsapp_number
         OR NEW.service_type IS DISTINCT FROM OLD.service_type
         OR NEW.project_title IS DISTINCT FROM OLD.project_title
         OR NEW.project_description IS DISTINCT FROM OLD.project_description
         OR NEW.preferred_deadline IS DISTINCT FROM OLD.preferred_deadline
         OR NEW.special_instructions IS DISTINCT FROM OLD.special_instructions THEN
        RAISE EXCEPTION 'Project brief fields cannot be modified after quotation issuance or payment.'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    -- Reference files may only be preserved or appended to by customers, never truncated.
    IF NEW.reference_files IS DISTINCT FROM OLD.reference_files THEN
      IF jsonb_typeof(NEW.reference_files) <> 'array'
         OR jsonb_array_length(NEW.reference_files) < jsonb_array_length(OLD.reference_files) THEN
        RAISE EXCEPTION 'Existing reference files cannot be removed after booking submission.'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    IF NEW.order_status IS DISTINCT FROM OLD.order_status THEN
      IF NOT (
        (OLD.order_status = 'review' AND NEW.order_status = 'revision_requested')
        OR (OLD.order_status IN ('quote_requested', 'pending_payment') AND NEW.order_status = 'cancelled')
      ) THEN
        RAISE EXCEPTION 'Unsupported client order status transition.'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.enforce_booking_integrity()
  FROM PUBLIC, anon, authenticated;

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
       OR NEW.payment_type IS DISTINCT FROM OLD.payment_type
       OR NEW.advance_percentage IS DISTINCT FROM OLD.advance_percentage
       OR NEW.payable_amount_paise IS DISTINCT FROM OLD.payable_amount_paise
       OR NEW.remaining_balance_paise IS DISTINCT FROM OLD.remaining_balance_paise
       OR NEW.currency IS DISTINCT FROM OLD.currency
       OR NEW.instructions IS DISTINCT FROM OLD.instructions
       OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
       OR NEW.email_status IS DISTINCT FROM OLD.email_status
       OR NEW.email_sent_at IS DISTINCT FROM OLD.email_sent_at
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Clients cannot alter quotation pricing or terms.'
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

CREATE OR REPLACE FUNCTION private.enforce_client_feedback_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  caller_id uuid;
  normalized_msg text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT (
      session_user IN ('postgres', 'service_role', 'supabase_admin')
      OR (SELECT (auth.jwt() ->> 'role')) = 'service_role'
      OR private.is_admin()
    ) THEN
      caller_id := auth.uid();
      IF caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required to submit feedback.'
          USING ERRCODE = '42501';
      END IF;
      NEW.customer_id := caller_id;
    END IF;

    -- Rate-limit rapid back-to-back submissions from the same customer (60 seconds).
    IF EXISTS (
      SELECT 1 FROM public.client_feedback
      WHERE customer_id = NEW.customer_id
        AND created_at > now() - interval '60 seconds'
    ) THEN
      RAISE EXCEPTION 'Please wait a moment before submitting another review.'
        USING ERRCODE = 'P0001';
    END IF;

    normalized_msg := lower(regexp_replace(btrim(COALESCE(NEW.message, '')), '\s+', ' ', 'g'));
    NEW.display_name := btrim(COALESCE(NEW.display_name, ''));
    NEW.message := btrim(COALESCE(NEW.message, ''));
    NEW.message_hash := encode(
      pg_catalog.sha256(convert_to(NEW.customer_id::text || '|' || normalized_msg, 'UTF8')),
      'hex'
    );
    NEW.status := 'pending';
    NEW.moderation_note := '';
    NEW.moderated_by := NULL;
    NEW.moderated_at := NULL;
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NOT (
      session_user IN ('postgres', 'service_role', 'supabase_admin')
      OR (SELECT (auth.jwt() ->> 'role')) = 'service_role'
      OR private.is_admin()
    ) THEN
      RAISE EXCEPTION 'Only studio administrators can moderate feedback.'
        USING ERRCODE = '42501';
    END IF;

    NEW.moderation_note := COALESCE(NEW.moderation_note, '');
    IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('approved', 'rejected') THEN
      NEW.moderated_at := COALESCE(NEW.moderated_at, now());
      NEW.moderated_by := COALESCE(NEW.moderated_by, auth.uid());
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.enforce_client_feedback_integrity()
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.ensure_project_for_accepted_service_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_project_id uuid;
  v_proj_status text;
  v_actor uuid;
BEGIN
  IF NEW.status IN ('accepted', 'in_progress') AND NEW.project_id IS NULL THEN
    IF NOT (
      session_user IN ('postgres', 'service_role', 'supabase_admin')
      OR (SELECT (auth.jwt() ->> 'role')) = 'service_role'
      OR private.is_admin()
    ) THEN
      RAISE EXCEPTION 'Only studio administrators can accept requests and assign projects.'
        USING ERRCODE = '42501';
    END IF;

    SELECT id INTO v_project_id
    FROM public.projects
    WHERE source_service_request_id = NEW.id
    LIMIT 1;

    IF v_project_id IS NULL THEN
      v_proj_status := CASE WHEN NEW.status = 'in_progress' THEN 'in_progress' ELSE 'planned' END;
      v_actor := auth.uid();

      INSERT INTO public.projects (
        client_id,
        title,
        description,
        status,
        progress,
        created_by,
        source_service_request_id
      )
      VALUES (
        NEW.client_id,
        left(btrim(COALESCE(NEW.service_type, 'Editing Project')), 160),
        COALESCE(NEW.brief, ''),
        v_proj_status,
        0,
        v_actor,
        NEW.id
      )
      ON CONFLICT (source_service_request_id)
      WHERE source_service_request_id IS NOT NULL
      DO NOTHING
      RETURNING id INTO v_project_id;

      IF v_project_id IS NULL THEN
        SELECT id INTO v_project_id
        FROM public.projects
        WHERE source_service_request_id = NEW.id
        LIMIT 1;
      END IF;
    END IF;

    NEW.project_id := v_project_id;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.ensure_project_for_accepted_service_request()
  FROM PUBLIC, anon, authenticated;

COMMIT;
