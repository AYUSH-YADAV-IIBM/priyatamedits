-- =============================================================================
-- PRIYATAM EDITS — ROLLBACK SQL FOR 20261224120000_cashfree_payments_and_security_fix.sql
-- Project ref: fsigcsdmaerpvyqyszwx
-- Run ONLY if rolling back the Cashfree schema + security fix migration.
-- Preserves any historical Razorpay data; drops newly added gateway columns.
-- =============================================================================

BEGIN;

DROP INDEX IF EXISTS public.booking_payments_gateway_idx;
DROP INDEX IF EXISTS public.booking_payments_gateway_refund_uidx;
DROP INDEX IF EXISTS public.booking_payments_gateway_payment_uidx;
DROP INDEX IF EXISTS public.booking_payments_gateway_order_uidx;

ALTER TABLE public.booking_payments
  DROP CONSTRAINT IF EXISTS booking_payments_gateway_check,
  DROP COLUMN IF EXISTS payment_session_id,
  DROP COLUMN IF EXISTS gateway_refund_id,
  DROP COLUMN IF EXISTS gateway_payment_id,
  DROP COLUMN IF EXISTS gateway_order_id,
  DROP COLUMN IF EXISTS payment_gateway;

COMMIT;

-- Note: To also restore the pre-fix integrity trigger functions, run:
--   supabase/security-fix/04_rollback.sql
-- (However, restoring `current_user` reintroduces the SECURITY DEFINER bypass vulnerability.)
