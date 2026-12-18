BEGIN;

ALTER TABLE public.portfolio_items
  ADD COLUMN visibility text NOT NULL DEFAULT 'DRAFT';

UPDATE public.portfolio_items
SET visibility = CASE WHEN published THEN 'PUBLIC' ELSE 'DRAFT' END;

ALTER TABLE public.portfolio_items
  DROP CONSTRAINT IF EXISTS portfolio_items_published_storage_path_check,
  ADD CONSTRAINT portfolio_items_visibility_check CHECK (
    visibility IN ('DRAFT', 'MEMBERS_ONLY', 'PUBLIC')
  ),
  ADD CONSTRAINT portfolio_items_active_storage_path_check CHECK (
    visibility = 'DRAFT' OR storage_path IS NOT NULL
  ),
  ADD CONSTRAINT portfolio_items_visibility_published_sync_check CHECK (
    (visibility = 'DRAFT' AND NOT published)
    OR (visibility IN ('MEMBERS_ONLY', 'PUBLIC') AND published)
  );

DROP INDEX IF EXISTS public.portfolio_items_published_order_idx;
CREATE INDEX portfolio_items_visible_order_idx
  ON public.portfolio_items USING btree (visibility, category, display_order, created_at DESC)
  WHERE visibility IN ('PUBLIC', 'MEMBERS_ONLY');

GRANT SELECT (visibility), INSERT (visibility), UPDATE (visibility)
  ON TABLE public.portfolio_items TO authenticated;

DROP POLICY IF EXISTS portfolio_items_select_authorized ON public.portfolio_items;
CREATE POLICY portfolio_items_select_authorized
  ON public.portfolio_items FOR SELECT TO authenticated
  USING (
    (
      visibility IN ('PUBLIC', 'MEMBERS_ONLY')
      AND published
      AND EXISTS (
        SELECT 1
        FROM public.profiles
        WHERE profiles.id = (SELECT auth.uid())
          AND profiles.role = 'customer'
      )
    )
    OR (SELECT private.is_admin())
  );

DROP POLICY IF EXISTS portfolio_media_customer_read ON storage.objects;
CREATE POLICY portfolio_media_customer_read
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'portfolio-media'
    AND EXISTS (
      SELECT 1
      FROM public.portfolio_items
      WHERE portfolio_items.storage_path = objects.name
        AND portfolio_items.visibility IN ('PUBLIC', 'MEMBERS_ONLY')
        AND portfolio_items.published
        AND EXISTS (
          SELECT 1
          FROM public.profiles
          WHERE profiles.id = (SELECT auth.uid())
            AND profiles.role = 'customer'
        )
    )
  );

COMMIT;
