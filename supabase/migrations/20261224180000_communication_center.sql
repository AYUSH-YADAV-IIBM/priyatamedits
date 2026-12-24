-- =============================================================================
-- PRIYATAM EDITS — ADMIN COMMUNICATION CENTER & EXTERNAL CONTACTS
-- Migration: 20261224180000_communication_center.sql
-- Project ref: fsigcsdmaerpvyqyszwx
-- =============================================================================
-- Additive upgrade building on existing Resend & notification_broadcasts infra:
-- 1. Adds public.external_contacts (admin-only RLS) for saved external emails.
-- 2. Extends private.notification_broadcasts & private.notification_broadcast_deliveries
--    to support:
--      - category ('general', 'festival_wishes', 'announcement', 'promotional_offer', 'project_update')
--      - selected_customers, external_emails, and mixed audiences
--      - optional dashboard notification & email delivery flags
--      - external email deliveries (nullable recipient_id / notification_id)
-- 3. Updates public.claim_admin_broadcast & public.finish_admin_broadcast while
--    enforcing account_status = 'active' for registered customers and keeping
--    strict Resend/delivery idempotency.
-- 4. Adds admin-only public.get_admin_communication_history() RPC for campaign
--    logs and per-recipient delivery status tracking.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Saved External Contacts (Admin-only via private.is_admin())
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.external_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text NOT NULL DEFAULT '' CHECK (char_length(full_name) <= 120),
  email text NOT NULL CHECK (
    char_length(btrim(email)) BETWEEN 3 AND 254
    AND email ~* '^[^\s@]+@[^\s@]+\.[^\s@]+$'
    AND strpos(email, chr(10)) = 0
    AND strpos(email, chr(13)) = 0
  ),
  company text NOT NULL DEFAULT '' CHECK (char_length(company) <= 120),
  notes text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 500),
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS external_contacts_email_lower_uidx
  ON public.external_contacts (lower(btrim(email)));

CREATE INDEX IF NOT EXISTS external_contacts_active_created_idx
  ON public.external_contacts (is_active, created_at DESC);

CREATE OR REPLACE FUNCTION private.normalize_external_contact()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  NEW.full_name := btrim(COALESCE(NEW.full_name, ''));
  NEW.email := lower(btrim(COALESCE(NEW.email, '')));
  NEW.company := btrim(COALESCE(NEW.company, ''));
  NEW.notes := btrim(COALESCE(NEW.notes, ''));
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.normalize_external_contact()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS external_contacts_normalize_trigger ON public.external_contacts;
CREATE TRIGGER external_contacts_normalize_trigger
  BEFORE INSERT OR UPDATE ON public.external_contacts
  FOR EACH ROW EXECUTE FUNCTION private.normalize_external_contact();

ALTER TABLE public.external_contacts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.external_contacts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.external_contacts TO authenticated, service_role;

DROP POLICY IF EXISTS external_contacts_admin_all ON public.external_contacts;
CREATE POLICY external_contacts_admin_all
  ON public.external_contacts FOR ALL TO authenticated
  USING ((SELECT private.is_admin()))
  WITH CHECK ((SELECT private.is_admin()));

-- -----------------------------------------------------------------------------
-- 2. Extend private.notification_broadcasts & private.notification_broadcast_deliveries
-- -----------------------------------------------------------------------------
ALTER TABLE private.notification_broadcasts
  ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'general',
  ADD COLUMN IF NOT EXISTS send_email boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS send_notification boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS audience_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE private.notification_broadcasts
  DROP CONSTRAINT IF EXISTS notification_broadcasts_audience_type_check,
  DROP CONSTRAINT IF EXISTS notification_broadcasts_check,
  DROP CONSTRAINT IF EXISTS notification_broadcasts_body_check,
  DROP CONSTRAINT IF EXISTS notification_broadcasts_category_check,
  DROP CONSTRAINT IF EXISTS notification_broadcasts_snapshot_check;

