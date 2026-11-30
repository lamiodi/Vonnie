-- Migration: Add media_type to service_images
-- Description: Lets a service gallery hold videos next to photos. Photos always
-- come first on the public booking cards; the cover (is_primary / services.image_url)
-- is always a photo.
--
-- The app also applies this automatically on first use (see src/utils/serviceMedia.js),
-- so running it by hand is optional.

ALTER TABLE public.service_images
ADD COLUMN IF NOT EXISTS media_type varchar(10) NOT NULL DEFAULT 'image';
