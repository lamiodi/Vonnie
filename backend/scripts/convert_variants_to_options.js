import { getClient, pool } from '../src/config/database.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

/**
 * CONVERT VARIANT SERVICES TO OPTIONS (7 Dec 2026)
 *
 * 69 services that differ only by size, length or finish ("Short Knotless
 * Braids - Big", "Acrylic Set (Long) - French Tip") become 16 styles, each with
 * those services as its options ("Knotless Braids" with "Short – Big").
 *
 * For each style the script
 *   1. finds its services by exact name, and stops if one is missing or duplicated;
 *   2. creates the style in the category of its first service, priced and timed
 *      from its options (lowest price, shortest to longest time);
 *   3. gives each option the price and time of its service, and a copy of its
 *      stock-product link (the service keeps its own, so cancelling an old
 *      booking still puts the stock back);
 *   4. copies the photos and videos of the service that has the most;
 *   5. retires the services (is_active = false): off the booking page and the
 *      Inventory list, names unchanged, so old bookings, receipts and reports
 *      read exactly as they do today.
 *
 * Nothing is deleted. Styles that already exist are left alone, so the script is
 * safe to re-run.
 *
 * Run from the backend/ folder. The backend must be the new one, because the old
 * one would sell a style at its lowest price (the new one adds the service_options
 * table when it starts):
 *   node scripts/convert_variants_to_options.js           dry run (default): prints the plan, writes nothing
 *   node scripts/convert_variants_to_options.js --apply   applies the plan (saves a backup to backups/ first)
 *
 * To undo, while nothing yet refers to the new styles: from the backup, set
 * is_active back to true for the 69 services and delete the 16 styles (their
 * options and copied media go with them).
 */

const APPLY = process.argv.includes('--apply');
const sameName = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
const naira = (n) => `₦${Number(n).toLocaleString('en-US')}`;

const mins = (n) => {
  const hours = Math.floor(n / 60);
  const rest = n % 60;
  if (!rest) return `${hours} ${hours === 1 ? 'hr' : 'hrs'}`;
  return hours ? `${hours} hr${hours === 1 ? '' : 's'} ${rest} min` : `${rest} min`;
};

// "3–4 hrs", or "1 hr 15 min–2 hrs" where the times are not whole hours
function timeRange(from, to) {
  if (from === to) return mins(from);
  if (from % 60 === 0 && to % 60 === 0) return `${from / 60}–${to / 60} hrs`;
  return `${mins(from)}–${mins(to)}`;
}