ALTER TABLE private.notification_broadcasts
  ADD CONSTRAINT notification_broadcasts_audience_type_check
    CHECK (audience_type IN ('all_customers', 'customer', 'project', 'selected_customers', 'external_emails', 'mixed')),
  ADD CONSTRAINT notification_broadcasts_check
    CHECK (
      (audience_type = 'all_customers' AND audience_id IS NULL)
      OR (audience_type IN ('customer', 'project') AND audience_id IS NOT NULL)
      OR (audience_type IN ('selected_customers', 'external_emails', 'mixed') AND audience_id IS NULL)
    ),
  ADD CONSTRAINT notification_broadcasts_body_check
    CHECK (char_length(btrim(body)) BETWEEN 1 AND 4000),
  ADD CONSTRAINT notification_broadcasts_category_check
    CHECK (category IN ('general', 'festival_wishes', 'announcement', 'promotional_offer', 'project_update')),
  ADD CONSTRAINT notification_broadcasts_snapshot_check
    CHECK (jsonb_typeof(audience_snapshot) = 'object');

ALTER TABLE private.notification_broadcast_deliveries
  ALTER COLUMN recipient_id DROP NOT NULL,
  ALTER COLUMN notification_id DROP NOT NULL;

ALTER TABLE private.notification_broadcast_deliveries
  ADD COLUMN IF NOT EXISTS recipient_type text NOT NULL DEFAULT 'customer',
  ADD COLUMN IF NOT EXISTS recipient_email text,
  ADD COLUMN IF NOT EXISTS recipient_name text,
  ADD COLUMN IF NOT EXISTS external_contact_id uuid REFERENCES public.external_contacts(id) ON DELETE SET NULL;

ALTER TABLE private.notification_broadcast_deliveries
  DROP CONSTRAINT IF EXISTS notification_broadcast_deliveries_broadcast_id_recipient_id_key,
  DROP CONSTRAINT IF EXISTS notification_broadcast_deliveries_recipient_type_check,
  DROP CONSTRAINT IF EXISTS notification_broadcast_deliveries_target_check;

ALTER TABLE private.notification_broadcast_deliveries
  ADD CONSTRAINT notification_broadcast_deliveries_recipient_type_check
    CHECK (recipient_type IN ('customer', 'external')),
  ADD CONSTRAINT notification_broadcast_deliveries_target_check
    CHECK (
      (recipient_type = 'customer' AND recipient_id IS NOT NULL)
      OR (recipient_type = 'external' AND recipient_email IS NOT NULL AND char_length(btrim(recipient_email)) BETWEEN 3 AND 254)
    );

CREATE UNIQUE INDEX IF NOT EXISTS notification_broadcast_deliveries_customer_uidx
  ON private.notification_broadcast_deliveries (broadcast_id, recipient_id)
  WHERE recipient_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS notification_broadcast_deliveries_external_uidx
  ON private.notification_broadcast_deliveries (broadcast_id, lower(recipient_email))
  WHERE recipient_type = 'external' AND recipient_email IS NOT NULL;

-- Backfill existing delivery recipient_email snapshots from auth.users where blank
UPDATE private.notification_broadcast_deliveries AS d
SET recipient_email = lower(u.email)
FROM auth.users AS u
WHERE d.recipient_id = u.id
  AND d.recipient_email IS NULL
  AND u.email IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 3. Upgraded Claim & Finalize RPCs (service_role gated)
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.claim_admin_broadcast(uuid, uuid, text, uuid, integer, text, text);

