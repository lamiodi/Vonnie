import { getClient, pool } from '../src/config/database.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

/**
 * PRICE LIST UPDATE (30 Nov 2026)
 * Syncs `services` (and the POS mirror products that track the lash services)
 * with the latest Vonne X2X price list: hairstyles, lashes and nails.
 *
 * Every change is matched by name, so the script is safe to re-run: anything
 * that is already correct is skipped.
 *
 * Run from the backend/ folder:
 *   node scripts/apply_price_list_update.js           dry run (default): prints the plan, writes nothing
 *   node scripts/apply_price_list_update.js --apply   applies the plan (saves a backup to backups/ first)
 */

const APPLY = process.argv.includes('--apply');
const k = (n) => n * 1000;
const fmt = (n) => Number(n).toLocaleString('en-US');
const sameName = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

// ─────────────────────────────────────────────────────────────────────
// PRICE CHANGES TO EXISTING SERVICES
// `was` guards against overwriting a price someone changed by hand in the meantime.
// ─────────────────────────────────────────────────────────────────────
const SERVICE_PRICE_UPDATES = [
  // Hairstyles
  { name: 'Long Knotless Braids - Medium', was: k(40), price: k(50) },
  { name: 'Patewo Braids', was: k(40), price: k(35) },
  { name: 'Lemonade Braids', was: k(55), price: k(40) },
  { name: 'Bantu Knots - Standard', was: k(35), price: k(30) },
  { name: 'Half Hybrid Braids', was: k(50), price: k(45) },
  { name: 'Regular Wash', was: k(5), price: k(6) },
  { name: 'Intense Care', was: k(15), price: k(17) },
  // Lashes
  { name: 'Classic Lashes - Standard', was: k(15), price: k(20) },
  { name: 'Hybrid Lashes - Standard', was: k(20), price: k(25) },
  { name: 'Hybrid Lashes - Custom', was: k(28), price: k(32) },
  { name: 'Volume Lashes - Standard', was: k(30), price: k(35) },
  { name: 'Volume Lashes - Open Eyes', was: k(30), price: k(35) },
  { name: 'Volume Lashes - Custom', was: k(35), price: k(42) },
  { name: 'Volume Lashes - Custom Mix', was: k(38), price: k(47) },
  { name: 'Mega Volume - Standard', was: k(35), price: k(42) },
];

// POS mirror products that track lash services 1:1 (see service_products) keep the service price
const MIRROR_PRODUCT_PRICE_UPDATES = SERVICE_PRICE_UPDATES
  .filter((u) => /lashes/i.test(u.name) || /^mega volume/i.test(u.name))
  .map((u) => ({ ...u, name: `${u.name} (Product)` }));

// ─────────────────────────────────────────────────────────────────────
// NEW SERVICES
// Durations are estimates in the style of the neighbouring services
// (duration / max_duration in minutes) and can be adjusted in the services UI.
// ─────────────────────────────────────────────────────────────────────
const NEW_SERVICES = [
  // Hairstyles
  { name: 'Short Knotless Braids - Medium', price: k(35), duration: 210, max_duration: 270, category: 'Knotless Braids', description: 'Short length medium size knotless braids' },
  { name: 'Boho Knotless Braids - Small', price: k(70), duration: 420, max_duration: 480, category: 'Knotless Braids', description: 'Small knotless braids with boho curls' },
  { name: 'Boho on Knotless', price: k(10), duration: 60, max_duration: 90, category: 'Hairstyles & Braids', description: 'Add-on: Boho on knotless braids' },
  { name: 'Boho on Weaving', price: k(5), duration: 30, max_duration: 60, category: 'Hairstyles & Braids', description: 'Add-on: Boho on weaving' },
  { name: 'All Back Braids - Medium', price: k(27), duration: 150, max_duration: 180, category: 'Other Braids', description: 'Medium all back cornrows' },
  { name: 'Two Steps - Short (Shoulder Length)', price: k(30), duration: 180, max_duration: 240, category: 'Other Braids', description: 'Short length (shoulder length) two steps braids' },
  // Lashes
  { name: 'Vee Set (+Bottom Lash)', price: k(35), duration: 180, max_duration: 210, category: 'Lashes', description: 'Vee set with bottom lash' },
  { name: 'Saaz Set (+Bottom Lash)', price: k(55), duration: 210, max_duration: 240, category: 'Lashes', description: 'Saaz set with bottom lash' },
  { name: 'Extra Style/Effect', price: k(5), duration: 15, max_duration: 30, category: 'Lashes', description: 'Add-on: Extra style or effect' },
  { name: 'Bottom Lashes', price: k(10), duration: 30, max_duration: 45, category: 'Lashes', description: 'Add-on: Bottom lashes' },
];

