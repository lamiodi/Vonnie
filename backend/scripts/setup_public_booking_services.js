import { getClient, pool } from '../src/config/database.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

/**
 * PUBLIC BOOKING CATALOGUE SETUP
 * Ensures the 13 featured braid/ponytail styles exist and sets `show_on_public`
 * to TRUE only for those 13 services (and FALSE for all other active services).
 *
 * Prices and durations for the 11 newly created services are starting estimates
 * aligned with neighbouring styles and can be adjusted in the Services UI.
 *
 * Run from the backend/ folder:
 *   node scripts/setup_public_booking_services.js           dry run (default): prints the plan, writes nothing
 *   node scripts/setup_public_booking_services.js --apply   applies the plan (saves a backup to backups/ first)
 */

const APPLY = process.argv.includes('--apply');
const k = (n) => n * 1000;
const fmt = (n) => Number(n).toLocaleString('en-US');
const sameName = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

// The 13 styles to show on /public-booking.
// Existing matches in DB: "Two Ponytails", "Lemonade Braids".
// The other 11 will be created if missing.
const PUBLIC_STYLES = [
  { name: 'Knotless boho curls', price: k(70), duration: 360, max_duration: 420, category: 'Knotless Braids', description: 'Knotless braids with boho curls' },
  { name: 'Fulani braid', price: k(40), duration: 240, max_duration: 300, category: 'Other Braids', description: 'Fulani cornrow and braid style' },
  { name: 'Hybrid sew in', price: k(50), duration: 240, max_duration: 300, category: 'Hybrid Braids', description: 'Hybrid braid and sew-in install' },
  { name: 'Two Ponytails', price: k(30), duration: 120, max_duration: 150, category: 'Ponytail', description: 'Two sleek ponytails' },
  { name: 'Ghana weaving shuku', price: k(35), duration: 210, max_duration: 270, category: 'Other Braids', description: 'Ghana weaving shuku style' },
  { name: 'Ponytail designs', price: k(30), duration: 120, max_duration: 150, category: 'Ponytail', description: 'Custom ponytail braid designs' },
  { name: 'French curls with bohos', price: k(60), duration: 360, max_duration: 420, category: 'Other Braids', description: 'French curl braids with boho strands' },
  { name: 'Pop smoke braid', price: k(35), duration: 180, max_duration: 240, category: 'Other Braids', description: 'Pop smoke stitch braids' },
  { name: 'Stitches braid', price: k(30), duration: 180, max_duration: 240, category: 'Other Braids', description: 'Neat stitch braids' },
  { name: 'Lemonade Braids', price: k(40), duration: 300, max_duration: 360, category: 'Other Braids', description: 'Side-swept lemonade braids' },
  { name: 'Mohawk braid', price: k(35), duration: 180, max_duration: 240, category: 'Other Braids', description: 'Braided mohawk style' },
  { name: 'Patewo bun', price: k(35), duration: 210, max_duration: 270, category: 'Other Braids', description: 'Patewo cornrows styled into a bun' },
  { name: 'Hybrid braid', price: k(50), duration: 300, max_duration: 360, category: 'Hybrid Braids', description: 'Half cornrow, half knotless hybrid braid' },
];

async function run() {
  const { rows: cols } = await pool.query(`
    SELECT column_name FROM information_schema.columns
    WHERE table_name = 'services' AND column_name = 'show_on_public'
  `);
  const hasShowOnPublicCol = cols.length > 0;

  const selectCols = hasShowOnPublicCol
    ? 'id, name, category, price, duration, max_duration, is_active, show_on_public'
    : 'id, name, category, price, duration, max_duration, is_active, true AS show_on_public';

  const { rows: allServices } = await pool.query(`
    SELECT ${selectCols} FROM services WHERE is_active = true ORDER BY category, name
  `);

  const toCreate = [];
  const existingPublic = [];
  const toMakePublic = [];

  for (const target of PUBLIC_STYLES) {
    const match = allServices.find((s) => sameName(s.name, target.name));
    if (!match) {
      toCreate.push(target);
    } else {
      existingPublic.push(match);
      if (match.show_on_public === false || !hasShowOnPublicCol) {
        toMakePublic.push(match);
      }
    }
  }

  const publicIds = new Set(existingPublic.map((s) => s.id));
  const toHide = allServices.filter((s) => !publicIds.has(s.id) && s.show_on_public !== false);

  console.log('=== PUBLIC BOOKING CATALOGUE SETUP ===');
  console.log(`show_on_public column exists: ${hasShowOnPublicCol ? 'YES' : 'NO (will be added on --apply)'}`);
  console.log(`\nEXISTING MATCHED STYLES (${existingPublic.length}):`);
  existingPublic.forEach((s) => {
    console.log(`  [KEEP] ${s.name} (${s.category}) — ₦${fmt(s.price)}, ${s.duration}-${s.max_duration} min`);
  });

  console.log(`\nNEW SERVICES TO CREATE (${toCreate.length}):`);
  toCreate.forEach((s) => {
    console.log(`  [CREATE] ${s.name} (${s.category}) — ₦${fmt(s.price)}, ${s.duration}-${s.max_duration} min`);
  });

  console.log(`\nPUBLIC VISIBILITY CHANGES:`);
  console.log(`  Will show on /public-booking: ${existingPublic.length + toCreate.length} services`);
  console.log(`  Will hide from /public-booking: ${toHide.length} other active services`);

  if (!APPLY) {
    console.log('\nDry run only — nothing was written. Re-run with --apply to apply this plan.');
    await pool.end();
    return;
  }

  // Save backup before mutating
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const backupDir = path.resolve(__dirname, '../backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = path.join(backupDir, `public-services-${stamp}.json`);
  fs.writeFileSync(backupPath, JSON.stringify(allServices, null, 2));
  console.log(`\nBackup saved to ${backupPath}`);

  const client = await getClient();
  try {
    await client.query('BEGIN');

    if (!hasShowOnPublicCol) {
      await client.query(`ALTER TABLE services ADD COLUMN IF NOT EXISTS show_on_public BOOLEAN DEFAULT true`);
    }

    const createdIds = [];
    for (const svc of toCreate) {
      const { rows } = await client.query(
        `INSERT INTO services (name, category, price, duration, max_duration, description, is_active, show_on_public)
         VALUES ($1, $2, $3, $4, $5, $6, true, true)
         RETURNING id, name`,
        [svc.name, svc.category, svc.price, svc.duration, svc.max_duration, svc.description]
      );
      createdIds.push(rows[0].id);
      console.log(`  Created: ${rows[0].name} (${rows[0].id})`);
    }

    const keepPublicIds = [...existingPublic.map((s) => s.id), ...createdIds];
    await client.query(`UPDATE services SET show_on_public = false WHERE is_active = true`);
    if (keepPublicIds.length > 0) {
      await client.query(
        `UPDATE services SET show_on_public = true WHERE id = ANY($1::uuid[])`,
        [keepPublicIds]
      );
    }

    await client.query('COMMIT');
    console.log(`\nApplied! ${keepPublicIds.length} services are now public; ${toHide.length} hidden.`);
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