CREATE OR REPLACE FUNCTION public.claim_admin_broadcast(
  p_actor_id uuid,
  p_request_key uuid,
  p_audience_type text,
  p_audience_id uuid,
  p_expected_recipient_count integer,
  p_title text,
  p_body text,
  p_category text DEFAULT 'general',
  p_recipient_ids uuid[] DEFAULT NULL,
  p_external_recipients jsonb DEFAULT '[]'::jsonb,
  p_send_email boolean DEFAULT true,
  p_send_notification boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  broadcast_row private.notification_broadcasts%ROWTYPE;
  recipient record;
  ext_rec record;
  resolved_customer_ids uuid[] := ARRAY[]::uuid[];
  customer_count integer := 0;
  external_count integer := 0;
  total_count integer := 0;
  v_notification_id uuid;
  v_notif_body text;
  v_category text;
  v_send_email boolean;
  v_send_notification boolean;
  v_external_clean jsonb := '[]'::jsonb;
  jobs jsonb := '[]'::jsonb;
  pending_count integer;
  failed_count integer;
  retryable_failed_count integer;
  sent_count integer;
  skipped_count integer;
BEGIN
  IF p_actor_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = p_actor_id
      AND role = 'admin'
      AND account_status = 'active'
  ) THEN
    RAISE EXCEPTION 'Administrator role required.'
      USING ERRCODE = '42501';
  END IF;

  v_category := COALESCE(NULLIF(btrim(COALESCE(p_category, '')), ''), 'general');
  v_send_email := COALESCE(p_send_email, true);
  v_send_notification := COALESCE(p_send_notification, true);

  IF v_category NOT IN ('general', 'festival_wishes', 'announcement', 'promotional_offer', 'project_update') THEN
    RAISE EXCEPTION 'Invalid communication category.'
      USING ERRCODE = '22023';
  END IF;

  IF NOT v_send_email AND NOT v_send_notification THEN
    RAISE EXCEPTION 'Enable email delivery, dashboard notification, or both.'
      USING ERRCODE = '22023';
  END IF;

  IF p_request_key IS NULL
     OR p_title IS NULL
     OR pg_catalog.char_length(pg_catalog.btrim(p_title)) NOT BETWEEN 1 AND 160
     OR pg_catalog.strpos(p_title, pg_catalog.chr(10)) > 0
     OR pg_catalog.strpos(p_title, pg_catalog.chr(13)) > 0
     OR p_body IS NULL
     OR pg_catalog.char_length(pg_catalog.btrim(p_body)) NOT BETWEEN 1 AND 4000 THEN
    RAISE EXCEPTION 'Invalid broadcast content.'
      USING ERRCODE = '22023';
  END IF;

  IF p_audience_type NOT IN ('all_customers', 'customer', 'project', 'selected_customers', 'external_emails', 'mixed')
     OR (p_audience_type IN ('all_customers', 'selected_customers', 'external_emails', 'mixed') AND p_audience_id IS NOT NULL)
     OR (p_audience_type IN ('customer', 'project') AND p_audience_id IS NULL) THEN
    RAISE EXCEPTION 'Invalid broadcast audience.'
      USING ERRCODE = '22023';
  END IF;

  IF p_external_recipients IS NOT NULL AND pg_catalog.jsonb_typeof(p_external_recipients) <> 'array' THEN
    RAISE EXCEPTION 'External recipients must be an array.'
      USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_id::text || ':' || p_request_key::text, 0)
  );

  SELECT *
  INTO broadcast_row
  FROM private.notification_broadcasts
  WHERE requested_by = p_actor_id
    AND request_key = p_request_key
  FOR UPDATE;

  IF FOUND THEN
    IF broadcast_row.audience_type IS DISTINCT FROM p_audience_type
       OR broadcast_row.audience_id IS DISTINCT FROM p_audience_id
       OR broadcast_row.title IS DISTINCT FROM pg_catalog.btrim(p_title)
       OR broadcast_row.body IS DISTINCT FROM pg_catalog.btrim(p_body)
       OR broadcast_row.category IS DISTINCT FROM v_category THEN
      RAISE EXCEPTION 'Idempotency key was already used for different content.'
        USING ERRCODE = '22023';
    END IF;
  ELSE
    -- 1) Resolve active registered customers when applicable
    IF p_audience_type IN ('all_customers', 'customer', 'project', 'selected_customers', 'mixed') THEN
      SELECT COALESCE(
               pg_catalog.array_agg(profile.id ORDER BY profile.id),
               ARRAY[]::uuid[]
             ),
             pg_catalog.count(*)::integer
      INTO resolved_customer_ids, customer_count
      FROM public.profiles AS profile
      WHERE profile.role = 'customer'
        AND profile.account_status = 'active'
        AND (
          p_audience_type = 'all_customers'
          OR (p_audience_type = 'customer' AND profile.id = p_audience_id)
          OR (
            p_audience_type = 'project'
            AND profile.id = (
              SELECT project.client_id
              FROM public.projects AS project
              WHERE project.id = p_audience_id
            )
          )
          OR (
            p_audience_type IN ('selected_customers', 'mixed')
            AND p_recipient_ids IS NOT NULL
            AND profile.id = ANY(p_recipient_ids)
          )
        );
    END IF;

    -- 2) Deduplicate external emails (excluding any already matched to a selected customer email)
    IF p_audience_type IN ('external_emails', 'mixed') AND COALESCE(pg_catalog.jsonb_array_length(p_external_recipients), 0) > 0 THEN
      WITH raw_ext AS (
        SELECT DISTINCT ON (pg_catalog.lower(pg_catalog.btrim(item ->> 'email')))
          pg_catalog.lower(pg_catalog.btrim(item ->> 'email')) AS email,
          NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(item ->> 'name', '')), 120), '') AS name,
          CASE
            WHEN COALESCE(item ->> 'external_contact_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
            THEN (item ->> 'external_contact_id')::uuid
            ELSE NULL
          END AS external_contact_id
        FROM pg_catalog.jsonb_array_elements(p_external_recipients) AS item
        WHERE pg_catalog.jsonb_typeof(item) = 'object'
          AND COALESCE(item ->> 'email', '') <> ''
      ),
      valid_ext AS (
        SELECT r.*
        FROM raw_ext AS r
        WHERE pg_catalog.char_length(r.email) BETWEEN 3 AND 254
          AND r.email ~* '^[^\s@]+@[^\s@]+\.[^\s@]+$'
          AND pg_catalog.strpos(r.email, pg_catalog.chr(10)) = 0
          AND pg_catalog.strpos(r.email, pg_catalog.chr(13)) = 0
          AND NOT EXISTS (
            SELECT 1
            FROM public.profiles AS p
            WHERE p.id = ANY(resolved_customer_ids)
              AND pg_catalog.lower(COALESCE(p.email, '')) = r.email
          )
      )
      SELECT COALESCE(
               pg_catalog.jsonb_agg(
                 pg_catalog.jsonb_build_object(
                   'email', v.email,
                   'name', v.name,
                   'external_contact_id', v.external_contact_id
                 ) ORDER BY v.email
               ),
               '[]'::jsonb
             ),
             pg_catalog.count(*)::integer
      INTO v_external_clean, external_count
      FROM valid_ext AS v;
    END IF;

    total_count := customer_count + external_count;

    IF total_count = 0 THEN
      RAISE EXCEPTION 'No eligible recipients.'
        USING ERRCODE = '22023';
    END IF;

    IF total_count > 500 THEN
      RAISE EXCEPTION 'Maximum 500 recipients allowed per campaign.'
        USING ERRCODE = '22023';
    END IF;

    IF p_expected_recipient_count IS NULL
       OR p_expected_recipient_count <> total_count THEN
      RAISE EXCEPTION 'Recipient count changed; preview and confirm again.'
        USING ERRCODE = '22023';
    END IF;

    INSERT INTO private.notification_broadcasts (
      requested_by,
      request_key,
      audience_type,
      audience_id,
      title,
      body,
      recipient_count,
      category,
      send_email,
      send_notification,
      audience_snapshot
    )
    VALUES (
      p_actor_id,
      p_request_key,
      p_audience_type,
      p_audience_id,
      pg_catalog.btrim(p_title),
      pg_catalog.btrim(p_body),
      total_count,
      v_category,
      v_send_email,
      v_send_notification,
      pg_catalog.jsonb_build_object(
        'customer_count', customer_count,
        'external_count', external_count,
        'category', v_category
      )
    )
    RETURNING * INTO broadcast_row;

    v_notif_body := pg_catalog.left(pg_catalog.btrim(p_body), 1000);

    -- Insert registered active customer deliveries (+ optional dashboard notifications)
    FOR recipient IN
      SELECT eligible.recipient_id,
             COALESCE(NULLIF(pg_catalog.btrim(auth_user.email), ''), profile.email) AS email,
             auth_user.email_confirmed_at,
             profile.full_name
      FROM pg_catalog.unnest(resolved_customer_ids) AS eligible(recipient_id)
      JOIN public.profiles AS profile ON profile.id = eligible.recipient_id
      LEFT JOIN auth.users AS auth_user ON auth_user.id = eligible.recipient_id
      ORDER BY eligible.recipient_id
    LOOP
      v_notification_id := NULL;
      IF v_send_notification THEN
        INSERT INTO public.notifications (recipient_id, title, body, project_id)
        VALUES (
          recipient.recipient_id,
          pg_catalog.btrim(p_title),
          v_notif_body,
          CASE WHEN p_audience_type = 'project' THEN p_audience_id ELSE NULL END
        )
        RETURNING id INTO v_notification_id;
      END IF;

      INSERT INTO private.notification_broadcast_deliveries (
        broadcast_id,
        recipient_id,
        notification_id,
        recipient_type,
        recipient_email,
        recipient_name,
        email_status
      )
      VALUES (
        broadcast_row.id,
        recipient.recipient_id,
        v_notification_id,
        'customer',
        CASE WHEN recipient.email IS NOT NULL THEN pg_catalog.lower(recipient.email) ELSE NULL END,
        recipient.full_name,
        CASE
          WHEN NOT v_send_email THEN 'skipped'
          WHEN recipient.email IS NOT NULL AND recipient.email_confirmed_at IS NOT NULL THEN 'queued'
          ELSE 'skipped'
        END
      );
    END LOOP;

    -- Insert external email deliveries (email only; no auth/dashboard account)
    FOR ext_rec IN
      SELECT (item ->> 'email') AS email,
             NULLIF(item ->> 'name', '') AS name,
             CASE
               WHEN COALESCE(item ->> 'external_contact_id', '') <> ''
               THEN (item ->> 'external_contact_id')::uuid
               ELSE NULL
             END AS external_contact_id
      FROM pg_catalog.jsonb_array_elements(v_external_clean) AS item
    LOOP
      INSERT INTO private.notification_broadcast_deliveries (
        broadcast_id,
        recipient_id,
        notification_id,
        recipient_type,
        recipient_email,
        recipient_name,
        external_contact_id,
        email_status
      )
      VALUES (
        broadcast_row.id,
        NULL,
        NULL,
        'external',
        pg_catalog.lower(ext_rec.email),
        ext_rec.name,
        ext_rec.external_contact_id,
        CASE WHEN v_send_email THEN 'queued' ELSE 'skipped' END
      );
    END LOOP;
  END IF;

  -- Expire stale retries > 20h
  UPDATE private.notification_broadcast_deliveries
  SET email_status = 'failed',
      attempts = 3,
      error_code = 'retry_window_expired',
      updated_at = pg_catalog.now()
  WHERE broadcast_id = broadcast_row.id
    AND (
      (
        email_status = 'sending'
        AND updated_at < pg_catalog.now() - interval '20 hours'
      )
      OR (
        email_status = 'failed'
        AND attempts < 3
        AND updated_at < pg_catalog.now() - interval '20 hours'
      )
    );

  -- Claim up to 25 queued/retryable email jobs (supports both customers and external recipients)
  FOR recipient IN
    SELECT delivery.id AS delivery_id,
           delivery.recipient_id,
           delivery.recipient_type,
           COALESCE(auth_user.email, delivery.recipient_email) AS email,
           delivery.recipient_name
    FROM private.notification_broadcast_deliveries AS delivery
    LEFT JOIN auth.users AS auth_user ON auth_user.id = delivery.recipient_id
    WHERE delivery.broadcast_id = broadcast_row.id
      AND COALESCE(auth_user.email, delivery.recipient_email) IS NOT NULL
      AND (
        delivery.recipient_type = 'external'
        OR auth_user.email_confirmed_at IS NOT NULL
      )
      AND (
        delivery.email_status = 'queued'
        OR (
          delivery.email_status = 'failed'
          AND delivery.attempts < 3
          AND delivery.updated_at >= pg_catalog.now() - interval '20 hours'
        )
        OR (
          delivery.email_status = 'sending'
          AND delivery.attempts < 3
          AND delivery.updated_at < pg_catalog.now() - interval '5 minutes'
          AND delivery.updated_at >= pg_catalog.now() - interval '20 hours'
        )
      )
    ORDER BY delivery.id
    LIMIT 25
    FOR UPDATE OF delivery
  LOOP
    UPDATE private.notification_broadcast_deliveries
    SET email_status = 'sending',
        attempts = attempts + 1,
        error_code = NULL,
        updated_at = pg_catalog.now()
    WHERE id = recipient.delivery_id;

    jobs := jobs || pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'delivery_id', recipient.delivery_id,
        'recipient_id', recipient.recipient_id,
        'recipient_type', recipient.recipient_type,
        'email', recipient.email,
        'name', recipient.recipient_name
      )
    );
  END LOOP;

  SELECT pg_catalog.count(*) FILTER (WHERE email_status IN ('queued', 'sending')),
         pg_catalog.count(*) FILTER (WHERE email_status = 'failed'),
         pg_catalog.count(*) FILTER (WHERE email_status = 'failed' AND attempts < 3),
         pg_catalog.count(*) FILTER (WHERE email_status = 'sent'),
         pg_catalog.count(*) FILTER (WHERE email_status = 'skipped')
  INTO pending_count, failed_count, retryable_failed_count, sent_count, skipped_count
  FROM private.notification_broadcast_deliveries
  WHERE broadcast_id = broadcast_row.id;

  UPDATE private.notification_broadcasts
  SET status = CASE
        WHEN pending_count > 0 THEN 'processing'
        WHEN failed_count > 0 THEN 'partial'
        ELSE 'sent'
      END,
      updated_at = pg_catalog.now()
  WHERE id = broadcast_row.id
  RETURNING * INTO broadcast_row;

  RETURN pg_catalog.jsonb_build_object(
    'broadcast_id', broadcast_row.id,
    'status', broadcast_row.status,
    'category', broadcast_row.category,
    'recipient_count', broadcast_row.recipient_count,
    'batch_jobs_count', pg_catalog.jsonb_array_length(jobs),
    'jobs', jobs,
    'pending_count', pending_count,
    'failed_count', failed_count,
    'retryable_failed_count', retryable_failed_count,
    'sent_count', sent_count,
    'skipped_count', skipped_count
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_admin_broadcast(uuid, uuid, text, uuid, integer, text, text, text, uuid[], jsonb, boolean, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_admin_broadcast(uuid, uuid, text, uuid, integer, text, text, text, uuid[], jsonb, boolean, boolean)
  TO service_role;

-- Update finish_admin_broadcast to enforce active admin check as well
CREATE OR REPLACE FUNCTION public.finish_admin_broadcast(
  p_actor_id uuid,
  p_broadcast_id uuid,
  p_results jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  result jsonb;
  delivery_id uuid;
  delivered boolean;
  v_resend_id text;
  v_error_code text;
  pending_count integer;
  failed_count integer;
  retryable_failed_count integer;
  sent_count integer;
  skipped_count integer;
  broadcast_status text;
BEGIN
  IF p_actor_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = p_actor_id
      AND role = 'admin'
      AND account_status = 'active'
  ) THEN
    RAISE EXCEPTION 'Administrator role required.'
      USING ERRCODE = '42501';
  END IF;

  IF p_broadcast_id IS NULL
     OR p_results IS NULL
     OR pg_catalog.jsonb_typeof(p_results) <> 'array'
     OR pg_catalog.jsonb_array_length(p_results) > 25 THEN
    RAISE EXCEPTION 'Invalid broadcast delivery results.'
      USING ERRCODE = '22023';
  END IF;

  PERFORM 1
  FROM private.notification_broadcasts
  WHERE id = p_broadcast_id
    AND requested_by = p_actor_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Broadcast not found.'
      USING ERRCODE = '22023';
  END IF;

  FOR result IN SELECT value FROM pg_catalog.jsonb_array_elements(p_results)
  LOOP
    IF pg_catalog.jsonb_typeof(result) <> 'object'
       OR NOT (result ? 'delivery_id')
       OR NOT (result ? 'sent') THEN
      RAISE EXCEPTION 'Invalid broadcast delivery result.'
        USING ERRCODE = '22023';
    END IF;

    delivery_id := (result->>'delivery_id')::uuid;
    delivered := (result->>'sent')::boolean;
    v_resend_id := NULLIF(result->>'resend_id', '');
    v_error_code := NULLIF(result->>'error_code', '');

    IF v_resend_id IS NOT NULL AND pg_catalog.char_length(v_resend_id) > 200 THEN
      RAISE EXCEPTION 'Invalid Resend message identifier.'
        USING ERRCODE = '22023';
    END IF;
    IF v_error_code IS NOT NULL AND pg_catalog.char_length(v_error_code) > 100 THEN
      RAISE EXCEPTION 'Invalid delivery error code.'
        USING ERRCODE = '22023';
    END IF;

    UPDATE private.notification_broadcast_deliveries
    SET email_status = CASE WHEN delivered THEN 'sent' ELSE 'failed' END,
        resend_id = CASE WHEN delivered THEN v_resend_id ELSE NULL END,
        error_code = CASE WHEN delivered THEN NULL ELSE v_error_code END,
        updated_at = pg_catalog.now()
    WHERE id = delivery_id
      AND broadcast_id = p_broadcast_id
      AND email_status = 'sending';

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Delivery is not awaiting completion.'
        USING ERRCODE = '22023';
    END IF;
  END LOOP;

  SELECT pg_catalog.count(*) FILTER (WHERE email_status IN ('queued', 'sending')),
         pg_catalog.count(*) FILTER (WHERE email_status = 'failed'),
         pg_catalog.count(*) FILTER (WHERE email_status = 'failed' AND attempts < 3),
         pg_catalog.count(*) FILTER (WHERE email_status = 'sent'),
         pg_catalog.count(*) FILTER (WHERE email_status = 'skipped')
  INTO pending_count, failed_count, retryable_failed_count, sent_count, skipped_count
  FROM private.notification_broadcast_deliveries
  WHERE broadcast_id = p_broadcast_id;

  broadcast_status := CASE
    WHEN pending_count > 0 THEN 'processing'
    WHEN failed_count > 0 THEN 'partial'
    ELSE 'sent'
  END;

  UPDATE private.notification_broadcasts
  SET status = broadcast_status,
      updated_at = pg_catalog.now()
  WHERE id = p_broadcast_id;

  RETURN pg_catalog.jsonb_build_object(
    'broadcast_id', p_broadcast_id,
    'status', broadcast_status,
    'recipient_count', (
      SELECT recipient_count
      FROM private.notification_broadcasts
      WHERE id = p_broadcast_id
    ),
    'pending_count', pending_count,
    'failed_count', failed_count,
    'retryable_failed_count', retryable_failed_count,
    'sent_count', sent_count,
    'skipped_count', skipped_count
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.finish_admin_broadcast(uuid, uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_admin_broadcast(uuid, uuid, jsonb)
  TO service_role;

-- -----------------------------------------------------------------------------
-- 4. Admin-only Communication History & Delivery Inspection RPC
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_admin_communication_history(
  p_limit integer DEFAULT 30,
  p_broadcast_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 30), 1), 100);
  campaigns jsonb := '[]'::jsonb;
  deliveries jsonb := '[]'::jsonb;
BEGIN
  IF session_user NOT IN ('postgres', 'service_role', 'supabase_admin')
     AND (SELECT (auth.jwt() ->> 'role')) IS DISTINCT FROM 'service_role'
     AND NOT private.is_admin() THEN
    RAISE EXCEPTION 'Administrator access required.'
      USING ERRCODE = '42501';
  END IF;

  IF p_broadcast_id IS NOT NULL THEN
    SELECT COALESCE(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', d.id,
          'recipient_type', d.recipient_type,
          'recipient_id', d.recipient_id,
          'recipient_email', d.recipient_email,
          'recipient_name', d.recipient_name,
          'email_status', d.email_status,
          'attempts', d.attempts,
          'resend_id', d.resend_id,
          'error_code', d.error_code,
          'updated_at', d.updated_at
        ) ORDER BY d.recipient_type ASC, d.recipient_email ASC NULLS LAST
      ),
      '[]'::jsonb
    )
    INTO deliveries
    FROM private.notification_broadcast_deliveries AS d
    WHERE d.broadcast_id = p_broadcast_id;

    RETURN pg_catalog.jsonb_build_object(
      'broadcast_id', p_broadcast_id,
      'deliveries', deliveries
    );
  END IF;

  SELECT COALESCE(
    pg_catalog.jsonb_agg(recent.row_obj ORDER BY recent.created_at DESC),
    '[]'::jsonb
  )
  INTO campaigns
  FROM (
    SELECT
      b.created_at,
      pg_catalog.jsonb_build_object(
        'id', b.id,
        'audience_type', b.audience_type,
        'audience_id', b.audience_id,
        'category', b.category,
        'title', b.title,
        'body', b.body,
        'status', b.status,
        'recipient_count', b.recipient_count,
        'send_email', b.send_email,
        'send_notification', b.send_notification,
        'audience_snapshot', b.audience_snapshot,
        'created_at', b.created_at,
        'updated_at', b.updated_at,
        'sent_count', COALESCE((SELECT pg_catalog.count(*) FROM private.notification_broadcast_deliveries d WHERE d.broadcast_id = b.id AND d.email_status = 'sent'), 0),
        'failed_count', COALESCE((SELECT pg_catalog.count(*) FROM private.notification_broadcast_deliveries d WHERE d.broadcast_id = b.id AND d.email_status = 'failed'), 0),
        'pending_count', COALESCE((SELECT pg_catalog.count(*) FROM private.notification_broadcast_deliveries d WHERE d.broadcast_id = b.id AND d.email_status IN ('queued', 'sending')), 0),
        'skipped_count', COALESCE((SELECT pg_catalog.count(*) FROM private.notification_broadcast_deliveries d WHERE d.broadcast_id = b.id AND d.email_status = 'skipped'), 0)
      ) AS row_obj
    FROM private.notification_broadcasts AS b
    ORDER BY b.created_at DESC
    LIMIT v_limit
  ) AS recent;

  RETURN pg_catalog.jsonb_build_object('campaigns', campaigns);
END;
$function$;

REVOKE ALL ON FUNCTION public.get_admin_communication_history(integer, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_communication_history(integer, uuid)
  TO authenticated, service_role;

COMMIT;