// The list now splits two steps (short) into bra length 35k / shoulder length 30k
const SERVICE_RENAMES = [
  { from: 'Two Steps - Short Length', to: 'Two Steps - Short (Bra Length)' },
];

const SERVICE_CATEGORY_UPDATES = [
  { name: 'Hair Masque & Steam', category: 'Hair Care' },  // listed under Hair Care on the price list
  { name: 'eyebrow shaping', category: 'Lashes' },          // was typed as "lashes", which showed up as a separate category
];

// ─────────────────────────────────────────────────────────────────────
// THE PRICE LIST
// [group, line as written on the list, service name, price]
// Lines priced "from" (40k+) or as a range (30k-33k) are stored at their starting price.
// ─────────────────────────────────────────────────────────────────────
const PRICE_LIST = [
  // Nails - acrylic sets
  ['Nails', 'SHORT (0-1 magnet): Plain / almond', 'Acrylic Set (Short) - Plain', k(20)],
  ['Nails', 'SHORT: French tip', 'Acrylic Set (Short) - French Tip', k(25)],
  ['Nails', 'SHORT: Chrome Frenchtip', 'Acrylic Set (Short) - Chrome French', k(25)],
  ['Nails', 'SHORT: Plain ombré', 'Acrylic Set (Short) - Ombré', k(26)],
  ['Nails', 'SHORT: Plain marble / marble ombré', 'Acrylic Set (Short) - Marble/Ombré', k(28)],
  ['Nails', 'SHORT: 3D design', 'Acrylic Set (Short) - 3D Design', k(33)],
  ['Nails', 'MEDIUM (2-3 magnet): Plain / almond', 'Acrylic Set (Medium) - Plain', k(25)],
  ['Nails', 'MEDIUM: Frenchtip', 'Acrylic Set (Medium) - French Tip', k(30)],
  ['Nails', 'MEDIUM: Chrome Frenchtip', 'Acrylic Set (Medium) - Chrome French', k(29)],
  ['Nails', 'MEDIUM: Plain ombré', 'Acrylic Set (Medium) - Ombré', k(30)],
  ['Nails', 'MEDIUM: Plain marble / marble ombré', 'Acrylic Set (Medium) - Marble/Ombré', k(30)],
  ['Nails', 'MEDIUM: 3D design', 'Acrylic Set (Medium) - 3D Design', k(35)],
  ['Nails', 'LONG (4-6 magnets): Plain', 'Acrylic Set (Long) - Plain', k(28)],
  ['Nails', 'LONG: Frenchtip 33k-36k', 'Acrylic Set (Long) - French Tip', k(33)],
  ['Nails', 'LONG: Plain ombré', 'Acrylic Set (Long) - Ombré', k(33)],
  ['Nails', 'LONG: Marble ombré', 'Acrylic Set (Long) - Marble/Ombré', k(35)],
  ['Nails', 'LONG: Chrome Frenchtip', 'Acrylic Set (Long) - Chrome French', k(34)],
  ['Nails', 'LONG: 3D designs', 'Acrylic Set (Long) - 3D Design', k(38)],
  ['Nails', 'LONG: Plain airbrush', 'Acrylic Set (Long) - Plain Airbrush', k(35)],
  ['Nails', 'XL-XXL (7-9 magnets): Plain 30k-33k', 'Acrylic Set (XL-XXL) - Plain', k(30)],
  ['Nails', 'XL-XXL: Plain ombré', 'Acrylic Set (XL-XXL) - Ombré', k(38)],
  ['Nails', 'XL-XXL: Frenchtip', 'Acrylic Set (XL-XXL) - French Tip', k(38)],
  ['Nails', 'XL-XXL: Chrome tips', 'Acrylic Set (XL-XXL) - Chrome French', k(38)],
  ['Nails', 'XL-XXL: 3D designs 40k+', 'Acrylic Set (XL-XXL) - 3D Design', k(40)],
  ['Nails', 'XL-XXL: Patterns 40k+', 'Acrylic Set (XL-XXL) - Patterns/3D Chrome', k(40)],
  ['Nails', 'XL-XXL: 3D chrome', 'Acrylic Set (XL-XXL) - Patterns/3D Chrome', k(40)],
  // Nails - overlay, BIAB, extras
  ['Nails', 'Acrylic overlay: Short plain', 'Acrylic Overlay - Short Plain', k(15)],
  ['Nails', 'Acrylic overlay: Short French tip', 'Acrylic Overlay - Short French Tip', k(20)],
  ['Nails', 'Acrylic overlay: Patterns/petals/hand drawn arts', 'Acrylic Overlay - Patterns/Petals', k(25)],
  ['Nails', 'BIAB: On natural nails', 'BIAB - On Natural Nails', k(30)],
  ['Nails', 'BIAB: Small / medium length', 'BIAB - Small/Medium Length', k(40)],
  ['Nails', 'BIAB: Longer nails', 'BIAB - Longer Nails', k(45)],
  ['Nails', '3D on each hand', '3D Design (Each Hand)', k(3)],
  ['Nails', 'Hand drawn arts (extra charge, per nail)', 'Hand Drawn Art', k(3)],
  ['Nails', 'Small stones & charms (each)', 'Stones & Charms - Small', k(1)],
  ['Nails', 'Big stones & charms (each)', 'Stones & Charms - Big', k(2)],
  ['Nails', '3D petals (each)', '3D Petals', k(3)],
  // Nails - stick on
  ['Nails', 'Stick on: Short plain', 'Stick On - Plain Short', k(15)],
  ['Nails', 'Stick on: Short Frenchtip', 'Stick On - French Tip Short', k(18)],
  ['Nails', 'Stick on: Plain chrome', 'Stick On - Chrome Short', k(18)],
  ['Nails', 'Stick on: Long plain', 'Stick On - Plain Long', k(20)],
  ['Nails', 'Stick on: Long Frenchtip', 'Stick On - French Tip Long', k(23)],
  ['Nails', 'Gel polish on nails', 'Gel Polish on Nails', k(7)],
  // Toes
  ['Toes', 'Gel polish', 'Pedicure - Gel Polish', k(5)],
  ['Toes', 'Acrylic toes (plain/frenchtip)', 'Pedicure - Acrylic Toes (Plain/French)', k(15)],
  ['Toes', 'Chrome Frenchtip', 'Pedicure - Chrome French Tip', k(15)],
  ['Toes', 'Fixing on all the toes & polish', 'Pedicure - Fixing All Toes & Polish', k(10)],
  ['Toes', 'Fixing on big toes & polish', 'Pedicure - Fixing Big Toes & Polish', k(7)],
  ['Toes', 'Acrylic on big toes with polish', 'Pedicure - Acrylic Big Toes & Polish', k(8)],
  ['Toes', 'Cat eye', 'Pedicure - Cat Eye', k(8)],
  ['Toes', 'Extra design', 'Pedicure - Extra Design', k(1)],
  ['Toes', 'Soak off', 'Pedicure - Soak Off', k(5)],
  // Hairstyles - extras
  ['Hairstyles', 'Cornrow weaving: medium size', 'Cornrow Weaving - Medium', k(5)],
  ['Hairstyles', 'Cornrow weaving: smaller size', 'Cornrow Weaving - Small', k(7)],
  ['Hairstyles', 'Extra pattern: simple', 'Extra Pattern - Simple', k(5)],
  ['Hairstyles', 'Extra pattern: complex', 'Extra Pattern - Complex', k(10)],
  ['Hairstyles', 'Boho application: scanty', 'Boho Application - Scanty', k(5)],
  ['Hairstyles', 'Boho application: volume', 'Boho Application - Volume', k(10)],
  ['Hairstyles', 'Boho application: mega volume', 'Boho Application - Mega Volume', k(15)],
  ['Hairstyles', 'Stitch', 'Stitch', k(5)],
  ['Hairstyles', 'Boho price on knotless', 'Boho on Knotless', k(10)],
  ['Hairstyles', 'Boho price on weaving', 'Boho on Weaving', k(5)],
  // Hairstyles - braids
  ['Hairstyles', 'Long knotless braids, small', 'Long Knotless Braids - Small', k(60)],
  ['Hairstyles', 'Long knotless braids, medium', 'Long Knotless Braids - Medium', k(50)],
  ['Hairstyles', 'Short knotless braids, small', 'Short Knotless Braids - Small', k(40)],
  ['Hairstyles', 'Short knotless braids, medium', 'Short Knotless Braids - Medium', k(35)],
  ['Hairstyles', 'Short knotless braids, big', 'Short Knotless Braids - Big', k(30)],
  ['Hairstyles', 'Boho knotless, small', 'Boho Knotless Braids - Small', k(70)],
  ['Hairstyles', 'Layered French curls', 'Layered French Curls', k(60)],
  ['Hairstyles', 'Jumbo box braids', 'Jumbo Box Braids - Standard', k(30)],
  ['Hairstyles', 'Jumbo box braids with braided pattern base', 'Jumbo Box Braids - With Pattern Base', k(40)],
  ['Hairstyles', 'Patewo braids', 'Patewo Braids', k(35)],
  ['Hairstyles', 'Lemonade braids', 'Lemonade Braids', k(40)],
  ['Hairstyles', 'Bald braids', 'Bald Braids', k(30)],
  ['Hairstyles', 'Bantu knots', 'Bantu Knots - Standard', k(30)],
  ['Hairstyles', 'Bantu knots with pattern braided base', 'Bantu Knots - With Pattern Base', k(45)],
  ['Hairstyles', 'All back braids, small', 'All Back Braids - Small', k(30)],
  ['Hairstyles', 'All back braids, medium', 'All Back Braids - Medium', k(27)],
  ['Hairstyles', 'All back braids, big', 'All Back Braids - Big', k(20)],
  ['Hairstyles', 'All back braids, big, with stitch (+5k)', 'All Back Braids - Big with Stitch', k(25)],
  ['Hairstyles', 'Double brush braids', 'Double Brush Braids', k(20)],
  ['Hairstyles', 'Two steps, long length', 'Two Steps - Long Length', k(40)],
  ['Hairstyles', 'Two steps, short length (bra length)', 'Two Steps - Short (Bra Length)', k(35)],
  ['Hairstyles', 'Two steps, short length (shoulder length)', 'Two Steps - Short (Shoulder Length)', k(30)],
  ['Hairstyles', 'Kinky braids, long length', 'Kinky Braids - Long Length', k(40)],
  ['Hairstyles', 'Kinky braids, short length', 'Kinky Braids - Short Length', k(30)],
  // Hairstyles - hybrid, hair care, ponytail
  ['Hairstyles', 'Tyla hybrid braids', 'Tyla Hybrid Braids', k(45)],
  ['Hairstyles', 'Half hybrid braids', 'Half Hybrid Braids', k(45)],
  ['Hairstyles', 'Center part hybrid braid', 'Center Part Hybrid Braid', k(50)],
  ['Hairstyles', 'Side hybrid braid', 'Side Hybrid Braid', k(50)],
  ['Hairstyles', '360 hybrid braid', '360 Hybrid Braid', k(60)],
  ['Hairstyles', 'Hair wash: regular', 'Regular Wash', k(6)],
  ['Hairstyles', 'Hair wash: intense care with growth boost', 'Intense Care', k(17)],
  ['Hairstyles', 'Hair masque and steam', 'Hair Masque & Steam', k(5)],
  ['Hairstyles', 'Ponytail: Bun', 'Bun', k(20)],
  ['Hairstyles', 'Ponytail: Two buns', 'Two Buns', k(25)],
  ['Hairstyles', 'Ponytail with extension', 'Ponytail with Extension', k(25)],
  ['Hairstyles', 'Two ponytail', 'Two Ponytails', k(30)],
  ['Hairstyles', 'Pigtail', 'Pigtail', k(30)],
  // Lashes
  ['Lashes', 'Classic lashes', 'Classic Lashes - Standard', k(20)],
  ['Lashes', 'Custom classic (wispy / cat eye)', 'Classic Lashes - Custom', k(25)],
  ['Lashes', 'Hybrid lashes', 'Hybrid Lashes - Standard', k(25)],
  ['Lashes', 'Custom hybrid (wispy / cat eye)', 'Hybrid Lashes - Custom', k(32)],
  ['Lashes', 'Volume lashes', 'Volume Lashes - Standard', k(35)],
  ['Lashes', 'Custom volume (wispy / cat eye / anime)', 'Volume Lashes - Custom', k(42)],
  ['Lashes', 'Custom volume (wispy + cat eye)', 'Volume Lashes - Custom Mix', k(47)],
  ['Lashes', 'Volume open eyes', 'Volume Lashes - Open Eyes', k(35)],
  ['Lashes', 'Mega volume lashes', 'Mega Volume - Standard', k(42)],
  ['Lashes', 'Vee set (+bottom lash)', 'Vee Set (+Bottom Lash)', k(35)],
  ['Lashes', 'Saaz set (+bottom lash)', 'Saaz Set (+Bottom Lash)', k(55)],
  ['Lashes', 'Extra style / effect', 'Extra Style/Effect', k(5)],
  ['Lashes', 'Bottom lashes', 'Bottom Lashes', k(10)],
];

