import { getClient, pool } from '../src/config/database.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

/**
 * ORGANIZE CATALOGUE (Products & Services)
 * - Merges duplicate product ("Africa Print Jumbo Pants" -> "Jumbo African Print Pants")
 * - Consolidates apparel product categories into "Clothing & Sets"
 * - Standardizes product spelling/casing (Cappuccino, Icy, X2X, double spaces)
 * - Renames "Hairstyles & Braids" -> "Braid Add-Ons"
 * - Title-cases newer braid service names & "Eyebrow Shaping"
 * - Moves "Gel Polish on Nails" from "Nails - Stick On" to "Nails - Extras"
 * - Deactivates duplicate "Boho Knotless Braids - Small" (covered by "Knotless Boho Curls" with video)
 * - Simplifies "Nails - Acrylic" from 25 Length x Design combos into 4 Base Sets + Design Add-Ons in "Nails - Extras"
 *
 * All removals use soft-delete (is_active = false) so historical bookings/transactions stay intact.
 *
 * Run from backend/:
 *   node scripts/organize_catalogue.js           dry run (default)
 *   node scripts/organize_catalogue.js --apply   saves backup & applies in a transaction
 */

const APPLY = process.argv.includes('--apply');

const PRODUCT_RENAMES = [
  ['Big X2x Fur Duffle Bag - Bloody Red', 'Big X2X Fur Duffle Bag - Bloody Red'],
  ['Big X2x Fur Duffle Bag - Bubble Gum Pink', 'Big X2X Fur Duffle Bag - Bubble Gum Pink'],
  ['Big X2x Fur Duffle Bag - Cappuccino', 'Big X2X Fur Duffle Bag - Cappuccino'],
  ['Big X2x Fur Duffle Bag - Icy', 'Big X2X Fur Duffle Bag - Icy'],
  ['Big X2x Fur Duffle Bag - Money Green', 'Big X2X Fur Duffle Bag - Money Green'],
  ['Big X2x Fur Duffle Bag - Purple Daisy', 'Big X2X Fur Duffle Bag - Purple Daisy'],
  ['Big X2x Fur Duffle Bag - Sunrise', 'Big X2X Fur Duffle Bag - Sunrise'],
  ['Mini X2x Fur Duffle Bag - Bubble Gum', 'Mini X2X Fur Duffle Bag - Bubble Gum Pink'],
  ['Mini X2x Fur Duffle Bag - Burgundy', 'Mini X2X Fur Duffle Bag - Burgundy'],
  ['Mini X2x Fur Duffle Bag - Capuchino', 'Mini X2X Fur Duffle Bag - Cappuccino'],
  ['mini X2x Fur Duffle Bag - Ice', 'Mini X2X Fur Duffle Bag - Icy'],
  ['Mini X2x Fur Duffle Bag - Jet Black', 'Mini X2X Fur Duffle Bag - Jet Black'],
  ['Mini X2x Fur Duffle Bag - Money Green', 'Mini X2X Fur Duffle Bag - Money Green'],
  ['Mini X2x Fur Duffle Bag - Purple Daisy', 'Mini X2X Fur Duffle Bag - Purple Daisy'],
  ['Mini X2x Fur Duffle Bag - Sunrise Yellow', 'Mini X2X Fur Duffle Bag - Sunrise'],
  ['X-Tank Tops Plain  - White', 'X-Tank Tops Plain - White'],
];

const PRODUCT_CATEGORY_MERGE = ['African Prints', 'Clothing', 'Sets', 'X-clave'];

const SERVICE_RENAMES = [
  ['eyebrow shaping', 'Eyebrow Shaping'],
  ['French curls with bohos', 'French Curls with Bohos'],
  ['Fulani braid', 'Fulani Braids'],
  ['Ghana weaving shuku', 'Ghana Weaving Shuku'],
  ['Hybrid braid', 'Hybrid Braids'],
  ['Hybrid sew in', 'Hybrid Sew-In'],
  ['Knotless boho curls', 'Knotless Boho Curls'],
  ['Mohawk braid', 'Mohawk Braids'],
  ['Patewo bun', 'Patewo Bun'],
  ['Ponytail designs', 'Ponytail Designs'],
  ['Pop smoke braid', 'Pop Smoke Braids'],
  ['Stitches braid', 'Stitches Braids'],
  ['Acrylic Set (Short) - Plain', 'Acrylic Set - Short'],
  ['Acrylic Set (Medium) - Plain', 'Acrylic Set - Medium'],
  ['Acrylic Set (Long) - Plain', 'Acrylic Set - Long'],
  ['Acrylic Set (XL-XXL) - Plain', 'Acrylic Set - XL-XXL'],
];

