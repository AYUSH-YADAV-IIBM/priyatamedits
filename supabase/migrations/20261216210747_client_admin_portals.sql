BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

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
  );
$function$;

GRANT USAGE ON SCHEMA private TO authenticated;
REVOKE ALL ON FUNCTION private.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_admin() TO authenticated;

CREATE TABLE public.projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 10000),
  status text NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned', 'in_progress', 'review', 'completed', 'on_hold')),
  progress smallint NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  due_date date,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.service_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  service_type text NOT NULL CHECK (char_length(btrim(service_type)) BETWEEN 1 AND 120),
  brief text NOT NULL CHECK (char_length(btrim(brief)) BETWEEN 1 AND 4000),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'declined', 'in_progress', 'completed', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.revision_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  requested_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  details text NOT NULL CHECK (char_length(btrim(details)) BETWEEN 1 AND 4000),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'in_progress', 'completed', 'declined')),
  response text CHECK (response IS NULL OR char_length(response) <= 4000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.project_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 1000),
  project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.project_deliverables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  file_name text NOT NULL CHECK (char_length(btrim(file_name)) BETWEEN 1 AND 255),
  storage_path text NOT NULL UNIQUE,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (storage_path !~ '(^/|(^|/)\.\.?(/|$))')
);

CREATE TABLE public.portfolio_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
  category text NOT NULL CHECK (category IN ('client', 'agency', 'ai')),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  media_url text NOT NULL CHECK (media_url ~* '^https://[^[:space:]?#]+\.mp4$'),
  thumbnail_url text CHECK (
    thumbnail_url IS NULL OR thumbnail_url ~* '^https://[^[:space:]?#]+$'
  ),
  published boolean NOT NULL DEFAULT false,
  display_order integer NOT NULL DEFAULT 0 CHECK (display_order BETWEEN 0 AND 100000),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX projects_client_status_idx ON public.projects(client_id, status);
CREATE INDEX projects_due_date_idx ON public.projects(due_date) WHERE due_date IS NOT NULL;
CREATE INDEX service_requests_client_created_idx
  ON public.service_requests(client_id, created_at DESC);
CREATE INDEX service_requests_status_created_idx
  ON public.service_requests(status, created_at DESC);
CREATE INDEX service_requests_project_idx
  ON public.service_requests(project_id) WHERE project_id IS NOT NULL;
CREATE INDEX revision_requests_project_created_idx
  ON public.revision_requests(project_id, created_at DESC);
CREATE INDEX revision_requests_status_created_idx
  ON public.revision_requests(status, created_at DESC);
CREATE INDEX revision_requests_requester_idx
  ON public.revision_requests(requested_by);
CREATE INDEX project_messages_project_created_idx
  ON public.project_messages(project_id, created_at);
CREATE INDEX project_messages_sender_idx ON public.project_messages(sender_id);
CREATE INDEX notifications_recipient_created_idx
  ON public.notifications(recipient_id, created_at DESC);
CREATE INDEX project_deliverables_project_created_idx
  ON public.project_deliverables(project_id, created_at DESC);
CREATE INDEX portfolio_items_published_order_idx
  ON public.portfolio_items(category, display_order, created_at DESC)
  WHERE published = true;

ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.revision_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_deliverables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portfolio_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY profiles_select_admin
  ON public.profiles FOR SELECT TO authenticated
  USING ((SELECT private.is_admin()));

CREATE POLICY projects_select_client
  ON public.projects FOR SELECT TO authenticated
  USING (client_id = (SELECT auth.uid()));
CREATE POLICY projects_admin_all
  ON public.projects FOR ALL TO authenticated
  USING ((SELECT private.is_admin()))
  WITH CHECK ((SELECT private.is_admin()));

CREATE POLICY service_requests_select_client
  ON public.service_requests FOR SELECT TO authenticated
  USING (client_id = (SELECT auth.uid()));
CREATE POLICY service_requests_insert_client
  ON public.service_requests FOR INSERT TO authenticated
  WITH CHECK (
    client_id = (SELECT auth.uid())
    AND status = 'pending'
    AND (
      project_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.projects
        WHERE projects.id = service_requests.project_id
          AND projects.client_id = (SELECT auth.uid())
      )
    )
  );
CREATE POLICY service_requests_admin_all
  ON public.service_requests FOR ALL TO authenticated
  USING ((SELECT private.is_admin()))
  WITH CHECK ((SELECT private.is_admin()));

CREATE POLICY revision_requests_select_client
  ON public.revision_requests FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.projects
      WHERE projects.id = revision_requests.project_id
        AND projects.client_id = (SELECT auth.uid())
    )
  );
CREATE POLICY revision_requests_insert_client
  ON public.revision_requests FOR INSERT TO authenticated
  WITH CHECK (
    requested_by = (SELECT auth.uid())
    AND status = 'pending'
    AND response IS NULL
    AND EXISTS (
      SELECT 1
      FROM public.projects
      WHERE projects.id = revision_requests.project_id
        AND projects.client_id = (SELECT auth.uid())
    )
  );
