-- Migration: Physical Bearer Vouchers Support
-- Adds physical format flag and edition serial number for printable salon vouchers.

ALTER TABLE vouchers
  ADD COLUMN IF NOT EXISTS is_physical BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS serial_number VARCHAR(40);

CREATE INDEX IF NOT EXISTS idx_vouchers_is_physical ON vouchers(is_physical);

CREATE UNIQUE INDEX IF NOT EXISTS idx_vouchers_serial_number
  ON vouchers(serial_number)
  WHERE serial_number IS NOT NULL;