const SERVICES_TO_DEACTIVATE = [
  'Boho Knotless Braids - Small',
  'Acrylic Set (Short) - 3D Design',
  'Acrylic Set (Short) - Chrome French',
  'Acrylic Set (Short) - French Tip',
  'Acrylic Set (Short) - Marble/Ombré',
  'Acrylic Set (Short) - Ombré',
  'Acrylic Set (Medium) - 3D Design',
  'Acrylic Set (Medium) - Chrome French',
  'Acrylic Set (Medium) - French Tip',
  'Acrylic Set (Medium) - Marble/Ombré',
  'Acrylic Set (Medium) - Ombré',
  'Acrylic Set (Long) - 3D Design',
  'Acrylic Set (Long) - Chrome French',
  'Acrylic Set (Long) - French Tip',
  'Acrylic Set (Long) - Marble/Ombré',
  'Acrylic Set (Long) - Ombré',
  'Acrylic Set (Long) - Plain Airbrush',
  'Acrylic Set (XL-XXL) - 3D Design',
  'Acrylic Set (XL-XXL) - Chrome French',
  'Acrylic Set (XL-XXL) - French Tip',
  'Acrylic Set (XL-XXL) - Ombré',
  'Acrylic Set (XL-XXL) - Patterns/3D Chrome',
];

const NAIL_ADDON_SERVICES = [
  { name: 'French Tip Add-On', price: 5000, duration: 20, max_duration: 30, category: 'Nails - Extras', description: 'French tip finish added to any acrylic or BIAB base set' },
  { name: 'Chrome French Add-On', price: 5000, duration: 25, max_duration: 35, category: 'Nails - Extras', description: 'Chrome French finish added to any base set' },
  { name: 'Ombré Add-On', price: 5000, duration: 25, max_duration: 35, category: 'Nails - Extras', description: 'Ombré gradient finish added to any base set' },
  { name: 'Marble / Ombré Add-On', price: 7000, duration: 30, max_duration: 45, category: 'Nails - Extras', description: 'Marble or ombré design finish added to any base set' },
  { name: 'Plain Airbrush Add-On', price: 7000, duration: 25, max_duration: 35, category: 'Nails - Extras', description: 'Plain airbrush finish added to any base set' },
];

