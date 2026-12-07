import { query } from '../config/db.js';
import { validatePrice, validateDurationRange, validateStringLength } from './inputValidation.js';

/**
 * Service options: the named variants of a service (e.g. "Short - Small"), each
 * with its own price and time. A style with options is booked and sold by
 * picking one; the choice is recorded on the booking or sale.
 */

let schemaPromise = null;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_OPTIONS = 100;

/**
 * Lazily ensure the options table and columns exist on first use.
 * Memoized per process (resets on error so transient failures can retry).
 * Only ever adds things; see migrations/create_service_options.sql.
 */
export async function ensureServiceOptionsSchema() {
  if (schemaPromise) return schemaPromise;

  schemaPromise = (async () => {
    // Once everything is in place, this one light read confirms it. Running the
    // statements below on every start would instead lock the booking, sales and
    // voucher tables for a moment each time.
    const state = await query(`
      SELECT to_regclass('service_options') IS NOT NULL
         AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'booking_services' AND column_name = 'service_option_name')
         AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'pos_transaction_items' AND column_name = 'service_option_name')
         AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'vouchers' AND column_name = 'service_option_id')
      AS ready
    `);
    if (state && state.rows && state.rows[0] && state.rows[0].ready) return;

    await query(`
      CREATE TABLE IF NOT EXISTS service_options (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
        name VARCHAR(120) NOT NULL,
        price NUMERIC(12,2) NOT NULL CHECK (price >= 0),
        duration INTEGER NOT NULL CHECK (duration > 0),
        max_duration INTEGER,
        ranking INTEGER NOT NULL DEFAULT 1,
        product_id UUID REFERENCES products(id) ON DELETE SET NULL,
        product_quantity INTEGER NOT NULL DEFAULT 1,
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await query('CREATE INDEX IF NOT EXISTS idx_service_options_service_id ON service_options(service_id)');
    await query(`
      ALTER TABLE booking_services
        ADD COLUMN IF NOT EXISTS service_option_id UUID REFERENCES service_options(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS service_option_name VARCHAR(120)
    `);
    await query(`
      ALTER TABLE pos_transaction_items
        ADD COLUMN IF NOT EXISTS service_option_id UUID,
        ADD COLUMN IF NOT EXISTS service_option_name VARCHAR(120)
    `);
    await query('ALTER TABLE vouchers ADD COLUMN IF NOT EXISTS service_option_id UUID REFERENCES service_options(id) ON DELETE SET NULL');
  })().catch((err) => {
    schemaPromise = null;
    throw err;
  });

  return schemaPromise;
}

// ── SQL pieces shared by every query that reads a service or a booking line ──

// The active options of a service, as JSON. Expects the services table aliased `s`.
const optionsJson = (activeOnly) => `COALESCE((
  SELECT json_agg(json_build_object(
           'id', so.id, 'name', so.name, 'price', so.price,
           'duration', so.duration, 'max_duration', so.max_duration, 'ranking', so.ranking,
           'product_id', so.product_id, 'product_name', sop.name, 'product_quantity', so.product_quantity
         ) ORDER BY so.ranking ASC, so.created_at ASC)
  FROM service_options so
  LEFT JOIN products sop ON sop.id = so.product_id
  WHERE so.service_id = s.id${activeOnly ? ' AND so.is_active = true' : ''}
), '[]'::json)`;

// The active options of a service, as JSON. Expects the services table aliased `s`.
export const SERVICE_OPTIONS_JSON = optionsJson(true);
// The same including retired ones, for re-saving a booking that already holds one
const SERVICE_OPTIONS_JSON_ALL = optionsJson(false);

// For a booking_services row aliased `bs` joined to services `s`. The option name is
// stored on the row, so history keeps reading correctly if the option is later renamed.
export const BOOKING_OPTION_JOIN = 'LEFT JOIN service_options so ON so.id = bs.service_option_id';
export const BOOKING_SERVICE_LABEL = "s.name || COALESCE(' – ' || bs.service_option_name, '')";
export const BOOKING_SERVICE_PRICE = 'COALESCE(so.price, s.price)';
export const BOOKING_SERVICE_DURATION = 'COALESCE(so.duration, s.duration)';

/**
 * How a booked service reads everywhere it is shown: "Style – Option", or just
 * the style's name when no option was chosen.
 * @param {{ name: string, optionName?: string|null }} line
 */
export const bookingLineLabel = ({ name, optionName }) => (optionName ? `${name} – ${optionName}` : name);

// ── Validation ──────────────────────────────────────────────────────────────

/**
 * Check a list of options sent by the edit form and bring every field to a
 * clean value. The list order is the display order.
 * @returns {{ isValid: boolean, provided: boolean, message?: string, options?: Array }}
 */
export function normalizeAndValidateOptions(input) {
  if (input === undefined || input === null) return { isValid: true, provided: false, options: [] };
  if (!Array.isArray(input)) return { isValid: false, provided: true, message: 'Options must be a list' };
  if (input.length > MAX_OPTIONS) {
    return { isValid: false, provided: true, message: `A service cannot have more than ${MAX_OPTIONS} options` };
  }

  const options = [];
  const seen = new Set();
  for (let i = 0; i < input.length; i += 1) {
    const raw = input[i] && typeof input[i] === 'object' ? input[i] : {};
    const label = `Option ${i + 1}`;

    const nameCheck = validateStringLength(raw.name, { min: 1, max: 120 });
    if (!nameCheck.isValid) return { isValid: false, provided: true, message: `${label}: ${nameCheck.message}` };
    const name = String(raw.name).trim();
    if (seen.has(name.toLowerCase())) {
      return { isValid: false, provided: true, message: `Two options are named "${name}". Give each option a different name.` };
    }
    seen.add(name.toLowerCase());

    const price = Number(raw.price);
    const priceCheck = validatePrice(price, { min: 0.01, max: 1000000 });
    if (!priceCheck.isValid) return { isValid: false, provided: true, message: `${label} (${name}): ${priceCheck.message}` };

    const duration = Number(raw.duration);
    const hasMax = raw.max_duration !== null && raw.max_duration !== undefined && raw.max_duration !== '';
    const maxDuration = hasMax ? Number(raw.max_duration) : null;
    const durationCheck = validateDurationRange(duration, maxDuration);
    if (!durationCheck.isValid) return { isValid: false, provided: true, message: `${label} (${name}): ${durationCheck.message}` };

    const asUuid = (value) => (value && UUID_RE.test(String(value)) ? String(value) : null);
    options.push({
      id: asUuid(raw.id),
      name,
      price,
      duration,
      max_duration: maxDuration,
      ranking: i + 1,
      product_id: asUuid(raw.product_id),
      product_quantity: Math.max(1, parseInt(raw.product_quantity, 10) || 1)
    });
  }

  return { isValid: true, provided: true, options };
}

/**
 * The chosen option for each service, as { serviceId: optionId } strings.
 * Accepts a map, a list of { service_id, option_id }, or either as a JSON
 * string (as it arrives in a query string).
 * @returns {Map<string, string>}
 */
export function normalizeOptionPicks(input) {
  const picks = new Map();
  if (!input) return picks;
  if (typeof input === 'string') {
    try {
      input = JSON.parse(input);
    } catch (error) {
      return picks;
    }
  }
  const entries = Array.isArray(input)
    ? input.map((p) => [p && p.service_id, p && p.option_id])
    : (input && typeof input === 'object' ? Object.entries(input) : []);
  for (const [serviceId, optionId] of entries) {
    if (serviceId !== undefined && serviceId !== null && optionId) picks.set(String(serviceId), String(optionId));
  }
  return picks;
}

/**
 * Minutes that the given services need, each at its own time or at the time of
 * the option chosen for it. With `longest`, every one's longest time is used,
 * so that a slot is big enough for however long the service runs.
 * @returns {Promise<number>}
 */
export async function servicesTimeNeeded(db, serviceIds, serviceOptions, { longest = false } = {}) {
  const ids = Array.isArray(serviceIds) ? [...new Set(serviceIds)] : [];
  if (ids.length === 0) return 0;

  const picks = [...normalizeOptionPicks(serviceOptions)].map(([service_id, option_id]) => ({ service_id, option_id }));
  const result = await db.query(
    `WITH picks AS (
       SELECT * FROM jsonb_to_recordset($2::jsonb) AS p(service_id uuid, option_id uuid)
     )
     SELECT s.duration, s.max_duration, so.duration AS option_duration, so.max_duration AS option_max_duration
     FROM services s
     LEFT JOIN picks p ON p.service_id = s.id
     LEFT JOIN service_options so ON so.id = p.option_id AND so.service_id = s.id AND so.is_active = true
     WHERE s.id = ANY($1)`,
    [ids, JSON.stringify(picks)]
  );

  return result.rows.reduce((sum, row) => {
    const own = Number(longest ? (row.max_duration || row.duration) : row.duration) || 0;
    const chosen = Number(longest ? (row.option_max_duration || row.option_duration) : row.option_duration) || 0;
    return sum + (chosen || own);
  }, 0);
}

// ── Saving ──────────────────────────────────────────────────────────────────

/**
 * Replace a service's options with the given list. An option is matched to its
 * stored row by id, or by name when the form sent it without one. Options that
 * are gone from the list are deleted, or retired when a booking, sale or
 * voucher still refers to them (so history keeps its name).
 * `db` is anything with a .query(sql, params).
 */
export async function syncServiceOptions(db, serviceId, options) {
  const existing = await db.query('SELECT id, name, is_active FROM service_options WHERE service_id = $1', [serviceId]);
  const rows = existing.rows || [];
  const byId = new Map(rows.map((r) => [String(r.id), r]));
  const kept = new Set();

  // An option in the list is the same as a stored row when it carries that
  // row's id, or, when it has no id, when an active row already has its name.
  // A retired row is never brought back: a new option with its name is new.
  const findStored = (option) => {
    const withId = option.id ? byId.get(option.id) : null;
    if (withId && !kept.has(String(withId.id))) {
      kept.add(String(withId.id));
      return withId;
    }
    const wanted = option.name.toLowerCase();
    const sameName = rows.find(
      (row) => row.is_active !== false
        && String(row.name).trim().toLowerCase() === wanted
        && !kept.has(String(row.id))
    );
    if (sameName) kept.add(String(sameName.id));
    return sameName || null;
  };

  for (const option of options) {
    const row = findStored(option);
    const values = [
      option.name, option.price, option.duration, option.max_duration,
      option.ranking, option.product_id, option.product_quantity
    ];
    if (row) {
      await db.query(
        `UPDATE service_options
         SET name = $1, price = $2, duration = $3, max_duration = $4, ranking = $5,
             product_id = $6, product_quantity = $7, is_active = true, updated_at = CURRENT_TIMESTAMP
         WHERE id = $8`,
        [...values, row.id]
      );
    } else {
      await db.query(
        `INSERT INTO service_options (service_id, name, price, duration, max_duration, ranking, product_id, product_quantity)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [serviceId, ...values]
      );
    }
  }

  for (const row of rows) {
    // Kept, or already retired on an earlier save: leave it alone
    if (kept.has(String(row.id)) || row.is_active === false) continue;
    const used = await db.query(
      `SELECT (EXISTS (SELECT 1 FROM booking_services WHERE service_option_id = $1)
           OR EXISTS (SELECT 1 FROM pos_transaction_items WHERE service_option_id = $1)
           OR EXISTS (SELECT 1 FROM vouchers WHERE service_option_id = $1)) AS used`,
      [row.id]
    );
    if (used.rows[0] && used.rows[0].used) {
      await db.query('UPDATE service_options SET is_active = false, updated_at = CURRENT_TIMESTAMP WHERE id = $1', [row.id]);
    } else {
      await db.query('DELETE FROM service_options WHERE id = $1', [row.id]);
    }
  }
}

/**
 * While a service has options, its own price and time describe that list:
 * the lowest price, and the shortest to the longest time. Everything that only
 * knows a service's price (lists, older clients) then shows a sensible value.
 */
export async function refreshServiceBaseFromOptions(db, serviceId) {
  await db.query(
    `UPDATE services s
     SET price = agg.min_price, duration = agg.min_duration, max_duration = agg.max_duration, updated_at = CURRENT_TIMESTAMP
     FROM (
       SELECT MIN(price) AS min_price, MIN(duration) AS min_duration,
              MAX(COALESCE(max_duration, duration)) AS max_duration
       FROM service_options WHERE service_id = $1 AND is_active = true
     ) agg
     WHERE s.id = $1 AND agg.min_price IS NOT NULL`,
    [serviceId]
  );
}

// ── Booking and selling ─────────────────────────────────────────────────────

/**
 * Look up one service for a sale line or a voucher, with the option chosen for it.
 * A style that has options must be sold with one of them — unless `required` is
 * false, for recording a sale that was already made elsewhere (an offline till).
 * Returns { service, option } (option is null for a style without options), or
 * null when there is no service with that id. Throws { success: false, status: 400 }
 * when an option is needed but was not given or is no longer available.
 */
export async function resolveServiceWithOption(db, serviceId, optionId, { required = true } = {}) {
  const result = await db.query(
    `SELECT s.id, s.name, s.price, s.duration, ${SERVICE_OPTIONS_JSON} AS options
     FROM services s
     WHERE s.id = $1`,
    [serviceId]
  );
  if (!result.rows || result.rows.length === 0) return null;

  const service = result.rows[0];
  const options = Array.isArray(service.options) ? service.options : [];
  const option = options.find((o) => String(o.id) === String(optionId)) || null;

  if (required && options.length > 0 && !option) {
    throw {
      success: false,
      status: 400,
      code: 'SERVICE_OPTION_REQUIRED',
      message: optionId
        ? `That option is no longer available for ${service.name}. Please choose another.`
        : `Please choose an option for ${service.name}.`
    };
  }
  return { service, option };
}

/**
 * Turn service ids (plus the chosen option for each) into priced, timed lines,
 * and work out what stock they need. Prices always come from the database.
 *
 * Throws { success: false, status: 400 } when a service is missing, when a
 * style with options was booked without one, or when a chosen option is gone.
 *
 * @returns {Promise<{ lines: Array, totalPrice: number, totalDuration: number, productUpdates: Object }>}
 */
export async function resolveBookingLines(db, serviceIds, serviceOptions, { activeOnly = true } = {}) {
  const ids = Array.isArray(serviceIds) ? [...new Set(serviceIds)] : [];
  const empty = { lines: [], totalPrice: 0, totalDuration: 0, productUpdates: {} };
  if (ids.length === 0) return empty;

  const servicesResult = await db.query(
    `SELECT s.id, s.name, s.price, s.duration, s.max_duration, ${activeOnly ? SERVICE_OPTIONS_JSON : SERVICE_OPTIONS_JSON_ALL} AS options
     FROM services s
     WHERE s.id = ANY($1)${activeOnly ? ' AND s.is_active = true' : ''}`,
    [ids]
  );

  // Counted as sent, so a service listed twice is refused as it always was
  if (servicesResult.rows.length !== serviceIds.length) {
    throw {
      success: false,
      message: 'One or more services not found or inactive',
      status: 400
    };
  }

  const picks = normalizeOptionPicks(serviceOptions);
  const fail = (message, code) => {
    throw { success: false, message, status: 400, code };
  };

  const lines = servicesResult.rows.map((service) => {
    const options = Array.isArray(service.options) ? service.options : [];
    const pickId = picks.get(String(service.id));
    const option = options.length > 0 ? options.find((o) => String(o.id) === pickId) || null : null;

    if (options.length > 0 && !option) {
      fail(
        pickId
          ? `That option is no longer available for ${service.name}. Please choose another.`
          : `Please choose an option for ${service.name}.`,
        'SERVICE_OPTION_REQUIRED'
      );
    }
    if (options.length === 0 && pickId) {
      fail(`An option was chosen for ${service.name}, but it has no options.`, 'INVALID_SERVICE_OPTION');
    }

    const price = Number(option ? option.price : service.price);
    const duration = Number(option ? option.duration : service.duration);
    const longest = Number(option ? (option.max_duration || option.duration) : (service.max_duration || service.duration));
    return {
      serviceId: service.id,
      name: service.name,
      optionId: option ? option.id : null,
      optionName: option ? option.name : null,
      price,
      duration,
      maxDuration: longest,
      productId: option && option.product_id ? option.product_id : null,
      productQuantity: option && option.product_id ? Number(option.product_quantity) || 1 : 0
    };
  });

  // Stock the service itself uses (services without options, or a style linked as a whole)
  const productUpdates = {};
  const linked = await db.query(
    `SELECT sp.service_id, sp.product_id, sp.quantity_required, p.name as product_name, p.stock_level
     FROM service_products sp
     JOIN products p ON sp.product_id = p.id
     WHERE sp.service_id = ANY($1)`,
    [ids]
  );

  const addNeed = (productId, name, required, current) => {
    if (!productUpdates[productId]) productUpdates[productId] = { name, required: 0, current };
    productUpdates[productId].required += Number(required) || 0;
  };

  for (const req of linked.rows) {
    addNeed(req.product_id, req.product_name, req.quantity_required, req.stock_level);
  }

  // Stock the chosen option uses (e.g. the hair for one length of braids)
  const optionProductIds = [...new Set(lines.map((l) => l.productId).filter(Boolean))];
  if (optionProductIds.length > 0) {
    const optionProducts = await db.query('SELECT id, name, stock_level FROM products WHERE id = ANY($1)', [optionProductIds]);
    const known = new Map(optionProducts.rows.map((p) => [String(p.id), p]));
    for (const line of lines) {
      if (!line.productId) continue;
      const product = known.get(String(line.productId));
      if (product) addNeed(line.productId, product.name, line.productQuantity, product.stock_level);
    }
  }

  return {
    lines,
    totalPrice: lines.reduce((sum, line) => sum + line.price, 0),
    totalDuration: lines.reduce((sum, line) => sum + line.maxDuration, 0),
    productUpdates
  };
}
