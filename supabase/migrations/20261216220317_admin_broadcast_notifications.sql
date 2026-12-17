BEGIN;

CREATE TABLE private.notification_broadcasts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requested_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  request_key uuid NOT NULL,
  audience_type text NOT NULL
    CHECK (audience_type IN ('all_customers', 'customer', 'project')),
  audience_id uuid,
  title text NOT NULL
    CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
  body text NOT NULL
    CHECK (char_length(btrim(body)) BETWEEN 1 AND 1000),
  status text NOT NULL DEFAULT 'processing'
    CHECK (status IN ('processing', 'partial', 'sent')),
  recipient_count integer NOT NULL CHECK (recipient_count > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (requested_by, request_key),
  CHECK (
    (audience_type = 'all_customers' AND audience_id IS NULL)
    OR (audience_type IN ('customer', 'project') AND audience_id IS NOT NULL)
  )
);

CREATE TABLE private.notification_broadcast_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  broadcast_id uuid NOT NULL
    REFERENCES private.notification_broadcasts(id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  notification_id uuid NOT NULL
    REFERENCES public.notifications(id) ON DELETE CASCADE,
  email_status text NOT NULL
    CHECK (email_status IN ('queued', 'sending', 'sent', 'failed', 'skipped')),
  attempts smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  resend_id text CHECK (resend_id IS NULL OR char_length(resend_id) <= 200),
  error_code text CHECK (error_code IS NULL OR char_length(error_code) <= 100),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (broadcast_id, recipient_id),
  UNIQUE (notification_id)
);

CREATE INDEX notification_broadcast_deliveries_status_idx
  ON private.notification_broadcast_deliveries(broadcast_id, email_status, updated_at);

ALTER TABLE private.notification_broadcasts ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.notification_broadcast_deliveries ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  private.notification_broadcasts,
  private.notification_broadcast_deliveries
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.claim_admin_broadcast(
  p_actor_id uuid,
  p_request_key uuid,
  p_audience_type text,
  p_audience_id uuid,
  p_expected_recipient_count integer,
  p_title text,
  p_body text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  broadcast_row private.notification_broadcasts%ROWTYPE;
  recipient record;
  recipient_ids uuid[];
  recipient_count integer;
  notification_id uuid;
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
  ) THEN
    RAISE EXCEPTION 'Administrator role required.'
      USING ERRCODE = '42501';
  END IF;

  IF p_request_key IS NULL
     OR p_title IS NULL
     OR char_length(btrim(p_title)) NOT BETWEEN 1 AND 160
     OR pg_catalog.strpos(p_title, pg_catalog.chr(10)) > 0
     OR pg_catalog.strpos(p_title, pg_catalog.chr(13)) > 0
     OR p_body IS NULL
     OR char_length(btrim(p_body)) NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'Invalid broadcast content.'
      USING ERRCODE = '22023';
  END IF;

  IF p_audience_type NOT IN ('all_customers', 'customer', 'project')
     OR (p_audience_type = 'all_customers' AND p_audience_id IS NOT NULL)
     OR (p_audience_type IN ('customer', 'project') AND p_audience_id IS NULL) THEN
    RAISE EXCEPTION 'Invalid broadcast audience.'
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
       OR broadcast_row.title IS DISTINCT FROM btrim(p_title)
       OR broadcast_row.body IS DISTINCT FROM btrim(p_body) THEN
      RAISE EXCEPTION 'Idempotency key was already used for different content.'
        USING ERRCODE = '22023';
    END IF;
  ELSE
    SELECT COALESCE(
             array_agg(profile.id ORDER BY profile.id),
             ARRAY[]::uuid[]
           ),
           count(*)::integer
    INTO recipient_ids, recipient_count
    FROM public.profiles AS profile
    WHERE profile.role = 'customer'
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
      );

    IF recipient_count = 0 THEN
      RAISE EXCEPTION 'No eligible customer recipients.'
        USING ERRCODE = '22023';
    END IF;

    IF p_expected_recipient_count IS NULL
       OR p_expected_recipient_count <> recipient_count THEN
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
      recipient_count
    )
    VALUES (
      p_actor_id,
      p_request_key,
      p_audience_type,
      p_audience_id,
      btrim(p_title),
      btrim(p_body),
      recipient_count
    )
    RETURNING * INTO broadcast_row;

    FOR recipient IN
      SELECT eligible.recipient_id,
             auth_user.email,
             auth_user.email_confirmed_at
      FROM pg_catalog.unnest(recipient_ids) AS eligible(recipient_id)
      LEFT JOIN auth.users AS auth_user ON auth_user.id = eligible.recipient_id
      ORDER BY eligible.recipient_id
    LOOP
      INSERT INTO public.notifications (recipient_id, title, body, project_id)
      VALUES (
        recipient.recipient_id,
        btrim(p_title),
        btrim(p_body),
        CASE WHEN p_audience_type = 'project' THEN p_audience_id ELSE NULL END
      )
      RETURNING id INTO notification_id;

      INSERT INTO private.notification_broadcast_deliveries (
        broadcast_id,
        recipient_id,
        notification_id,
        email_status
      )
      VALUES (
        broadcast_row.id,
        recipient.recipient_id,
        notification_id,
        CASE
          WHEN recipient.email IS NOT NULL
            AND recipient.email_confirmed_at IS NOT NULL THEN 'queued'
          ELSE 'skipped'
        END
      );
    END LOOP;
  END IF;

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

  FOR recipient IN
    SELECT delivery.id AS delivery_id,
           delivery.recipient_id,
           auth_user.email
    FROM private.notification_broadcast_deliveries AS delivery
    JOIN auth.users AS auth_user ON auth_user.id = delivery.recipient_id
    WHERE delivery.broadcast_id = broadcast_row.id
      AND auth_user.email IS NOT NULL
      AND auth_user.email_confirmed_at IS NOT NULL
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
        'email', recipient.email
      )
    );
  END LOOP;

  SELECT count(*) FILTER (WHERE email_status IN ('queued', 'sending')),
         count(*) FILTER (WHERE email_status = 'failed'),
         count(*) FILTER (WHERE email_status = 'failed' AND attempts < 3),
         count(*) FILTER (WHERE email_status = 'sent'),
         count(*) FILTER (WHERE email_status = 'skipped')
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

CREATE FUNCTION public.finish_admin_broadcast(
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

  SELECT count(*) FILTER (WHERE email_status IN ('queued', 'sending')),
         count(*) FILTER (WHERE email_status = 'failed'),
         count(*) FILTER (WHERE email_status = 'failed' AND attempts < 3),
         count(*) FILTER (WHERE email_status = 'sent'),
         count(*) FILTER (WHERE email_status = 'skipped')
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

REVOKE ALL ON FUNCTION public.claim_admin_broadcast(
  uuid, uuid, text, uuid, integer, text, text
) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_admin_broadcast(uuid, uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_admin_broadcast(
  uuid, uuid, text, uuid, integer, text, text
) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_admin_broadcast(uuid, uuid, jsonb)
  TO service_role;

COMMIT;