// ─────────────────────────────────────────────────────────────────────
// THE STYLES
// [service as it is named today, option name, price, shortest time, longest time]
// A service is matched by its exact name. Price and times (in minutes) are the
// agreed list: the script takes what the service is actually priced and timed at,
// and prints a warning wherever the two differ. Options run in this order.
// ─────────────────────────────────────────────────────────────────────
export const STYLES = [
  {
    name: 'Knotless Braids',
    description: 'Knotless braids in short or long, big, medium or small',
    options: [
      ['Short Knotless Braids - Big', 'Short – Big', 30000, 180, 240],
      ['Short Knotless Braids - Medium', 'Short – Medium', 35000, 210, 270],
      ['Short Knotless Braids - Small', 'Short – Small', 40000, 240, 300],
      ['Long Knotless Braids - Medium', 'Long – Medium', 50000, 300, 360],
      ['Long Knotless Braids - Small', 'Long – Small', 60000, 360, 420],
    ],
  },
  {
    name: 'Acrylic Set',
    description: 'Acrylic set: choose a length and a finish',
    options: [
      ['Acrylic Set (Short) - Plain', 'Short – Plain', 20000, 60, 75],
      ['Acrylic Set (Short) - French Tip', 'Short – French Tip', 25000, 90, 120],
      ['Acrylic Set (Short) - Ombré', 'Short – Ombré', 26000, 90, 120],
      ['Acrylic Set (Short) - Chrome French', 'Short – Chrome French', 25000, 90, 120],
      ['Acrylic Set (Short) - Marble/Ombré', 'Short – Marble/Ombré', 28000, 90, 120],
      ['Acrylic Set (Short) - 3D Design', 'Short – 3D Design', 33000, 120, 150],
      ['Acrylic Set (Medium) - Plain', 'Medium – Plain', 25000, 90, 120],
      ['Acrylic Set (Medium) - French Tip', 'Medium – French Tip', 30000, 120, 150],
      ['Acrylic Set (Medium) - Ombré', 'Medium – Ombré', 30000, 120, 150],
      ['Acrylic Set (Medium) - Chrome French', 'Medium – Chrome French', 29000, 120, 150],
      ['Acrylic Set (Medium) - Marble/Ombré', 'Medium – Marble/Ombré', 30000, 120, 150],
      ['Acrylic Set (Medium) - 3D Design', 'Medium – 3D Design', 35000, 150, 180],
      ['Acrylic Set (Long) - Plain', 'Long – Plain', 28000, 120, 150],
      ['Acrylic Set (Long) - Plain Airbrush', 'Long – Plain Airbrush', 35000, 150, 180],
      ['Acrylic Set (Long) - French Tip', 'Long – French Tip', 33000, 150, 180],
      ['Acrylic Set (Long) - Ombré', 'Long – Ombré', 33000, 150, 180],
      ['Acrylic Set (Long) - Chrome French', 'Long – Chrome French', 34000, 150, 180],
      ['Acrylic Set (Long) - Marble/Ombré', 'Long – Marble/Ombré', 35000, 150, 180],
      ['Acrylic Set (Long) - 3D Design', 'Long – 3D Design', 38000, 180, 210],
      ['Acrylic Set (XL-XXL) - Plain', 'XL-XXL – Plain', 30000, 150, 180],
      ['Acrylic Set (XL-XXL) - French Tip', 'XL-XXL – French Tip', 38000, 180, 210],
      ['Acrylic Set (XL-XXL) - Ombré', 'XL-XXL – Ombré', 38000, 180, 210],
      ['Acrylic Set (XL-XXL) - Chrome French', 'XL-XXL – Chrome French', 38000, 180, 210],
      ['Acrylic Set (XL-XXL) - 3D Design', 'XL-XXL – 3D Design', 40000, 210, 240],
      ['Acrylic Set (XL-XXL) - Patterns/3D Chrome', 'XL-XXL – Patterns/3D Chrome', 40000, 210, 240],
    ],
  },
  {
    name: 'Classic Lashes',
    description: 'Classic lash set, standard or custom',
    options: [
      ['Classic Lashes - Standard', 'Standard', 20000, 90, 120],
      ['Classic Lashes - Custom', 'Custom', 25000, 120, 150],
    ],
  },
  {
    name: 'Hybrid Lashes',
    description: 'Hybrid lash set, standard or custom',
    options: [
      ['Hybrid Lashes - Standard', 'Standard', 25000, 120, 150],
      ['Hybrid Lashes - Custom', 'Custom', 32000, 150, 180],
    ],
  },
  {
    name: 'Volume Lashes',
    description: 'Volume lash set: standard, open eyes, custom or custom mix',
    options: [
      ['Volume Lashes - Standard', 'Standard', 35000, 150, 180],
      ['Volume Lashes - Open Eyes', 'Open Eyes', 35000, 150, 180],
      ['Volume Lashes - Custom', 'Custom', 42000, 180, 210],
      ['Volume Lashes - Custom Mix', 'Custom Mix', 47000, 180, 210],
    ],
  },
  {
    name: 'BIAB',
    description: 'BIAB (builder gel) on natural nails, short or long',
    options: [
      ['BIAB - On Natural Nails', 'On Natural Nails', 30000, 60, 75],
      ['BIAB - Small/Medium Length', 'Small/Medium Length', 40000, 90, 120],
      ['BIAB - Longer Nails', 'Longer Nails', 45000, 120, 150],
    ],
  },
  {
    name: 'Acrylic Overlay',
    description: 'Acrylic overlay: short plain, short french tip, or patterns',
    options: [
      ['Acrylic Overlay - Short Plain', 'Short Plain', 15000, 60, 75],
      ['Acrylic Overlay - Short French Tip', 'Short French Tip', 20000, 90, 120],
      ['Acrylic Overlay - Patterns/Petals', 'Patterns/Petals', 25000, 90, 120],
    ],
  },
  {
    name: 'Stick On',
    description: 'Stick on nails: plain, french tip or chrome, short or long',
    options: [
      ['Stick On - Plain Short', 'Plain Short', 15000, 30, 45],
      ['Stick On - Plain Long', 'Plain Long', 20000, 30, 45],
      ['Stick On - French Tip Short', 'French Tip Short', 18000, 45, 60],
      ['Stick On - French Tip Long', 'French Tip Long', 23000, 45, 60],
      ['Stick On - Chrome Short', 'Chrome Short', 18000, 45, 60],
    ],
  },
  {
    name: 'Boho Application',
    description: 'Add-on: boho curls applied to braids',
    options: [
      ['Boho Application - Scanty', 'Scanty', 5000, 30, 60],
      ['Boho Application - Volume', 'Volume', 10000, 45, 75],
      ['Boho Application - Mega Volume', 'Mega Volume', 15000, 60, 90],
    ],
  },
  {
    name: 'Cornrow Weaving',
    description: 'Cornrow weaving, medium or small',
    options: [
      ['Cornrow Weaving - Medium', 'Medium', 5000, 60, 90],
      ['Cornrow Weaving - Small', 'Small', 7000, 90, 120],
    ],
  },
  {
    name: 'Extra Pattern',
    description: 'Add-on: extra pattern, simple or complex',
    options: [
      ['Extra Pattern - Simple', 'Simple', 5000, 30, 60],
      ['Extra Pattern - Complex', 'Complex', 10000, 60, 90],
    ],
  },
  {
    name: 'All Back Braids',
    description: 'All back braids, big, medium or small',
    options: [
      ['All Back Braids - Big', 'Big', 20000, 120, 150],
      ['All Back Braids - Big with Stitch', 'Big with Stitch', 25000, 150, 180],
      ['All Back Braids - Medium', 'Medium', 27000, 150, 180],
      ['All Back Braids - Small', 'Small', 30000, 180, 240],
    ],
  },
  {
    name: 'Bantu Knots',
    description: 'Bantu knots, plain or with a pattern base',
    options: [
      ['Bantu Knots - Standard', 'Standard', 30000, 180, 240],
      ['Bantu Knots - With Pattern Base', 'With Pattern Base', 45000, 240, 300],
    ],
  },
  {
    name: 'Jumbo Box Braids',
    description: 'Jumbo box braids, plain or with a pattern base',
    options: [
      ['Jumbo Box Braids - Standard', 'Standard', 30000, 180, 240],
      ['Jumbo Box Braids - With Pattern Base', 'With Pattern Base', 40000, 240, 300],
    ],
  },
  {
    name: 'Kinky Braids',
    description: 'Kinky braids, short or long',
    options: [
      ['Kinky Braids - Short Length', 'Short Length', 30000, 240, 300],
      ['Kinky Braids - Long Length', 'Long Length', 40000, 300, 360],
    ],
  },
  {
    name: 'Two Steps',
    description: 'Two steps braids, short or long',
    options: [
      ['Two Steps - Short (Shoulder Length)', 'Short – Shoulder Length', 30000, 180, 240],
      ['Two Steps - Short (Bra Length)', 'Short – Bra Length', 35000, 180, 240],
      ['Two Steps - Long Length', 'Long Length', 40000, 240, 300],
    ],
  },
];

