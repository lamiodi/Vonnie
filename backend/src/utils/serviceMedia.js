import { query } from '../config/db.js';

// A media URL counts as a video when it points at a video file, unless the
// caller says otherwise. Lets older clients add a clip by URL without knowing
// about media_type
const VIDEO_URL = /\.(mp4|m4v|mov|webm|ogv)([?#].*)?$/i;

let mediaTypeColumnEnsured = false;
export async function ensureMediaTypeColumn() {
  if (mediaTypeColumnEnsured) return;
  try {
    await query("ALTER TABLE service_images ADD COLUMN IF NOT EXISTS media_type varchar(10) NOT NULL DEFAULT 'image'");
    mediaTypeColumnEnsured = true;
  } catch (err) {
    console.warn('Notice ensuring media_type column:', err.message);
  }
}

export function resolveMediaType(url, declared) {
  if (declared === 'video' || declared === 'image') return declared;
  return VIDEO_URL.test(String(url || '').trim()) ? 'video' : 'image';
}

// The cover (the primary row mirrored into services.image_url) is always a
// photo, because the booking cards and inventory thumbnails render it as an
// <img>. Clips keep their ranking but follow the cover instead of replacing it.
// `db` is anything with a .query(sql, params): the pooled helper or a client
// inside a transaction.
export async function syncServiceCover(db, serviceId) {
  const cover = await db.query(
    `SELECT id, image_url FROM service_images
     WHERE service_id = $1 AND COALESCE(media_type, 'image') = 'image'
     ORDER BY COALESCE(is_primary, false) DESC, ranking ASC, created_at ASC
     LIMIT 1`,
    [serviceId]
  );

  const top = cover.rows[0] || null;
  await db.query(
    'UPDATE service_images SET is_primary = COALESCE(id = $1, false) WHERE service_id = $2',
    [top ? top.id : null, serviceId]
  );
  await db.query('UPDATE services SET image_url = $1 WHERE id = $2', [top ? top.image_url : null, serviceId]);
}
