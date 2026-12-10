import crypto from 'crypto';
import { query } from '../config/db.js';

const VOUCHER_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

let schemaPromise = null;

/**
 * Lazily ensure voucher tables and columns exist on first use.
 * Memoized per process (resets on error so transient failures can retry).
 */
export async function ensureVoucherSchema() {
  if (schemaPromise) return schemaPromise;

  schemaPromise = (async () => {
    const state = await query(`
      SELECT to_regclass('vouchers') IS NOT NULL
         AND to_regclass('voucher_transactions') IS NOT NULL
         AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'vouchers' AND column_name = 'is_physical')
         AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'vouchers' AND column_name = 'serial_number')
         AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'pos_transactions' AND column_name = 'voucher_id')
         AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'bookings' AND column_name = 'voucher_code')
      AS ready
    `);
    if (state && state.rows && state.rows[0] && state.rows[0].ready) return;

    await query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');
    await query(`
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
        is_physical BOOLEAN NOT NULL DEFAULT FALSE,
        serial_number VARCHAR(40),
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await query(`
      ALTER TABLE vouchers
        ADD COLUMN IF NOT EXISTS is_physical BOOLEAN NOT NULL DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS serial_number VARCHAR(40)
    `);
    await query(`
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
      )
    `);
    await query(`
      ALTER TABLE pos_transactions
        ADD COLUMN IF NOT EXISTS voucher_id UUID REFERENCES vouchers(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS voucher_amount NUMERIC(12,2) DEFAULT 0
    `);
    await query('ALTER TABLE pos_transactions DROP CONSTRAINT IF EXISTS pos_transactions_payment_method_check');
    await query(`
      ALTER TABLE pos_transactions
        ADD CONSTRAINT pos_transactions_payment_method_check
        CHECK (payment_method IN ('cash', 'card', 'transfer', 'paystack', 'physical_pos', 'bank_transfer_pos', 'bank_transfer', 'voucher'))
    `);
    await query(`
      ALTER TABLE bookings
        ADD COLUMN IF NOT EXISTS voucher_code VARCHAR(32)
    `);
    await query('CREATE INDEX IF NOT EXISTS idx_vouchers_code ON vouchers(code)');
    await query('CREATE INDEX IF NOT EXISTS idx_vouchers_status ON vouchers(status)');
    await query('CREATE INDEX IF NOT EXISTS idx_vouchers_recipient_email ON vouchers(recipient_email)');
    await query('CREATE INDEX IF NOT EXISTS idx_vouchers_is_physical ON vouchers(is_physical)');
    await query('CREATE UNIQUE INDEX IF NOT EXISTS idx_vouchers_serial_number ON vouchers(serial_number) WHERE serial_number IS NOT NULL');
    await query('CREATE INDEX IF NOT EXISTS idx_voucher_transactions_voucher_id ON voucher_transactions(voucher_id)');
  })().catch((err) => {
    schemaPromise = null;
    throw err;
  });

  return schemaPromise;
}

/**
 * Generate a human-readable uppercase voucher code (VONNE-XXXX-XXXX).
 */
export function generateVoucherCode() {
  const bytes = crypto.randomBytes(8);
  let chars = '';
  for (let i = 0; i < 8; i += 1) {
    chars += VOUCHER_CHARSET[bytes[i] % VOUCHER_CHARSET.length];
  }
  return `VONNE-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
}

/**
 * Normalize a voucher code input by trimming whitespace and uppercasing.
 */
export function normalizeVoucherCode(code) {
  return String(code ?? '').trim().toUpperCase();
}

/**
 * Validate whether a voucher database record is currently redeemable.
 */
export function validateVoucherRecord(voucher) {
  if (!voucher) {
    return { valid: false, reason: 'Voucher not found' };
  }
  if (voucher.status === 'frozen') {
    return { valid: false, reason: 'This voucher has been frozen' };
  }
  if (voucher.status === 'voided') {
    return { valid: false, reason: 'This voucher has been voided' };
  }
  if (voucher.status === 'redeemed' || Number(voucher.remaining_balance) <= 0) {
    return { valid: false, reason: 'This voucher has no remaining balance' };
  }
  if (voucher.status !== 'active') {
    return { valid: false, reason: `Voucher is not active (${voucher.status})` };
  }
  if (voucher.expires_at && new Date(voucher.expires_at) <= new Date()) {
    return { valid: false, reason: 'This voucher has expired' };
  }
  return { valid: true, reason: null };
}