// Hair extensions are products (stocked per colour), priced per type on the list:
// [name prefix, price, line as written on the list]
const HAIR_EXTENSION_PRICES = [
  ['Attachment (Big Size)', k(10), 'Attachment: Big'],
  ['Attachment (Small Size)', k(8), 'Attachment: Small'],
  ['French Curls', 8500, 'French curls'],
  ['Bone Straight', k(10), 'Bone straight'],
  ['Boho Curls', k(8), 'Boho curls'],
];

// Lines the list prices per length but that are deliberately not standalone services
// (see PRICING_UPDATE_ANALYSIS.md, "Option A"): staff pick the base set and add "Nails - Extras".
const NOT_STANDALONE = [
  'SHORT: Plain Airbrush 25k, Frenchtip patterns 25k, Hand drawn arts/charms/petals 33k+',
  'MEDIUM: Plain Airbrush 30k, Frenchtip patterns 30k, Hand drawn arts/charms/petals 38k+',
  'LONG: Frenchtip patterns 35k, Hand drawn arts/charms/petals 40k+',
];

// ─────────────────────────────────────────────────────────────────────

function findOne(rows, name) {
  const hits = rows.filter((r) => sameName(r.name, name));
  if (hits.length > 1) throw new Error(`"${name}" matches ${hits.length} rows, expected exactly 1`);
  return hits[0] || null;
}

