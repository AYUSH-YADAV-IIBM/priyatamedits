BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA private TO service_role;

CREATE TABLE IF NOT EXISTS private.login_notification_events (
  session_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 1 CHECK (attempts BETWEEN 1 AND 3),
  status text NOT NULL CHECK (status IN ('pending', 'sent', 'failed'))
);

CREATE INDEX IF NOT EXISTS login_notification_events_user_created_idx
  ON private.login_notification_events (user_id, created_at DESC);

ALTER TABLE private.login_notification_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE private.login_notification_events
  FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE private.login_notification_events TO service_role;

CREATE OR REPLACE FUNCTION public.claim_login_notification(
  p_user_id uuid,
  p_session_id uuid
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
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

  DELETE FROM private.login_notification_events
  WHERE user_id = p_user_id
    AND created_at < pg_catalog.now() - interval '30 days';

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

  SELECT count(*)
  INTO recent_count
  FROM private.login_notification_events
  WHERE user_id = p_user_id
    AND created_at >= pg_catalog.now() - interval '1 hour';

  IF recent_count >= 5 THEN
    RETURN 'rate_limited';
  END IF;

  INSERT INTO private.login_notification_events (
    session_id, user_id, status
  )
  VALUES (p_session_id, p_user_id, 'pending');

  RETURN 'claimed';
END;
$function$;

ALTER FUNCTION public.claim_login_notification(uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.claim_login_notification(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_login_notification(uuid, uuid)
  TO service_role;

CREATE OR REPLACE FUNCTION public.finish_login_notification(
  p_session_id uuid,
  p_delivered boolean
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  UPDATE private.login_notification_events
  SET status = CASE WHEN p_delivered THEN 'sent' ELSE 'failed' END,
      updated_at = pg_catalog.now()
  WHERE session_id = p_session_id
    AND status = 'pending';

  RETURN FOUND;
END;
$function$;

ALTER FUNCTION public.finish_login_notification(uuid, boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.finish_login_notification(uuid, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_login_notification(uuid, boolean)
  TO service_role;

COMMIT;