// ─────────────────────────────────────────────────────────────────────
// PLANNING
// `services` is every row of services; `links` every stock link with its product
// name; `images` the media rows; `storedOptions` the stored options of any
// service already named like a style.
// ─────────────────────────────────────────────────────────────────────
export function buildPlan({ services, links, images, storedOptions = {} }) {
  const plan = { styles: [], done: [], warnings: [], conflicts: [] };
  const claimed = new Map(); // service id -> the style that has it
  const linksOf = new Map();
  for (const link of links) {
    const key = String(link.service_id);
    if (!linksOf.has(key)) linksOf.set(key, []);
    linksOf.get(key).push(link);
  }
  const mediaOf = new Map();
  for (const image of images) {
    const key = String(image.service_id);
    mediaOf.set(key, (mediaOf.get(key) || 0) + 1);
  }

  for (const style of STYLES) {
    const problems = [];
    const sources = [];
    for (const [sourceName] of style.options) {
      const hits = services.filter((s) => sameName(s.name, sourceName));
      if (!hits.length) {
        problems.push(`"${style.name}": there is no service named "${sourceName}"`);
      } else if (hits.length > 1) {
        problems.push(`"${style.name}": ${hits.length} services are named "${sourceName}"`);
      } else if (claimed.has(String(hits[0].id))) {
        problems.push(`"${hits[0].name}" is listed under both "${claimed.get(String(hits[0].id))}" and "${style.name}"`);
      } else {
        claimed.set(String(hits[0].id), style.name);
        sources.push(hits[0]);
      }
    }
    if (problems.length) {
      plan.conflicts.push(...problems);
      continue;
    }

    const allRetired = sources.every((s) => s.is_active === false);
    const existing = services.filter((s) => sameName(s.name, style.name));
    if (existing.length) {
      if (allRetired) {
        const count = (storedOptions[String(existing[0].id)] || []).filter((o) => o.is_active !== false).length;
        plan.done.push(`"${style.name}" already exists with ${count} option(s), and its ${sources.length} service(s) are retired`);
      } else {
        plan.conflicts.push(`"${style.name}" already exists while its services are still active; not overwriting it`);
      }
      continue;
    }
    if (!sources.every((s) => s.is_active !== false)) {
      plan.conflicts.push(`"${style.name}": its services are not all active, and the style does not exist`);
      continue;
    }

    const options = style.options.map(([sourceName, optionName, price, duration, maxDuration], i) => {
      const source = sources[i];
      const own = linksOf.get(String(source.id)) || [];
      if (own.length > 1) problems.push(`"${source.name}" uses ${own.length} stock products, and an option can hold one`);

      // What the service sells for today always wins over the agreed list
      const live = {
        price: Number(source.price),
        duration: Number(source.duration),
        maxDuration: Number(source.max_duration || source.duration),
      };
      if (live.price !== price || live.duration !== duration || live.maxDuration !== maxDuration) {
        plan.warnings.push(
          `"${source.name}" is ${naira(live.price)} for ${timeRange(live.duration, live.maxDuration)} on the live catalogue; `
          + `the agreed list says ${naira(price)} for ${timeRange(duration, maxDuration)}. The live values are used.`
        );
      }
      return {
        name: optionName,
        ranking: i + 1,
        sourceId: source.id,
        sourceName: source.name,
        price: live.price,
        duration: live.duration,
        maxDuration: live.maxDuration,
        productId: own[0] ? own[0].product_id : null,
        productQuantity: own[0] ? Math.max(1, parseInt(own[0].quantity_required, 10) || 1) : 1,
        productName: own[0] ? own[0].product_name : null,
      };
    });
    if (problems.length) {
      plan.conflicts.push(...problems);
      continue;
    }

    const categories = [...new Set(sources.map((s) => s.category).filter(Boolean))];
    if (categories.length > 1) {
      plan.warnings.push(`"${style.name}": its services sit in ${categories.length} categories (${categories.join(', ')}); the style goes in "${sources[0].category}"`);
    }

    // The service with the most photos and videos lends them to the style
    const withMedia = sources.filter((s) => mediaOf.has(String(s.id)));
    withMedia.sort((a, b) => mediaOf.get(String(b.id)) - mediaOf.get(String(a.id)));
    const mediaSource = withMedia[0] || null;
    const sourceImages = mediaSource ? images.filter((img) => String(img.service_id) === String(mediaSource.id)) : [];
    const primary = sourceImages.find((img) => img.is_primary) || sourceImages[0];

    plan.styles.push({
      name: style.name,
      description: style.description,
      category: sources[0].category || null,
      showOnPublic: sources[0].show_on_public !== false,
      price: Math.min(...options.map((o) => o.price)),
      duration: Math.min(...options.map((o) => o.duration)),
      maxDuration: Math.max(...options.map((o) => o.maxDuration)),
      imageUrl: (mediaSource && mediaSource.image_url) || (primary && primary.image_url) || null,
      mediaSourceId: mediaSource ? mediaSource.id : null,
      mediaSourceName: mediaSource ? mediaSource.name : null,
      mediaCount: mediaSource ? mediaOf.get(String(mediaSource.id)) : 0,
      options,
      retire: sources.map((s) => s.id),
    });
  }

  return plan;
}