function buildPlan(services, products) {
  const plan = { conflicts: [], done: [], renames: [], categoryUpdates: [], priceUpdates: [], newServices: [], productPriceUpdates: [] };

  // Rename first so nothing else is matched against an old name
  const renamed = services.map((s) => {
    const r = SERVICE_RENAMES.find((x) => sameName(x.from, s.name));
    if (!r) return s;
    if (findOne(services, r.to)) {
      plan.conflicts.push(`Cannot rename "${r.from}": "${r.to}" already exists`);
      return s;
    }
    plan.renames.push({ id: s.id, from: s.name, to: r.to });
    return { ...s, name: r.to };
  });
  for (const r of SERVICE_RENAMES) {
    if (!findOne(services, r.from) && findOne(services, r.to)) plan.done.push(`renamed "${r.from}" -> "${r.to}"`);
  }

  for (const c of SERVICE_CATEGORY_UPDATES) {
    const row = findOne(renamed, c.name);
    if (!row) {
      plan.conflicts.push(`"${c.name}": no such service to move to "${c.category}"`);
    } else if (row.category === c.category) {
      plan.done.push(`category of "${c.name}" is "${c.category}"`);
    } else {
      plan.categoryUpdates.push({ id: row.id, name: c.name, was: row.category, category: c.category });
    }
  }

  const planPrice = (updates, rows, key, label) => {
    for (const u of updates) {
      const row = findOne(rows, u.name);
      const current = row ? Number(row.price) : null;
      if (current === u.price) {
        plan.done.push(`price of ${label} "${u.name}" is ${fmt(u.price)}`);
      } else if (!row || current !== u.was) {
        plan.conflicts.push(`"${u.name}": expected the current price to be ${fmt(u.was)} but found ${row ? fmt(current) : `no such ${label}`}`);
      } else {
        plan[key].push({ id: row.id, name: u.name, was: current, price: u.price });
      }
    }
  };
  planPrice(SERVICE_PRICE_UPDATES, renamed, 'priceUpdates', 'service');
  planPrice(MIRROR_PRODUCT_PRICE_UPDATES, products, 'productPriceUpdates', 'product');

  for (const n of NEW_SERVICES) {
    if (findOne(services, n.name)) plan.done.push(`service "${n.name}" exists`);
    else plan.newServices.push(n);
  }

  return plan;
}

