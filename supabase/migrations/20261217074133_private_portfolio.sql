BEGIN;

ALTER TABLE public.portfolio_items
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.portfolio_items
  ALTER COLUMN media_url DROP NOT NULL,
  ADD COLUMN created_for text NOT NULL DEFAULT ''
    CHECK (char_length(created_for) <= 160),
  ADD COLUMN storage_path text,
  ADD CONSTRAINT portfolio_items_storage_path_key UNIQUE (storage_path),
  ADD CONSTRAINT portfolio_items_storage_path_check CHECK (
    storage_path IS NULL OR (
      storage_path ~ '^portfolio/[A-Za-z0-9][A-Za-z0-9._/-]*$'
      AND storage_path !~ '(^/|(^|/)\.\.?(/|$)|//)'
    )
  ),
  ADD CONSTRAINT portfolio_items_published_storage_path_check CHECK (
    NOT published OR storage_path IS NOT NULL
  );

DROP POLICY IF EXISTS portfolio_items_select_published ON public.portfolio_items;
DROP POLICY IF EXISTS portfolio_items_admin_all ON public.portfolio_items;

CREATE POLICY portfolio_items_select_authorized
  ON public.portfolio_items FOR SELECT TO authenticated
  USING (
    (published AND EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE profiles.id = (SELECT auth.uid())
        AND profiles.role = 'customer'
    ))
    OR (SELECT private.is_admin())
  );
CREATE POLICY portfolio_items_admin_insert
  ON public.portfolio_items FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.is_admin()));
CREATE POLICY portfolio_items_admin_update
  ON public.portfolio_items FOR UPDATE TO authenticated
  USING ((SELECT private.is_admin()))
  WITH CHECK ((SELECT private.is_admin()));
CREATE POLICY portfolio_items_admin_delete
  ON public.portfolio_items FOR DELETE TO authenticated
  USING ((SELECT private.is_admin()));

REVOKE ALL ON TABLE public.portfolio_items FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES (
  id, title, category, description, media_url, thumbnail_url,
  published, display_order, created_by, created_at, updated_at,
  created_for, storage_path
) ON TABLE public.portfolio_items FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, title, category, description, created_for, storage_path,
  published, display_order, created_by, created_at, updated_at
) ON TABLE public.portfolio_items TO authenticated;
GRANT INSERT (
  title, category, description, created_for, storage_path, published,
  display_order, created_by
) ON TABLE public.portfolio_items TO authenticated;
GRANT UPDATE (
  title, category, description, created_for, storage_path, published,
  display_order
) ON TABLE public.portfolio_items TO authenticated;
GRANT DELETE ON TABLE public.portfolio_items TO authenticated;

DO $block$
BEGIN
  IF EXISTS (
    SELECT 1 FROM storage.buckets
    WHERE id = 'portfolio-media'
  ) THEN
    RAISE EXCEPTION 'The portfolio-media bucket already exists; review it before migration.';
  END IF;

  INSERT INTO storage.buckets (
    id, name, public, file_size_limit, allowed_mime_types
  )
  VALUES (
    'portfolio-media',
    'portfolio-media',
    false,
    1073741824,
    ARRAY['video/mp4', 'video/quicktime', 'video/webm']
  );
END;
$block$;

CREATE POLICY portfolio_media_customer_read
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'portfolio-media'
    AND EXISTS (
      SELECT 1
      FROM public.portfolio_items
      WHERE portfolio_items.storage_path = objects.name
        AND portfolio_items.published
        AND EXISTS (
          SELECT 1
          FROM public.profiles
          WHERE profiles.id = (SELECT auth.uid())
            AND profiles.role = 'customer'
        )
    )
  );
CREATE POLICY portfolio_media_admin_read
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'portfolio-media'
    AND (SELECT private.is_admin())
  );
CREATE POLICY portfolio_media_admin_insert
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'portfolio-media'
    AND (SELECT private.is_admin())
  );
CREATE POLICY portfolio_media_admin_update
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'portfolio-media'
    AND (SELECT private.is_admin())
  )
  WITH CHECK (
    bucket_id = 'portfolio-media'
    AND (SELECT private.is_admin())
  );

INSERT INTO public.portfolio_items (
  title, category, description, created_for, published, display_order
)
SELECT
  source.title,
  source.category,
  source.description,
  source.created_for,
  false,
  source.display_order
FROM (VALUES
  ('Luxury Living – Home Theatre & Custom Interiors', 'client',
   'Premium home theatre installations, elegant living spaces, customized sofa beds and luxury furniture showcased through cinematic visuals, smooth transitions and refined color grading.',
   'Luxury Home Interiors', 0),
  ('Sunraaj – Construction Promotional Reel', 'client',
   'Construction-focused promotional reel with clean cuts, strong pacing and engaging visuals.',
   'Sunraaj', 1),
  ('Crown Gym – Fitness Promotional Reel 💪🔥', 'client',
   'High-energy fitness promotional edit designed for social media engagement.',
   'Crown Gym', 2),
  ('Brosin Finance – Financial Services Promotional Reel 💼📈', 'client',
   'Professional finance promotional reel with clean visuals, captions and modern pacing.',
   'Brosin Finance', 3),
  ('Fitness Reel', 'client',
   'Dynamic fitness-focused reel with energetic editing and social-first pacing.',
   'Fitness Brand', 4),
  ('Vinay Kumar – Goal Investment Promotional Reel 📈💼', 'client',
   'Investment-focused promotional video designed to communicate the message clearly and professionally.',
   'Vinay Kumar', 5),
  ('DigiHandler – Social Media Agency Promotional Reel 🚀📱', 'agency',
   'Fast-paced agency promotional reel designed to showcase social media services.',
   'DigiHandler', 0),
  ('DigiHandler – Social Media Creative Reel 🚀', 'agency',
   'Creative social media reel featuring modern transitions, motion and engaging pacing.',
   'DigiHandler', 1),
  ('Advertisement', 'agency',
   'Advertisement edit focused on visual storytelling, attention and conversion.',
   'DigiHandler', 2),
  ('AI Model – Skincare Product Promotional Reel ✨🧴', 'ai',
   'AI-powered skincare promotional reel combining product storytelling and cinematic visuals.',
   'AI Character Project', 0),
  ('AI Model – Skincare Product Promotional Reel ✨🧴', 'ai',
   'AI model promotional edit created for skincare content and social media attention.',
   'AI Character Project', 1)
) AS source(title, category, description, created_for, display_order)
WHERE NOT EXISTS (
  SELECT 1
  FROM public.portfolio_items existing
  WHERE existing.category = source.category
    AND existing.display_order = source.display_order
    AND existing.title = source.title
);

COMMIT;