CREATE POLICY revision_requests_admin_all
  ON public.revision_requests FOR ALL TO authenticated
  USING ((SELECT private.is_admin()))
  WITH CHECK ((SELECT private.is_admin()));

CREATE POLICY project_messages_select_client
  ON public.project_messages FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.projects
      WHERE projects.id = project_messages.project_id
        AND projects.client_id = (SELECT auth.uid())
    )
  );
CREATE POLICY project_messages_insert_client
  ON public.project_messages FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.projects
      WHERE projects.id = project_messages.project_id
        AND projects.client_id = (SELECT auth.uid())
    )
  );
CREATE POLICY project_messages_admin_all
  ON public.project_messages FOR ALL TO authenticated
  USING ((SELECT private.is_admin()))
  WITH CHECK ((SELECT private.is_admin()));

CREATE POLICY notifications_select_recipient
  ON public.notifications FOR SELECT TO authenticated
  USING (recipient_id = (SELECT auth.uid()));
CREATE POLICY notifications_admin_select
  ON public.notifications FOR SELECT TO authenticated
  USING ((SELECT private.is_admin()));
CREATE POLICY notifications_update_read
  ON public.notifications FOR UPDATE TO authenticated
  USING (recipient_id = (SELECT auth.uid()) OR (SELECT private.is_admin()))
  WITH CHECK (recipient_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));

CREATE POLICY project_deliverables_select_client
  ON public.project_deliverables FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.projects
      WHERE projects.id = project_deliverables.project_id
        AND projects.client_id = (SELECT auth.uid())
    )
  );
CREATE POLICY project_deliverables_admin_all
  ON public.project_deliverables FOR ALL TO authenticated
  USING ((SELECT private.is_admin()))
  WITH CHECK ((SELECT private.is_admin()));

CREATE POLICY portfolio_items_select_published
  ON public.portfolio_items FOR SELECT TO anon, authenticated
  USING (published = true);
CREATE POLICY portfolio_items_admin_all
  ON public.portfolio_items FOR ALL TO authenticated
  USING ((SELECT private.is_admin()))
  WITH CHECK ((SELECT private.is_admin()));

REVOKE ALL ON TABLE
  public.projects,
  public.service_requests,
  public.revision_requests,
  public.project_messages,
  public.notifications,
  public.project_deliverables,
  public.portfolio_items
  FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.projects, public.service_requests,
  public.revision_requests, public.project_messages,
  public.notifications, public.project_deliverables TO authenticated;
GRANT INSERT, UPDATE ON public.projects TO authenticated;
GRANT UPDATE ON public.service_requests, public.revision_requests TO authenticated;
GRANT INSERT (client_id, project_id, service_type, brief, status)
  ON public.service_requests TO authenticated;
GRANT INSERT (project_id, requested_by, details)
  ON public.revision_requests TO authenticated;
GRANT INSERT (project_id, sender_id, body)
  ON public.project_messages TO authenticated;
GRANT INSERT, DELETE ON public.project_deliverables TO authenticated;
GRANT UPDATE (read_at) ON public.notifications TO authenticated;
GRANT SELECT ON public.portfolio_items TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.portfolio_items TO authenticated;

CREATE OR REPLACE FUNCTION private.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;

CREATE TRIGGER projects_touch_updated_at
  BEFORE UPDATE ON public.projects
  FOR EACH ROW EXECUTE FUNCTION private.touch_updated_at();
CREATE TRIGGER service_requests_touch_updated_at
  BEFORE UPDATE ON public.service_requests
  FOR EACH ROW EXECUTE FUNCTION private.touch_updated_at();
CREATE TRIGGER revision_requests_touch_updated_at
  BEFORE UPDATE ON public.revision_requests
  FOR EACH ROW EXECUTE FUNCTION private.touch_updated_at();
CREATE TRIGGER portfolio_items_touch_updated_at
  BEFORE UPDATE ON public.portfolio_items
  FOR EACH ROW EXECUTE FUNCTION private.touch_updated_at();