// What the tables will look like once the plan has been applied
function simulate(services, products, plan) {
  const withChanges = (rows, changes, field, key = field) => rows.map((r) => {
    const c = changes.find((x) => x.id === r.id);
    return c ? { ...r, [field]: c[key] } : r;
  });

  let next = withChanges(services, plan.renames, 'name', 'to');
  next = withChanges(next, plan.categoryUpdates, 'category');
  next = withChanges(next, plan.priceUpdates, 'price');

  return {
    services: [...next, ...plan.newServices.map((n) => ({ ...n, is_active: true }))],
    products: withChanges(products, plan.productPriceUpdates, 'price'),
  };
}

function verify(services, products) {
  const issues = [];
  const active = services.filter((s) => s.is_active !== false);

  for (const [group, line, name, price] of PRICE_LIST) {
    const hits = active.filter((s) => sameName(s.name, name));
    if (!hits.length) issues.push(`MISSING   ${group} | ${line} -> no active service "${name}"`);
    else if (!hits.some((s) => Number(s.price) === price)) issues.push(`MISMATCH  ${group} | ${line} -> "${name}" is ${fmt(hits[0].price)}, list says ${fmt(price)}`);
  }

  for (const p of products.filter((x) => x.is_active && x.category === 'Hair Extensions')) {
    const rule = HAIR_EXTENSION_PRICES.find(([prefix]) => p.name.trim().toLowerCase().startsWith(prefix.toLowerCase()));
    if (!rule) issues.push(`MISMATCH  Attachment | no price on the list for product "${p.name}"`);
    else if (Number(p.price) !== rule[1]) issues.push(`MISMATCH  Attachment | ${rule[2]} -> "${p.name}" is ${fmt(p.price)}, list says ${fmt(rule[1])}`);
  }

  // Mirror products ("<service name> (Product)") must sell at the service price
  for (const p of products.filter((x) => x.name.endsWith(' (Product)'))) {
    const service = active.find((s) => sameName(s.name, p.name.slice(0, -' (Product)'.length)));
    if (service && Number(p.price) !== Number(service.price)) issues.push(`MISMATCH  Mirror product "${p.name}" is ${fmt(p.price)}, service is ${fmt(service.price)}`);
  }

  return issues;
}

