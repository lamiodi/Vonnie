// Shared booking-slot availability logic used by the staff "New Booking" form,
// the public booking page and the Walk-in "Schedule Slot" flow.
//
// Why this exists: public and walk-in bookings are created WITHOUT a worker
// (status 'pending_confirmation'). The old slot queries only looked at bookings
// that already had a worker AND were 'scheduled'/'in-progress', so those
// bookings never took up any time and every slot kept showing as available.
//
// Model used here:
//   - Every active staff/manager on shift is one "chair" of capacity.
//   - A booking assigned to a worker blocks that worker for its duration.
//   - A booking with no worker yet still occupies one chair from the pool.
//   - A slot is available when (free workers) > (unassigned overlapping bookings),
//     and, when specific workers were requested, one of them is free.

import {
  parseHHMM,
  isShopClosedDay,
  getBusinessHours,
  lagosDayBoundsUTC,
  lagosTimeToUTC,
  formatSlotTime,
  getLagosParts,
  getLagosDateStr,
  parseLagosDateStr
} from './lagosTime.js';
import { BOOKING_OPTION_JOIN, BOOKING_SERVICE_DURATION, ensureServiceOptionsSchema } from './serviceOptions.js';

// Bookings in these states occupy time on the schedule
export const BLOCKING_BOOKING_STATUSES = ['pending_confirmation', 'scheduled', 'in-progress', 'confirmed'];

const SLOT_INTERVAL_MINUTES = 30;
const DEFAULT_DURATION_MINUTES = 60;

const overlaps = (aStart, aDurationMin, bStart, bDurationMin) => {
  const aEnd = aStart.getTime() + aDurationMin * 60000;
  const bEnd = bStart.getTime() + bDurationMin * 60000;
  return aStart.getTime() < bEnd && aEnd > bStart.getTime();
};

/**
 * Load everything needed to judge availability for one Lagos calendar day.
 * @param {{query: Function}} db
 * @param {{dateStr: string, dayOfWeek: number}} parsedDate
 * @param {{excludeBookingId?: string|number}} [opts]
 */
export async function loadDaySchedule(db, parsedDate, { excludeBookingId = null } = {}) {
  const shopHours = getBusinessHours(parsedDate.dayOfWeek);
  if (isShopClosedDay(parsedDate.dayOfWeek) || !shopHours) {
    return { shopHours: null, shifts: new Map(), bookings: [] };
  }

  await ensureServiceOptionsSchema();

  const workersResult = await db.query(
    "SELECT id FROM users WHERE role IN ('staff', 'manager') AND is_active = true"
  );
  const allWorkerIds = (workersResult?.rows || []).map((w) => String(w.id));

  // Per-worker schedules for the weekday; workers without explicit rows work
  // full shop hours, explicit rows are clamped inside shop hours.
  const shifts = new Map();
  if (allWorkerIds.length > 0) {
    const schedulesResult = await db.query(
      'SELECT worker_id, start_time, end_time, is_available FROM worker_schedules WHERE worker_id = ANY($1) AND day_of_week = $2',
      [allWorkerIds, parsedDate.dayOfWeek]
    );
    const explicit = new Map();
    (schedulesResult?.rows || []).forEach((row) => explicit.set(String(row.worker_id), row));

    for (const wid of allWorkerIds) {
      const row = explicit.get(wid);
      if (!row) {
        shifts.set(wid, { startMin: shopHours.open.minutes, endMin: shopHours.close.minutes });
        continue;
      }
      if (row.is_available === false) continue;
      const start = parseHHMM(String(row.start_time || ''));
      const end = parseHHMM(String(row.end_time || ''));
      const startMin = Math.max(start ? start.minutes : shopHours.open.minutes, shopHours.open.minutes);
      const endMin = Math.min(end ? end.minutes : shopHours.close.minutes, shopHours.close.minutes);
      if (startMin < endMin) shifts.set(wid, { startMin, endMin });
    }
  }

  // Every active booking of the day, assigned or not
  const { startUTC, endUTC } = lagosDayBoundsUTC(parsedDate.dateStr);
  const bookingsResult = await db.query(
    `SELECT b.id,
            b.scheduled_time,
            b.worker_id AS primary_worker_id,
            bw.worker_id AS assigned_worker_id,
            COALESCE(NULLIF(b.duration, 0), NULLIF(svc.total_duration, 0), ${DEFAULT_DURATION_MINUTES}) AS duration
     FROM bookings b
     LEFT JOIN booking_workers bw ON bw.booking_id = b.id AND bw.status = 'active'
     LEFT JOIN LATERAL (
       SELECT SUM(${BOOKING_SERVICE_DURATION} * COALESCE(bs.quantity, 1)) AS total_duration
       FROM booking_services bs
       JOIN services s ON s.id = bs.service_id
       ${BOOKING_OPTION_JOIN}
       WHERE bs.booking_id = b.id
     ) svc ON TRUE
     WHERE b.scheduled_time >= $1
       AND b.scheduled_time < $2
       AND b.status = ANY($3)`,
    [startUTC.toISOString(), endUTC.toISOString(), BLOCKING_BOOKING_STATUSES]
  );

  const byId = new Map();
  (bookingsResult?.rows || []).forEach((row) => {
    const id = String(row.id);
    if (excludeBookingId != null && id === String(excludeBookingId)) return;
    if (!byId.has(id)) {
      byId.set(id, {
        id,
        start: new Date(row.scheduled_time),
        duration: parseInt(row.duration, 10) || DEFAULT_DURATION_MINUTES,
        workers: new Set()
      });
    }
    const entry = byId.get(id);
    if (row.assigned_worker_id) entry.workers.add(String(row.assigned_worker_id));
    else if (row.primary_worker_id) entry.workers.add(String(row.primary_worker_id));
  });

  return { shopHours, shifts, bookings: Array.from(byId.values()) };
}

