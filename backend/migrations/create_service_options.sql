-- Service options: the named variants of a service (e.g. "Short - Small"), each
-- with its own price and time. A booking or sale records which option was chosen.
--
-- The app also applies this automatically on first use (see src/utils/serviceOptions.js),
-- so running it by hand is optional. Every statement is safe to repeat.

CREATE TABLE IF NOT EXISTS public.service_options (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  service_id uuid NOT NULL,
  name character varying(120) NOT NULL,
  price numeric(12,2) NOT NULL CHECK (price >= 0),
  duration integer NOT NULL CHECK (duration > 0),
  max_duration integer,
  ranking integer NOT NULL DEFAULT 1,
  -- A product this option uses up when booked online (e.g. the hair for one length)
  product_id uuid,
  product_quantity integer NOT NULL DEFAULT 1,
  -- false once removed while bookings, sales or vouchers still refer to it
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT service_options_pkey PRIMARY KEY (id),
  CONSTRAINT service_options_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.services(id) ON DELETE CASCADE,
  CONSTRAINT service_options_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_service_options_service_id ON public.service_options(service_id);

COMMENT ON TABLE public.service_options IS 'Named variants of a service, each with its own price and time';

-- The option chosen on a booking line. The name is copied so history keeps
-- reading correctly if the option is later renamed or retired.
ALTER TABLE public.booking_services
  ADD COLUMN IF NOT EXISTS service_option_id uuid REFERENCES public.service_options(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS service_option_name character varying(120);

-- The option chosen on a point-of-sale line
ALTER TABLE public.pos_transaction_items
  ADD COLUMN IF NOT EXISTS service_option_id uuid,
  ADD COLUMN IF NOT EXISTS service_option_name character varying(120);

-- A service voucher for a style with options is for one specific option
ALTER TABLE public.vouchers
  ADD COLUMN IF NOT EXISTS service_option_id uuid REFERENCES public.service_options(id) ON DELETE SET NULL;