// What the live tables must look like once the plan has been applied
export function verify(plan, { services, storedOptions = {} }) {
  const issues = [];
  const byId = new Map(services.map((s) => [String(s.id), s]));
  const optionCount = plan.styles.reduce((n, s) => n + s.options.length, 0);

  for (const style of plan.styles) {
    const row = services.find((s) => sameName(s.name, style.name));
    if (!row) {
      issues.push(`MISSING   style "${style.name}"`);
      continue;
    }
    if (row.is_active === false) issues.push(`INACTIVE  style "${style.name}"`);

    const stored = (storedOptions[String(row.id)] || [])
      .filter((o) => o.is_active !== false)
      .sort((a, b) => a.ranking - b.ranking);
    if (stored.length !== style.options.length) {
      issues.push(`MISMATCH  "${style.name}" has ${stored.length} option(s), expected ${style.options.length}`);
    }
    style.options.forEach((expected, i) => {
      const found = stored[i];
      if (!found) return;
      if (found.name !== expected.name) issues.push(`MISMATCH  "${style.name}" option ${i + 1} is "${found.name}", expected "${expected.name}"`);
      else if (Number(found.price) !== expected.price) issues.push(`MISMATCH  "${style.name} – ${expected.name}" is ${naira(found.price)}, expected ${naira(expected.price)}`);
    });
  }

  for (const style of plan.styles) {
    style.options.forEach((o) => {
      const row = byId.get(String(o.sourceId));
      if (!row) issues.push(`MISSING   service "${o.sourceName}"`);
      else if (row.is_active !== false) issues.push(`ACTIVE    "${o.sourceName}" should be retired`);
      else if (row.name !== o.sourceName) issues.push(`RENAMED   "${o.sourceName}" is now "${row.name}"`);
    });
  }

  return { issues, optionCount };
}

