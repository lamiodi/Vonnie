import { query, getClient } from '../config/db.js';
import { ensureVoucherSchema, generateVoucherCode } from './voucherSchema.js';

export const PHYSICAL_VOUCHER_TIERS = [
  { amount: 500000, quantity: 10, prefix: 'PV-500K', tierName: 'Signature' },
  { amount: 1000000, quantity: 10, prefix: 'PV-1M', tierName: 'Prestige' },
  { amount: 2000000, quantity: 10, prefix: 'PV-2M', tierName: 'Luxe' },
  { amount: 5000000, quantity: 6, prefix: 'PV-5M', tierName: 'Privé' },
  { amount: 10000000, quantity: 4, prefix: 'PV-10M', tierName: 'Black Edition' }
];

export const TOTAL_CANONICAL_PHYSICAL_VOUCHERS = PHYSICAL_VOUCHER_TIERS.reduce(
  (sum, tier) => sum + tier.quantity,
  0
);

export function formatPhysicalSerialPrefix(amount) {
  const numeric = Number(amount);
  const known = PHYSICAL_VOUCHER_TIERS.find((t) => t.amount === numeric);
  if (known) return known.prefix;
  if (numeric >= 1000000 && numeric % 1000000 === 0) {
    return `PV-${numeric / 1000000}M`;
  }
  if (numeric >= 1000 && numeric % 1000 === 0) {
    return `PV-${numeric / 1000}K`;
  }
  return `PV-${Math.round(numeric)}`;
}

export function buildSerialNumber(prefix, seq) {
  return `${prefix}-${String(seq).padStart(2, '0')}`;
}

async function insertPhysicalVoucherRow(client, {
  amount,
  serialNumber,
  expiresAt = null,
  issuedBy = null,
  note = null
}) {
  const maxAttempts = 8;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const code = generateVoucherCode();
    try {
      const insertRes = await client.query(
        `INSERT INTO vouchers (
           code, voucher_type, service_id, initial_balance, remaining_balance,
           purchase_amount, payment_method, payment_reference, status,
           recipient_name, recipient_email, recipient_phone, sender_name,
           personal_message, expires_at, issued_by, is_physical, serial_number
         ) VALUES (
           $1, 'value', NULL, $2, $2,
           $2, 'physical_voucher', NULL, 'active',
           NULL, NULL, NULL, NULL,
           NULL, $3, $4, TRUE, $5
         )
         ON CONFLICT (serial_number) WHERE serial_number IS NOT NULL DO NOTHING
         RETURNING *`,
        [code, amount, expiresAt, issuedBy, serialNumber]
      );

      if (insertRes.rows.length === 0) {
        // Serial number already exists (concurrent or repeated seed)
        return null;
      }

      const voucher = insertRes.rows[0];
      await client.query(
        `INSERT INTO voucher_transactions (voucher_id, action, amount, balance_after, note, performed_by)
         VALUES ($1, 'issued', $2, $2, $3, $4)`,
        [
          voucher.id,
          amount,
          note || `Physical bearer voucher issued (${serialNumber})`,
          issuedBy
        ]
      );

      return voucher;
    } catch (err) {
      // Retry on rare random voucher code collision
      if (err.code === '23505' && String(err.constraint || '').includes('code') && attempt < maxAttempts - 1) {
        continue;
      }
      throw err;
    }
  }

  throw new Error(`Could not generate a unique code for physical voucher ${serialNumber}`);
}

let stockPromise = null;

/**
 * Idempotently ensure the canonical 40 physical bearer salon vouchers exist in the database.
 * Existing records (whether active, partially redeemed, redeemed, frozen, or voided) are untouched.
 */
export async function ensurePhysicalVoucherStock({ force = false, issuedBy = null } = {}) {
  if (!force && stockPromise) return stockPromise;

  const task = (async () => {
    await ensureVoucherSchema();

    const canonicalSpecs = [];
    for (const tier of PHYSICAL_VOUCHER_TIERS) {
      for (let i = 1; i <= tier.quantity; i += 1) {
        canonicalSpecs.push({
          amount: tier.amount,
          serialNumber: buildSerialNumber(tier.prefix, i),
          tierName: tier.tierName
        });
      }
    }

    const allSerials = canonicalSpecs.map((s) => s.serialNumber);

    // Fast path: if all 40 canonical serials already exist, skip opening a transaction
    const countRes = await query(
      'SELECT COUNT(*)::int AS cnt FROM vouchers WHERE serial_number = ANY($1)',
      [allSerials]
    );
    if (countRes?.rows?.[0]?.cnt === canonicalSpecs.length) {
      return {
        createdCount: 0,
        existingCount: canonicalSpecs.length,
        totalExpected: canonicalSpecs.length,
        created: []
      };
    }

    const client = await getClient();

    try {
      await client.query('BEGIN');

      const existingRes = await client.query(
        'SELECT serial_number FROM vouchers WHERE serial_number = ANY($1)',
        [allSerials]
      );
      const existingSet = new Set(existingRes.rows.map((r) => r.serial_number));

      const created = [];
      for (const spec of canonicalSpecs) {
        if (existingSet.has(spec.serialNumber)) continue;
        const row = await insertPhysicalVoucherRow(client, {
          amount: spec.amount,
          serialNumber: spec.serialNumber,
          issuedBy,
          note: `Physical bearer voucher stock (${spec.serialNumber} · ${spec.tierName})`
        });
        if (row) created.push(row);
      }

      await client.query('COMMIT');
      return {
        createdCount: created.length,
        existingCount: existingSet.size,
        totalExpected: canonicalSpecs.length,
        created
      };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  })().catch((err) => {
    if (!force) stockPromise = null;
    throw err;
  });

  if (!force) stockPromise = task;
  return task;
}

/**
 * Create an additional batch of unnamed physical bearer vouchers for a given denomination.
 */
export async function createPhysicalVoucherBatch(client, {
  amount,
  quantity,
  expiresAt = null,
  issuedBy = null
}) {
  const prefix = formatPhysicalSerialPrefix(amount);

  // Lock matching physical serial rows to allocate next sequential numbers safely
  const existingRes = await client.query(
    `SELECT serial_number
     FROM vouchers
     WHERE is_physical = TRUE AND serial_number LIKE $1
     FOR UPDATE`,
    [`${prefix}-%`]
  );

  let maxSeq = 0;
  const pattern = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d+)$`);
  for (const row of existingRes.rows) {
    const match = String(row.serial_number || '').match(pattern);
    if (match) {
      const n = parseInt(match[1], 10);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }

  const created = [];
  for (let i = 1; i <= quantity; i += 1) {
    const serialNumber = buildSerialNumber(prefix, maxSeq + i);
    const voucher = await insertPhysicalVoucherRow(client, {
      amount,
      serialNumber,
      expiresAt,
      issuedBy,
      note: `Physical bearer voucher batch issued (${serialNumber})`
    });
    if (voucher) created.push(voucher);
  }

  return created;
}