function printPlan(plan) {
  const section = (title, rows) => {
    console.log(`\n${title} (${rows.length})`);
    rows.forEach((r) => console.log(`  ${r}`));
  };
  section('SERVICE PRICE UPDATES', plan.priceUpdates.map((u) => `${u.name}: ${fmt(u.was)} -> ${fmt(u.price)}`));
  section('PRODUCT PRICE UPDATES (lash mirror products)', plan.productPriceUpdates.map((u) => `${u.name}: ${fmt(u.was)} -> ${fmt(u.price)}`));
  section('SERVICE RENAMES', plan.renames.map((r) => `"${r.from}" -> "${r.to}"`));
  section('SERVICE CATEGORY UPDATES', plan.categoryUpdates.map((c) => `${c.name}: "${c.was}" -> "${c.category}"`));
  section('NEW SERVICES', plan.newServices.map((n) => `${n.name} [${n.category}] ${fmt(n.price)}, ${n.duration}/${n.max_duration} min`));
  section('ALREADY UP TO DATE', plan.done);
  section('CONFLICTS', plan.conflicts);
}

function printVerification(issues, services) {
  const referenced = new Set(PRICE_LIST.map(([, , name]) => name.trim().toLowerCase()));
  const unlisted = services
    .filter((s) => s.is_active !== false && !referenced.has(s.name.trim().toLowerCase()))
    .map((s) => `${s.name} [${s.category}] ${fmt(s.price)}`);

  console.log(`\nPRICE LIST CHECK: ${PRICE_LIST.length} lines checked, ${issues.length} problem(s)`);
  issues.forEach((i) => console.log(`  ${i}`));

  console.log(`\nNOT SEPARATE SERVICES (${NOT_STANDALONE.length} groups, priced as base set + extras)`);
  NOT_STANDALONE.forEach((l) => console.log(`  ${l}`));

  console.log(`\nACTIVE SERVICES NOT ON THE PRICE LIST (${unlisted.length}) - left untouched`);
  unlisted.forEach((l) => console.log(`  ${l}`));
}

