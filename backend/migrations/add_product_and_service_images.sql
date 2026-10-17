-- Migration: Add Product and Service Images Tables with Ranking Support
-- Description: Creates product_images and service_images tables, adds image_url to products and services.

-- 1. Add image_url column to products if not exists
ALTER TABLE public.products 
ADD COLUMN IF NOT EXISTS image_url text;

-- 2. Add image_url column to services if not exists
ALTER TABLE public.services 
ADD COLUMN IF NOT EXISTS image_url text;

-- 3. Create product_images table
CREATE TABLE IF NOT EXISTS public.product_images (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  image_url text NOT NULL,
  ranking integer NOT NULL DEFAULT 1,
  caption text,
  alt_text text,
  is_primary boolean DEFAULT false,
  created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_product_images_product_id_ranking 
ON public.product_images(product_id, ranking ASC);

-- 4. Create service_images table
CREATE TABLE IF NOT EXISTS public.service_images (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  service_id uuid NOT NULL REFERENCES public.services(id) ON DELETE CASCADE,
  image_url text NOT NULL,
  ranking integer NOT NULL DEFAULT 1,
  caption text,
  alt_text text,
  is_primary boolean DEFAULT false,
  created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_service_images_service_id_ranking 
ON public.service_images(service_id, ranking ASC);
