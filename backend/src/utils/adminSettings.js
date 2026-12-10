import { query } from '../config/db.js';

const DEFAULT_SETTINGS = {
  enable_online_booking: true,
  enable_email_notifications: true,
  enable_maintenance_mode: false
};

let cachedSettings = null;
let cacheExpiresAt = 0;

export async function ensureAdminSettingsTable() {
  await query(`
    CREATE TABLE IF NOT EXISTS admin_settings (
      id SERIAL PRIMARY KEY,
      enable_online_booking BOOLEAN DEFAULT true,
      enable_email_notifications BOOLEAN DEFAULT true,
      enable_maintenance_mode BOOLEAN DEFAULT false,
      updated_by UUID REFERENCES users(id),
      updated_at TIMESTAMP DEFAULT NOW()
    )
  `);
}

export function invalidateAdminSettingsCache() {
  cachedSettings = null;
  cacheExpiresAt = 0;
}

export async function getAdminSettingsCached() {
  const now = Date.now();
  if (cachedSettings && now < cacheExpiresAt) {
    return cachedSettings;
  }

  try {
    const res = await query('SELECT enable_online_booking, enable_email_notifications, enable_maintenance_mode FROM admin_settings ORDER BY id DESC LIMIT 1');
    const row = res.rows[0];
    cachedSettings = row
      ? {
          enable_online_booking: row.enable_online_booking !== false,
          enable_email_notifications: row.enable_email_notifications !== false,
          enable_maintenance_mode: row.enable_maintenance_mode === true
        }
      : { ...DEFAULT_SETTINGS };
    cacheExpiresAt = now + 30_000;
    return cachedSettings;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}