async function saveBackup(client) {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `catalogue-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);

  const backup = { saved_at: new Date().toISOString() };
  for (const table of ['services', 'products', 'service_products']) {
    backup[table] = (await client.query(`SELECT * FROM ${table}`)).rows;
  }
  fs.writeFileSync(file, JSON.stringify(backup, null, 2));
  return file;
}

async function main() {
  const client = await getClient();
  let inTransaction = false;
  try {
    const services = (await client.query('SELECT * FROM services')).rows;
    const products = (await client.query('SELECT * FROM products')).rows;

    const plan = buildPlan(services, products);
    printPlan(plan);

    const expected = simulate(services, products, plan);
    const issues = verify(expected.services, expected.products);
    printVerification(issues, expected.services);

    const failed = plan.conflicts.length + issues.length;
    if (!APPLY) {
      console.log('\nDry run only - nothing was written. Re-run with --apply to apply this plan.');
      return failed ? 1 : 0;
    }
    if (failed) {
      console.error('\nNothing applied: resolve the problems above first.');
      return 1;
    }

    console.log(`\nBackup saved to ${await saveBackup(client)}`);

    await client.query('BEGIN');
    inTransaction = true;
    for (const u of plan.priceUpdates) {
      await client.query('UPDATE services SET price = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2', [u.price, u.id]);
    }
    for (const u of plan.productPriceUpdates) {
      await client.query('UPDATE products SET price = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2', [u.price, u.id]);
    }
    for (const r of plan.renames) {
      await client.query('UPDATE services SET name = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2', [r.to, r.id]);
    }
    for (const c of plan.categoryUpdates) {
      await client.query('UPDATE services SET category = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2', [c.category, c.id]);
    }
    for (const n of plan.newServices) {
      await client.query(
        'INSERT INTO services (name, description, duration, max_duration, price, category) VALUES ($1, $2, $3, $4, $5, $6)',
        [n.name, n.description, n.duration, n.max_duration, n.price, n.category]
      );
    }
    await client.query('COMMIT');
    inTransaction = false;

    console.log(`\nApplied ${plan.priceUpdates.length} service price(s), ${plan.productPriceUpdates.length} product price(s), ${plan.renames.length} rename(s), ${plan.categoryUpdates.length} category change(s), ${plan.newServices.length} new service(s).`);

    // Read back and check the live tables against the price list
    const applied = verify((await client.query('SELECT * FROM services')).rows, (await client.query('SELECT * FROM products')).rows);
    console.log(`\nPRICE LIST CHECK AFTER APPLY: ${applied.length} problem(s)`);
    applied.forEach((i) => console.log(`  ${i}`));
    return applied.length ? 1 : 0;
  } catch (error) {
    if (inTransaction) await client.query('ROLLBACK').catch(() => {});
    console.error('\nUpdate failed and was rolled back:', error.stack || error.message);
    return 1;
  } finally {
    client.release();
    await pool.end();
  }
}

process.exitCode = await main();