// ─────────────────────────────────────────────────────────────────────
// APPLYING
// `client` is anything with a .query(sql, params), inside a transaction.
// ─────────────────────────────────────────────────────────────────────
export async function applyPlan(client, plan) {
  for (const style of plan.styles) {
    const inserted = await client.query(
      `INSERT INTO services (name, description, price, duration, max_duration, category, image_url, show_on_public)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [style.name, style.description, style.price, style.duration, style.maxDuration, style.category, style.imageUrl, style.showOnPublic]
    );
    const serviceId = inserted.rows[0].id;

    for (const option of style.options) {
      await client.query(
        `INSERT INTO service_options (service_id, name, price, duration, max_duration, ranking, product_id, product_quantity)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [serviceId, option.name, option.price, option.duration, option.maxDuration, option.ranking, option.productId, option.productQuantity]
      );
    }

    if (style.mediaSourceId) {
      await client.query(
        `INSERT INTO service_images (service_id, image_url, ranking, caption, alt_text, is_primary, media_type)
         SELECT $1, image_url, ranking, caption, alt_text, is_primary, media_type
         FROM service_images WHERE service_id = $2
         ORDER BY ranking, created_at`,
        [serviceId, style.mediaSourceId]
      );
    }

    await client.query(
      'UPDATE services SET is_active = false, updated_at = CURRENT_TIMESTAMP WHERE id = ANY($1::uuid[])',
      [style.retire]
    );
  }
}