CREATE OR REPLACE FUNCTION private.notify_admins(
  notification_title text,
  notification_body text,
  related_project_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  INSERT INTO public.notifications (recipient_id, title, body, project_id)
  SELECT id, notification_title, notification_body, related_project_id
  FROM public.profiles
  WHERE role = 'admin';
END;
$function$;

CREATE OR REPLACE FUNCTION private.notify_service_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  PERFORM private.notify_admins(
    'New service request',
    left(NEW.service_type || ': ' || NEW.brief, 1000)
  );
  RETURN NEW;
END;
$function$;

CREATE TRIGGER service_requests_notify_admins
  AFTER INSERT ON public.service_requests
  FOR EACH ROW EXECUTE FUNCTION private.notify_service_request();

CREATE OR REPLACE FUNCTION private.notify_service_request_status_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO public.notifications (recipient_id, title, body)
    VALUES (
      NEW.client_id,
      'Service request updated',
      left('Your request for ' || NEW.service_type || ' is now ' || replace(NEW.status, '_', ' ') || '.', 1000)
    );
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER service_requests_notify_client_status
  AFTER UPDATE OF status ON public.service_requests
  FOR EACH ROW EXECUTE FUNCTION private.notify_service_request_status_change();

CREATE OR REPLACE FUNCTION private.notify_revision_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  project_title text;
BEGIN
  SELECT title INTO project_title
  FROM public.projects
  WHERE id = NEW.project_id;

  PERFORM private.notify_admins(
    'New revision request',
    left(coalesce(project_title, 'Project') || ': ' || NEW.details, 1000),
    NEW.project_id
  );
  RETURN NEW;
END;
$function$;

CREATE TRIGGER revision_requests_notify_admins
  AFTER INSERT ON public.revision_requests
  FOR EACH ROW EXECUTE FUNCTION private.notify_revision_request();

CREATE OR REPLACE FUNCTION private.notify_revision_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status
    OR OLD.response IS DISTINCT FROM NEW.response THEN
    INSERT INTO public.notifications (recipient_id, title, body, project_id)
    VALUES (
      NEW.requested_by,
      'Revision request updated',
      left(coalesce(
        NEW.response,
        'Your revision request is now ' || replace(NEW.status, '_', ' ') || '.'
      ), 1000),
      NEW.project_id
    );
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER revision_requests_notify_client
  AFTER UPDATE OF status, response ON public.revision_requests
  FOR EACH ROW EXECUTE FUNCTION private.notify_revision_update();

CREATE OR REPLACE FUNCTION private.notify_project_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  project_client_id uuid;
BEGIN
  IF private.is_admin() THEN
    SELECT client_id INTO project_client_id
    FROM public.projects
    WHERE id = NEW.project_id;

    IF project_client_id IS NOT NULL THEN
      INSERT INTO public.notifications (recipient_id, title, body, project_id)
      VALUES (
        project_client_id,
        'New project message',
        left(NEW.body, 1000),
        NEW.project_id
      );
    END IF;
  ELSE
    PERFORM private.notify_admins(
      'New client message',
      left(NEW.body, 1000),
      NEW.project_id
    );
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER project_messages_notify_recipient
  AFTER INSERT ON public.project_messages
  FOR EACH ROW EXECUTE FUNCTION private.notify_project_message();

CREATE OR REPLACE FUNCTION private.notify_project_status_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO public.notifications (recipient_id, title, body, project_id)
    VALUES (
      NEW.client_id,
      'Project status updated',
      left('Your project "' || NEW.title || '" is now ' || replace(NEW.status, '_', ' ') || '.', 1000),
      NEW.id
    );
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER projects_notify_status_change
  AFTER UPDATE OF status ON public.projects
  FOR EACH ROW EXECUTE FUNCTION private.notify_project_status_change();

CREATE OR REPLACE FUNCTION private.notify_new_deliverable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  project_client_id uuid;
  project_title text;
BEGIN
  SELECT client_id, title INTO project_client_id, project_title
  FROM public.projects
  WHERE id = NEW.project_id;

  IF project_client_id IS NOT NULL THEN
    INSERT INTO public.notifications (recipient_id, title, body, project_id)
    VALUES (
      project_client_id,
      'New deliverable available',
      left('A new file is ready for ' || coalesce(project_title, 'your project') || '.', 1000),
      NEW.project_id
    );
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER project_deliverables_notify_client
  AFTER INSERT ON public.project_deliverables
  FOR EACH ROW EXECUTE FUNCTION private.notify_new_deliverable();

REVOKE ALL ON FUNCTION private.touch_updated_at()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_admins(text, text, uuid),
  private.notify_service_request(),
  private.notify_service_request_status_change(),
  private.notify_revision_request(),
  private.notify_revision_update(),
  private.notify_project_message(),
  private.notify_project_status_change(),
  private.notify_new_deliverable()
  FROM PUBLIC, anon, authenticated;

INSERT INTO storage.buckets (
  id, name, public, file_size_limit, allowed_mime_types
)
VALUES (
  'client-deliverables',
  'client-deliverables',
  false,
  1073741824,
  ARRAY[
    'application/pdf',
    'application/zip',
    'image/jpeg',
    'image/png',
    'image/webp',
    'video/mp4',
    'video/quicktime',
    'video/webm'
  ]
);

CREATE POLICY client_deliverables_read_own
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'client-deliverables'
    AND split_part(name, '/', 1) = (SELECT auth.uid())::text
    AND EXISTS (
      SELECT 1
      FROM public.projects
      WHERE projects.client_id = (SELECT auth.uid())
        AND projects.id::text = split_part(name, '/', 2)
    )
  );
CREATE POLICY client_deliverables_admin_select
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'client-deliverables'
    AND (SELECT private.is_admin())
  );
CREATE POLICY client_deliverables_admin_insert
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'client-deliverables'
    AND (SELECT private.is_admin())
  );
CREATE POLICY client_deliverables_admin_update
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'client-deliverables'
    AND (SELECT private.is_admin())
  )
  WITH CHECK (
    bucket_id = 'client-deliverables'
    AND (SELECT private.is_admin())
  );
CREATE POLICY client_deliverables_admin_delete
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'client-deliverables'
    AND (SELECT private.is_admin())
  );

COMMIT;
