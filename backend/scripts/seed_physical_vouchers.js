import dotenv from 'dotenv';
dotenv.config();

import { query } from '../src/config/db.js';
import { ensurePhysicalVoucherStock, PHYSICAL_VOUCHER_TIERS } from '../src/utils/physicalVouchers.js';

async function run() {
  console.log('Ensuring physical voucher schema and canonical stock (40 vouchers)...');

  const result = await ensurePhysicalVoucherStock({ force: true });
  console.log(
    `Done: ${result.createdCount} newly created, ${result.existingCount} already existed (expected ${result.totalExpected}).`
  );

  const breakdown = await query(`
    SELECT
      initial_balance::numeric AS amount,
      COUNT(*)::int AS total_count,
      COUNT(*) FILTER (WHERE status = 'active' AND remaining_balance > 0)::int AS active_count,
      MIN(serial_number) AS first_serial,
      MAX(serial_number) AS last_serial
    FROM vouchers
    WHERE is_physical = TRUE
    GROUP BY initial_balance
    ORDER BY initial_balance ASC
  `);

  console.log('\nPhysical Voucher Stock Summary:');
  for (const row of breakdown.rows) {
    const amt = Number(row.amount);
    const tier = PHYSICAL_VOUCHER_TIERS.find((t) => t.amount === amt);
    console.log(
      `  ₦${amt.toLocaleString('en-NG').padStart(10)} | Qty: ${String(row.total_count).padStart(2)} (Active: ${String(row.active_count).padStart(2)}) | Serials: ${row.first_serial} .. ${row.last_serial} | ${tier?.tierName || 'Custom'}`
    );
  }

  process.exit(0);
}

run().catch((err) => {
  console.error('Failed to seed physical vouchers:', err);
  process.exit(1);
});
