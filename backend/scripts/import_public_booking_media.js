import { getClient, pool } from '../src/config/database.js';
import { ensureMediaTypeColumn, syncServiceCover } from '../src/utils/serviceMedia.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

/**
 * IMPORT PUBLIC BOOKING MEDIA
 * Scans ../public-booking-media/<Service Name>/ for images and videos,
 * copies them to backend/uploads/, and registers them in `service_images`
 * (photos first so the cover photo always shows first, then videos).
 *
 * Run from the backend/ folder:
 *   node scripts/import_public_booking_media.js           dry run (default)
 *   node scripts/import_public_booking_media.js --apply   copies files & inserts DB rows
 *   node scripts/import_public_booking_media.js --apply --replace   replaces existing media for matched services
 */

const APPLY = process.argv.includes('--apply');
const REPLACE = process.argv.includes('--replace');

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif']);
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.m4v']);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MEDIA_ROOT = path.resolve(__dirname, '../../public-booking-media');
const UPLOADS_DIR = path.resolve(__dirname, '../uploads');

const slugify = (text) =>
  String(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

async function run() {
  if (!fs.existsSync(MEDIA_ROOT)) {
    console.error(`Media folder not found: ${MEDIA_ROOT}`);
    process.exit(1);
  }

  await ensureMediaTypeColumn();

  const { rows: services } = await pool.query(
    `SELECT id, name FROM services WHERE is_active = true`
  );
  const byName = new Map(services.map((s) => [s.name.trim().toLowerCase(), s]));

  const folders = fs
    .readdirSync(MEDIA_ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  const plan = [];
  const unmatched = [];

  for (const folder of folders) {
    const svc = byName.get(folder.trim().toLowerCase());
    if (!svc) {
      unmatched.push(folder);
      continue;
    }

    const dirPath = path.join(MEDIA_ROOT, folder);
    const files = fs
      .readdirSync(dirPath, { withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => f.name)
      .sort();

    const photos = [];
    const videos = [];

    for (const file of files) {
      const ext = path.extname(file).toLowerCase();
      if (IMAGE_EXTS.has(ext)) photos.push({ file, kind: 'image', ext });
      else if (VIDEO_EXTS.has(ext)) videos.push({ file, kind: 'video', ext });
    }

    if (photos.length > 0 || videos.length > 0) {
      plan.push({ service: svc, folder, dirPath, items: [...photos, ...videos] });
    }
  }

  console.log('=== PUBLIC BOOKING MEDIA IMPORT ===');
  if (unmatched.length > 0) {
    console.log(`Unmatched folders (no active service with that name): ${unmatched.join(', ')}`);
  }

  if (plan.length === 0) {
    console.log('No image or video files found in public-booking-media/ subfolders yet.');
    await pool.end();
    return;
  }

  for (const entry of plan) {
    console.log(`\n${entry.service.name} (${entry.items.length} file(s)):`);
    entry.items.forEach((it, idx) => {
      console.log(`  ${idx + 1}. [${it.kind}] ${it.file}`);
    });
  }

  if (!APPLY) {
    console.log('\nDry run only — nothing was copied or written. Re-run with --apply to import.');
    await pool.end();
    return;
  }

  fs.mkdirSync(UPLOADS_DIR, { recursive: true });

  const client = await getClient();
  try {
    await client.query('BEGIN');

    for (const entry of plan) {
      if (REPLACE) {
        await client.query(`DELETE FROM service_images WHERE service_id = $1`, [entry.service.id]);
      }

      const { rows: existing } = await client.query(
        `SELECT COALESCE(MAX(ranking), 0) AS max_rank FROM service_images WHERE service_id = $1`,
        [entry.service.id]
      );
      let rank = Number(existing[0]?.max_rank || 0);

      for (const it of entry.items) {
        rank += 1;
        const src = path.join(entry.dirPath, it.file);
        const destName = `${slugify(entry.service.name)}-${Date.now()}-${rank}${it.ext}`;
        const dest = path.join(UPLOADS_DIR, destName);
        fs.copyFileSync(src, dest);

        const imageUrl = `/uploads/${destName}`;
        await client.query(
          `INSERT INTO service_images (service_id, image_url, ranking, media_type)
           VALUES ($1, $2, $3, $4)`,
          [entry.service.id, imageUrl, rank, it.kind]
        );
      }

      await syncServiceCover(client, entry.service.id);
      console.log(`Imported ${entry.items.length} item(s) for "${entry.service.name}"`);
    }

    await client.query('COMMIT');
    console.log('\nDone! All media imported and cover photos synced.');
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