/**
 * Can a booking of `durationMin` start at `start` (Lagos minutes `startMinutes`)?
 * @param {{shifts: Map, bookings: Array}} schedule
 * @param {Date} start
 * @param {number} startMinutes Lagos wall-clock minutes from midnight
 * @param {number} durationMin
 * @param {string[]} [requestedWorkerIds]
 */
export function isSlotOpen(schedule, start, startMinutes, durationMin, requestedWorkerIds = []) {
  const freeWorkers = [];
  for (const [wid, shift] of schedule.shifts) {
    if (startMinutes < shift.startMin || startMinutes + durationMin > shift.endMin) continue;
    const busy = schedule.bookings.some(
      (b) => b.workers.has(wid) && overlaps(start, durationMin, b.start, b.duration)
    );
    if (!busy) freeWorkers.push(wid);
  }

  const unassigned = schedule.bookings.filter(
    (b) => b.workers.size === 0 && overlaps(start, durationMin, b.start, b.duration)
  );
  const slotStartMs = start.getTime();
  let peakUnassigned = 0;
  for (const u of unassigned) {
    const t = Math.max(slotStartMs, u.start.getTime());
    let concurrent = 0;
    for (const x of unassigned) {
      const xStart = x.start.getTime();
      const xEnd = xStart + x.duration * 60000;
      if (xStart <= t && t < xEnd) concurrent += 1;
    }
    if (concurrent > peakUnassigned) peakUnassigned = concurrent;
  }

  // Unassigned bookings each need one of the free workers at peak concurrency
  if (freeWorkers.length - peakUnassigned < 1) return false;

  const requested = (requestedWorkerIds || []).map(String).filter(Boolean);
  if (requested.length > 0) {
    return requested.some((wid) => freeWorkers.includes(wid));
  }
  return true;
}

/**
 * Compute the list of open 30-minute slots for a Lagos date.
 * @returns {Promise<Array<{time: string, label: string}>>}
 */
export async function computeAvailableSlots(db, parsedDate, {
  durationMinutes = DEFAULT_DURATION_MINUTES,
  workerIds = [],
  now = new Date()
} = {}) {
  const { date: todayLagos, hour, minute } = getLagosParts(now);
  if (parsedDate.dateStr < todayLagos) return [];

  const schedule = await loadDaySchedule(db, parsedDate);
  if (!schedule.shopHours || schedule.shifts.size === 0) return [];

  const duration = Math.max(1, parseInt(durationMinutes, 10) || DEFAULT_DURATION_MINUTES);
  const isToday = parsedDate.dateStr === todayLagos;
  const nowMinutes = hour * 60 + minute;
  const slots = [];

  for (
    let slotMinutes = schedule.shopHours.open.minutes;
    slotMinutes + duration <= schedule.shopHours.close.minutes;
    slotMinutes += SLOT_INTERVAL_MINUTES
  ) {
    // Never offer a time that has already started
    if (isToday && slotMinutes <= nowMinutes) continue;

    const h = Math.floor(slotMinutes / 60);
    const m = slotMinutes % 60;
    const start = lagosTimeToUTC(parsedDate.dateStr, h, m);
    if (isSlotOpen(schedule, start, slotMinutes, duration, workerIds)) {
      slots.push(formatSlotTime(h, m));
    }
  }
  return slots;
}

/**
 * Server-side guard used when a booking is created, so a stale page or two
 * customers grabbing the same last slot cannot overbook the salon.
 * @returns {Promise<boolean>}
 */
export async function isTimeAvailable(db, scheduledTime, durationMinutes, { workerIds = [], excludeBookingId = null } = {}) {
  const start = scheduledTime instanceof Date ? scheduledTime : new Date(scheduledTime);
  if (Number.isNaN(start.getTime())) return false;
  const parsedDate = parseLagosDateStr(getLagosDateStr(start));
  if (!parsedDate) return false;

  const schedule = await loadDaySchedule(db, parsedDate, { excludeBookingId });
  if (!schedule.shopHours || schedule.shifts.size === 0) return false;

  const { hour, minute } = getLagosParts(start);
  const duration = Math.max(1, parseInt(durationMinutes, 10) || DEFAULT_DURATION_MINUTES);
  return isSlotOpen(schedule, start, hour * 60 + minute, duration, workerIds);
}
