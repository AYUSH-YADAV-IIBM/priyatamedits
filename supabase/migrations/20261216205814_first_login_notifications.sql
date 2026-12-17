CREATE OR REPLACE FUNCTION public.claim_login_notification(
  p_user_id uuid,
  p_session_id uuid
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  existing_event private.login_notification_events%ROWTYPE;
  recent_count bigint;
BEGIN
  IF p_user_id IS NULL OR p_session_id IS NULL THEN
    RETURN 'invalid';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_user_id::text, 0)
  );

  DELETE FROM private.login_notification_events AS event
  WHERE event.user_id = p_user_id
    AND event.created_at < pg_catalog.now() - interval '30 days'
    AND NOT (
      event.status = 'sent'
      AND event.session_id = (
        SELECT marker.session_id
        FROM private.login_notification_events AS marker
        WHERE marker.user_id = p_user_id
          AND marker.status = 'sent'
        ORDER BY marker.created_at, marker.session_id
        LIMIT 1
      )
    );

  SELECT *
  INTO existing_event
  FROM private.login_notification_events
  WHERE session_id = p_session_id
  FOR UPDATE;

  IF FOUND THEN
    IF existing_event.user_id <> p_user_id
       OR existing_event.status = 'sent'
       OR existing_event.created_at < pg_catalog.now() - interval '15 minutes'
       OR existing_event.attempts >= 3 THEN
      RETURN 'duplicate';
    END IF;

    IF existing_event.status = 'pending'
       AND existing_event.updated_at > pg_catalog.now() - interval '2 minutes' THEN
      RETURN 'pending';
    END IF;

    IF existing_event.status = 'failed'
       AND existing_event.updated_at > pg_catalog.now() - interval '30 seconds' THEN
      RETURN 'pending';
    END IF;

    UPDATE private.login_notification_events
    SET status = 'pending',
        attempts = attempts + 1,
        updated_at = pg_catalog.now()
    WHERE session_id = p_session_id;

    RETURN 'claimed';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM private.login_notification_events
    WHERE user_id = p_user_id
      AND status = 'sent'
  ) THEN
    RETURN 'duplicate';
  END IF;

  SELECT count(*)
  INTO recent_count
  FROM private.login_notification_events
  WHERE user_id = p_user_id
    AND created_at >= pg_catalog.now() - interval '1 hour';

  IF recent_count >= 5 THEN
    RETURN 'rate_limited';
  END IF;

  INSERT INTO private.login_notification_events (
    session_id,
    user_id,
    status
  )
  VALUES (
    p_session_id,
    p_user_id,
    'pending'
  );

  RETURN 'claimed';
END;
$function$;
