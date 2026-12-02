-- Migration: Digital Voucher Cards & Redemption Ledger

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE IF NOT EXISTS vouchers (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  code VARCHAR(32) UNIQUE NOT NULL,
  voucher_type VARCHAR(20) NOT NULL DEFAULT 'value',
  service_id UUID REFERENCES services(id) ON DELETE SET NULL,
  initial_balance NUMERIC(12,2) NOT NULL CHECK (initial_balance >= 0),
  remaining_balance NUMERIC(12,2) NOT NULL CHECK (remaining_balance >= 0),
  purchase_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  payment_method VARCHAR(50),
  payment_reference VARCHAR(120),
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  recipient_name VARCHAR(120),
  recipient_email VARCHAR(255),
  recipient_phone VARCHAR(30),
  sender_name VARCHAR(120),
  personal_message TEXT,
  expires_at TIMESTAMP WITH TIME ZONE,
  email_sent_at TIMESTAMP WITH TIME ZONE,
  issued_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS voucher_transactions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  voucher_id UUID NOT NULL REFERENCES vouchers(id) ON DELETE CASCADE,
  transaction_id UUID REFERENCES pos_transactions(id) ON DELETE SET NULL,
  booking_id UUID REFERENCES bookings(id) ON DELETE SET NULL,
  action VARCHAR(20) NOT NULL,
  amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  balance_after NUMERIC(12,2) NOT NULL,
  note TEXT,
  performed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE pos_transactions
  ADD COLUMN IF NOT EXISTS voucher_id UUID REFERENCES vouchers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS voucher_amount NUMERIC(12,2) DEFAULT 0;

ALTER TABLE pos_transactions DROP CONSTRAINT IF EXISTS pos_transactions_payment_method_check;
ALTER TABLE pos_transactions ADD CONSTRAINT pos_transactions_payment_method_check
  CHECK (payment_method IN ('cash', 'card', 'transfer', 'paystack', 'physical_pos', 'bank_transfer_pos', 'bank_transfer', 'voucher'));

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS voucher_code VARCHAR(32);

CREATE INDEX IF NOT EXISTS idx_vouchers_code ON vouchers(code);
CREATE INDEX IF NOT EXISTS idx_vouchers_status ON vouchers(status);
CREATE INDEX IF NOT EXISTS idx_vouchers_recipient_email ON vouchers(recipient_email);
CREATE INDEX IF NOT EXISTS idx_voucher_transactions_voucher_id ON voucher_transactions(voucher_id);