async function saveBackup(client) {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `catalogue-options-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);

  const backup = { saved_at: new Date().toISOString(), taken_by: 'convert_variants_to_options.js' };
  for (const table of ['services', 'service_products', 'service_images', 'service_options']) {
    backup[table] = (await client.query(`SELECT * FROM ${table}`)).rows;
  }
  fs.writeFileSync(file, JSON.stringify(backup, null, 2));
  return file;
}

const countBy = (rows) => rows.map((r) => `${r.count} ${r.status}`).join(', ');

async function readHistory(client, serviceIds) {
  const empty = { bookingLines: 0, bookings: 0, saleLines: 0, vouchers: [] };
  if (!serviceIds.length) return empty;

  const booking = (await client.query(
    'SELECT COUNT(*)::int AS lines, COUNT(DISTINCT booking_id)::int AS bookings FROM booking_services WHERE service_id = ANY($1::uuid[])',
    [serviceIds]
  )).rows[0];
  const sale = (await client.query(
    'SELECT COUNT(*)::int AS lines FROM pos_transaction_items WHERE service_id = ANY($1::uuid[])',
    [serviceIds]
  )).rows[0];
  const vouchers = (await client.query(
    'SELECT status, COUNT(*)::int AS count FROM vouchers WHERE service_id = ANY($1::uuid[]) GROUP BY status ORDER BY status',
    [serviceIds]
  )).rows;
  return { bookingLines: booking.lines, bookings: booking.bookings, saleLines: sale.lines, vouchers };
}

// Reads the tables the plan is built from. `withOptions` is false when the
// service_options table does not exist yet (the new backend is not live).
async function readCatalogue(client, withOptions) {
  const services = (await client.query('SELECT * FROM services ORDER BY category, name')).rows;
  const links = (await client.query(`
    SELECT sp.service_id, sp.product_id, sp.quantity_required, p.name AS product_name
    FROM service_products sp
    JOIN products p ON p.id = sp.product_id
    ORDER BY sp.created_at`)).rows;
  const images = (await client.query('SELECT service_id, image_url, ranking, is_primary FROM service_images ORDER BY ranking, created_at')).rows;

  const storedOptions = {};
  if (withOptions) {
    const rows = (await client.query(`
      SELECT so.service_id, so.name, so.price, so.is_active, so.ranking
      FROM service_options so
      JOIN services s ON s.id = so.service_id
      WHERE LOWER(TRIM(s.name)) = ANY($1::text[])
      ORDER BY so.ranking, so.created_at`, [STYLES.map((s) => s.name.toLowerCase())])).rows;
    for (const row of rows) {
      const key = String(row.service_id);
      if (!storedOptions[key]) storedOptions[key] = [];
      storedOptions[key].push(row);
    }
  }
  return { services, links, images, storedOptions };
}

const isShown = (s) => s.is_active !== false && s.show_on_public !== false;

function printPlan(plan, catalogue, history) {
  const retiring = new Set(plan.styles.flatMap((s) => s.retire.map(String)));
  const section = (title, rows) => {
    console.log(`\n${title} (${rows.length})`);
    rows.forEach((r) => console.log(`  ${r}`));
  };

  console.log(`\nNEW STYLES (${plan.styles.length})`);
  for (const style of plan.styles) {
    console.log(`\n  ${style.name}  [${style.category}]  ${style.options.length} option(s), from ${naira(style.price)}, ${timeRange(style.duration, style.maxDuration)}`);
    for (const o of style.options) {
      const stock = o.productName ? `   stock: ${o.productName} x${o.productQuantity}` : '';
      console.log(`     ${String(o.ranking).padStart(2)}. ${o.name.padEnd(26)} ${naira(o.price).padEnd(10)} ${timeRange(o.duration, o.maxDuration).padEnd(26)} ${o.sourceName}${stock}`);
    }
    if (style.mediaSourceName) console.log(`     photos and videos: copied from "${style.mediaSourceName}" (${style.mediaCount})`);
  }

  const cardsBefore = catalogue.services.filter(isShown).length;
  const cardsAfter = catalogue.services.filter((s) => isShown(s) && !retiring.has(String(s.id))).length + plan.styles.filter((s) => s.showOnPublic).length;
  const withMedia = catalogue.images.filter((img) => retiring.has(String(img.service_id))).length;
  const other = catalogue.services.filter((s) => s.is_active !== false && !retiring.has(String(s.id))).length;

  console.log(`\nWHAT CHANGES`);
  console.log(`  ${retiring.size} service(s) retired: off the booking page and the Inventory list. Names unchanged, nothing deleted.`);
  console.log(`  Booking page: ${cardsBefore} card(s) now, ${cardsAfter} after.`);
  console.log(`  ${other} other active service(s), all products and all stock are left as they are.`);
  console.log(`  Photos and videos: ${withMedia ? `${withMedia} of the retiring services have them; copied as listed above` : 'none of the retiring services has any, so nothing is copied'}.`);
  console.log(
    `  History keeps today's names: ${history.bookingLines} booking line(s) in ${history.bookings} booking(s), `
    + `${history.saleLines} sale line(s), ${history.vouchers.reduce((n, v) => n + v.count, 0)} voucher(s)`
    + `${history.vouchers.length ? ` (${countBy(history.vouchers)})` : ''} for the retiring services.`
  );

  section('ALREADY CONVERTED - left alone', plan.done);
  section('WARNINGS', plan.warnings);
  section('CONFLICTS', plan.conflicts);
}