async function run() {
  const { rows: products } = await pool.query('SELECT * FROM products WHERE is_active = true ORDER BY category, name');
  const { rows: services } = await pool.query('SELECT * FROM services WHERE is_active = true ORDER BY category, name');

  console.log('=== CATALOGUE ORGANIZATION PLAN ===');
  console.log(`Active products before: ${products.length}`);
  console.log(`Active services before: ${services.length}`);
  console.log(`- Product renames planned: ${PRODUCT_RENAMES.length}`);
  console.log(`- Product categories merged into "Clothing & Sets": ${PRODUCT_CATEGORY_MERGE.join(', ')}`);
  console.log(`- Duplicate product merge: "Africa Print Jumbo Pants" -> "Jumbo African Print Pants"`);
  console.log(`- Service renames planned: ${SERVICE_RENAMES.length}`);
  console.log(`- Service category rename: "Hairstyles & Braids" -> "Braid Add-Ons"`);
  console.log(`- Move "Gel Polish on Nails" -> "Nails - Extras"`);
  console.log(`- Redundant services to deactivate (soft): ${SERVICES_TO_DEACTIVATE.length}`);
  console.log(`- Nail design add-ons to ensure in "Nails - Extras": ${NAIL_ADDON_SERVICES.length}`);

  if (!APPLY) {
    console.log('\nDry run only — nothing was written. Re-run with --apply to apply.');
    await pool.end();
    return;
  }

  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const backupDir = path.resolve(__dirname, '../backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = path.join(backupDir, `catalogue-organize-${stamp}.json`);
  fs.writeFileSync(backupPath, JSON.stringify({ products, services }, null, 2));
  console.log(`\nBackup saved to ${backupPath}`);

  const client = await getClient();
  try {
    await client.query('BEGIN');

    // 1. Merge duplicate African Print Jumbo Pants
    const dupRes = await client.query(
      `SELECT id, stock_level FROM products WHERE is_active = true AND name = 'Africa Print Jumbo Pants'`
    );
    const keepRes = await client.query(
      `SELECT id, stock_level FROM products WHERE is_active = true AND name = 'Jumbo African Print Pants'`
    );
    if (dupRes.rows.length > 0 && keepRes.rows.length > 0) {
      const addStock = Number(dupRes.rows[0].stock_level || 0);
      await client.query(
        'UPDATE products SET stock_level = stock_level + $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
        [addStock, keepRes.rows[0].id]
      );
      await client.query(
        'UPDATE products SET is_active = false, updated_at = CURRENT_TIMESTAMP WHERE id = $1',
        [dupRes.rows[0].id]
      );
      console.log(`Merged Africa Print Jumbo Pants (+${addStock} stock) into Jumbo African Print Pants`);
    }

    // 2. Standardize product names
    for (const [oldName, newName] of PRODUCT_RENAMES) {
      await client.query(
        'UPDATE products SET name = $1, updated_at = CURRENT_TIMESTAMP WHERE is_active = true AND name = $2',
        [newName, oldName]
      );
    }

    // 3. Merge apparel categories into "Clothing & Sets"
    await client.query(
      `UPDATE products SET category = 'Clothing & Sets', updated_at = CURRENT_TIMESTAMP
       WHERE is_active = true AND category = ANY($1::text[])`,
      [PRODUCT_CATEGORY_MERGE]
    );

    // 4. Rename "Hairstyles & Braids" -> "Braid Add-Ons"
    await client.query(
      `UPDATE services SET category = 'Braid Add-Ons', updated_at = CURRENT_TIMESTAMP
       WHERE is_active = true AND category = 'Hairstyles & Braids'`
    );

    // 5. Move "Gel Polish on Nails" -> "Nails - Extras"
    await client.query(
      `UPDATE services SET category = 'Nails - Extras', updated_at = CURRENT_TIMESTAMP
       WHERE is_active = true AND name = 'Gel Polish on Nails'`
    );

    // 6. Standardize service names
    for (const [oldName, newName] of SERVICE_RENAMES) {
      await client.query(
        'UPDATE services SET name = $1, updated_at = CURRENT_TIMESTAMP WHERE is_active = true AND name = $2',
        [newName, oldName]
      );
    }

    // 7. Soft-deactivate duplicate & redundant acrylic combo services
    await client.query(
      `UPDATE services SET is_active = false, show_on_public = false, updated_at = CURRENT_TIMESTAMP
       WHERE is_active = true AND name = ANY($1::text[])`,
      [SERVICES_TO_DEACTIVATE]
    );

    // 8. Ensure clean Nail Design Add-On services exist
    for (const addon of NAIL_ADDON_SERVICES) {
      const exists = await client.query(
        'SELECT id FROM services WHERE LOWER(name) = LOWER($1) AND is_active = true',
        [addon.name]
      );
      if (exists.rows.length === 0) {
        await client.query(
          `INSERT INTO services (name, category, price, duration, max_duration, description, is_active, show_on_public)
           VALUES ($1, $2, $3, $4, $5, $6, true, true)`,
          [addon.name, addon.category, addon.price, addon.duration, addon.max_duration, addon.description]
        );
      }
    }

    await client.query('COMMIT');

    const afterP = await pool.query('SELECT COUNT(*)::int AS cnt FROM products WHERE is_active = true');
    const afterS = await pool.query('SELECT COUNT(*)::int AS cnt FROM services WHERE is_active = true');
    console.log(`\nApplied! Active products: ${afterP.rows[0].cnt} | Active services: ${afterS.rows[0].cnt}`);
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
