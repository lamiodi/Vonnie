import { getClient, pool } from '../src/config/database.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

/**
 * SHOW ALL ACTIVE SERVICES ON PUBLIC BOOKING
 * Ensures `show_on_public` column exists and sets `show_on_public = true`
 * for every active service so all salon categories (Braids, Lashes, Nails,
 * Pedicure, Haircare, Barbing) appear on /public-booking.
 *
 * Run from backend/:
 *   node scripts/show_all_public_services.js           dry run (default)
 *   node scripts/show_all_public_services.js --apply   saves backup & applies
 */

const APPLY = process.argv.includes('--apply');

async function run() {
  const { rows: cols } = await pool.query(`
    SELECT column_name FROM information_schema.columns
    WHERE table_name = 'services' AND column_name = 'show_on_public'
  `);
  const hasCol = cols.length > 0;

  const { rows: activeServices } = await pool.query(`
    SELECT id, name, category, ${hasCol ? 'COALESCE(show_on_public, true) AS show_on_public' : 'true AS show_on_public'}
    FROM services
    WHERE is_active = true
    ORDER BY category, name
  `);

  const hidden = activeServices.filter((s) => s.show_on_public === false);

  console.log('=== SHOW ALL PUBLIC SERVICES ===');
  console.log(`Total active services: ${activeServices.length}`);
  console.log(`Currently hidden from /public-booking: ${hidden.length}`);
  console.log(`Already shown on /public-booking: ${activeServices.length - hidden.length}`);

  if (!APPLY) {
    console.log('\nDry run only — nothing was written. Re-run with --apply to make all active services public.');
    await pool.end();
    return;
  }

  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const backupDir = path.resolve(__dirname, '../backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = path.join(backupDir, `all-public-services-${stamp}.json`);
  fs.writeFileSync(backupPath, JSON.stringify(activeServices, null, 2));
  console.log(`\nBackup saved to ${backupPath}`);

  const client = await getClient();
  try {
    await client.query('BEGIN');
    if (!hasCol) {
      await client.query('ALTER TABLE services ADD COLUMN IF NOT EXISTS show_on_public BOOLEAN DEFAULT true');
    }
    const res = await client.query(
      'UPDATE services SET show_on_public = true, updated_at = CURRENT_TIMESTAMP WHERE is_active = true'
    );
    await client.query('COMMIT');
    console.log(`Applied! ${res.rowCount} active service(s) are now visible on /public-booking.`);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Rolled back due to error:', err);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