/**
 * Plan the conversion against the catalogue the client is connected to, and
 * apply it when `apply` is set. Returns the process exit code.
 */
export async function run(client, { apply = false, backup = saveBackup } = {}) {
  const hasOptionsTable = (await client.query(`SELECT to_regclass('service_options') IS NOT NULL AS present`)).rows[0].present;
  const catalogue = await readCatalogue(client, hasOptionsTable);
  const plan = buildPlan(catalogue);
  const retiring = plan.styles.flatMap((s) => s.retire);

  printPlan(plan, catalogue, await readHistory(client, retiring));

  if (!apply) {
    console.log('\nDry run only - nothing was written.');
    console.log('To apply, once the new backend and frontend are live, run from the backend/ folder:');
    console.log('  node scripts/convert_variants_to_options.js --apply');
    return plan.conflicts.length ? 1 : 0;
  }
  if (plan.conflicts.length) {
    console.error('\nNothing applied: resolve the conflicts above first.');
    return 1;
  }
  if (!plan.styles.length) {
    console.log('\nNothing to do: every style is already converted.');
    return 0;
  }
  if (!hasOptionsTable) {
    console.error('\nNothing applied: the service_options table does not exist yet, so the new backend is not live.');
    console.error('Deploy the backend first. It adds the table when it starts.');
    return 1;
  }

  console.log(`\nBackup saved to ${await backup(client)}`);

  await client.query('BEGIN');
  try {
    await applyPlan(client, plan);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('\nConversion failed and was rolled back:', error.stack || error.message);
    return 1;
  }

  console.log(`\nApplied: ${plan.styles.length} style(s) with ${plan.styles.reduce((n, s) => n + s.options.length, 0)} option(s); ${retiring.length} service(s) retired.`);

  // Read back and check the live tables against the plan
  const after = await readCatalogue(client, true);
  const { issues } = verify(plan, after);
  console.log(`\nCHECK AFTER APPLY: ${issues.length} problem(s)`);
  issues.forEach((i) => console.log(`  ${i}`));
  console.log(`\nBooking page now shows ${after.services.filter(isShown).length} card(s).`);
  return issues.length ? 1 : 0;
}

async function main() {
  const client = await getClient();
  try {
    return await run(client, { apply: APPLY });
  } catch (error) {
    console.error('\nConversion did not run:', error.stack || error.message);
    return 1;
  } finally {
    client.release();
    await pool.end();
  }
}

// Runs only when started from the command line, so tests can import the rest
const thisFile = fileURLToPath(import.meta.url);
const startedFile = process.argv[1] ? path.resolve(process.argv[1]) : null;
const isDirectRun = startedFile && (process.platform === 'win32' ? startedFile.toLowerCase() === thisFile.toLowerCase() : startedFile === thisFile);
if (isDirectRun) process.exitCode = await main();
