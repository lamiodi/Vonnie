// Frontend Lagos wall-clock helpers (Africa/Lagos, UTC+1, no DST).
// Keeps booking calendars, slot selections, walk-in timestamps, and confirmations
// accurate even when customers or staff browse from outside Nigeria or on PCs
// whose system clock is drifted.

export const LAGOS_TIMEZONE = 'Africa/Lagos';
const LAGOS_OFFSET_MS = 60 * 60 * 1000; // Africa/Lagos is fixed UTC+1 (no DST)
const DRIFT_NOTIFY_THRESHOLD_MS = 15 * 1000;

const pad2 = (n) => String(n).padStart(2, '0');

let serverTimeOffsetMs = 0;
let serverTimeVersion = 0;
const serverTimeListeners = new Set();

/**
 * Current instant adjusted by the latest server clock offset (if synced).
 */
export function getServerNow() {
  return new Date(Date.now() + serverTimeOffsetMs);
}

/**
 * Monotonic version bumped whenever server clock sync shifts by >= 15s.
 */
export function getServerTimeVersion() {
  return serverTimeVersion;
}

/**
 * Subscribe to significant server-clock offset updates. Returns unsubscribe fn.
 */
export function subscribeServerTime(listener) {
  if (typeof listener !== 'function') return () => {};
  serverTimeListeners.add(listener);
  return () => {
    serverTimeListeners.delete(listener);
  };
}

/**
 * Synchronize client clock offset using an authoritative server timestamp
 * (ISO string, HTTP Date header, or Date instance).
 */
export function syncServerTime(serverDateInput) {
  if (!serverDateInput) return false;
  const serverMs = serverDateInput instanceof Date
    ? serverDateInput.getTime()
    : Date.parse(String(serverDateInput));
  if (!Number.isFinite(serverMs)) return false;

  const prevOffset = serverTimeOffsetMs;
  const nextOffset = serverMs - Date.now();
  serverTimeOffsetMs = nextOffset;

  if (Math.abs(nextOffset - prevOffset) >= DRIFT_NOTIFY_THRESHOLD_MS) {
    serverTimeVersion += 1;
    serverTimeListeners.forEach((listener) => {
      try {
        listener(serverTimeVersion);
      } catch {
        // Ignore subscriber errors so one component cannot break sync
      }
    });
  }
  return true;
}

/**
 * Extract and sync server time from an Axios/API response object.
 */
export function syncServerTimeFromResponse(response) {
  if (!response || typeof response !== 'object') return false;
  const headers = response.headers || {};
  const candidate =
    response.data?.timestamp ||
    response.timestamp ||
    headers['x-server-time'] ||
    headers['X-Server-Time'] ||
    headers.date ||
    headers.Date;
  return syncServerTime(candidate);
}

/**
 * Reset server-clock state (for Jest unit tests).
 */
export function resetServerTimeForTests() {
  serverTimeOffsetMs = 0;
  serverTimeVersion = 0;
  serverTimeListeners.clear();
}

/**
 * Extract Lagos wall-clock date/time components for an instant.
 * Computed directly via fixed UTC+1 arithmetic so results are identical across
 * every OS/browser regardless of ICU/Intl timezone builds.
 */
export function getLagosNowParts(date = getServerNow()) {
  const instant = date instanceof Date ? date : new Date(date);
  const validInstant = Number.isNaN(instant.getTime()) ? getServerNow() : instant;
  const lagos = new Date(validInstant.getTime() + LAGOS_OFFSET_MS);

  const year = lagos.getUTCFullYear();
  const month = lagos.getUTCMonth() + 1;
  const day = lagos.getUTCDate();
  const hour = lagos.getUTCHours();
  const minute = lagos.getUTCMinutes();
  const second = lagos.getUTCSeconds();
  const dayOfWeek = lagos.getUTCDay();

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    dayOfWeek,
    dateStr: `${year}-${pad2(month)}-${pad2(day)}`,
    timeStr: `${pad2(hour)}:${pad2(minute)}`
  };
}

/**
 * Local midnight Date object representing today's calendar date in Lagos.
 * Ideal for react-calendar `value` and `minDate` regardless of browser timezone.
 */
export function getLagosTodayDate(now = getServerNow()) {
  const { year, month, day } = getLagosNowParts(now);
  return new Date(year, month - 1, day, 0, 0, 0, 0);
}

/**
 * Normalize a calendar Date to local midnight.
 */
export function startOfCalendarDay(date) {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

/**
 * True when the calendar date falls on Tuesday (shop closed day).
 */
export function isTuesdayDate(date) {
  return Boolean(date && typeof date.getDay === 'function' && date.getDay() === 2);
}

/**
 * First open booking date in Lagos: today, or Wednesday if Lagos today is Tuesday.
 */
export function getInitialBookingDate(now = getServerNow()) {
  const today = getLagosTodayDate(now);
  if (isTuesdayDate(today)) {
    today.setDate(today.getDate() + 1);
  }
  return today;
}

/**
 * Format a calendar Date object as 'YYYY-MM-DD' without relying on locale formatting.
 */
export function formatCalendarDateStr(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/**
 * Convert an ISO timestamp (or Date) into a calendar Date + 'HH:MM' in Lagos wall-clock time.
 */
export function getLagosDateAndTime(timestamp) {
  const dateObj = timestamp instanceof Date ? timestamp : new Date(timestamp);
  if (Number.isNaN(dateObj.getTime())) {
    return { date: getLagosTodayDate(), time: '', dateStr: '' };
  }
  const { year, month, day, timeStr, dateStr } = getLagosNowParts(dateObj);
  return {
    date: new Date(year, month - 1, day, 0, 0, 0, 0),
    time: timeStr,
    dateStr
  };
}

/**
 * Build an ISO-8601 string with explicit Lagos offset (+01:00) for current Lagos wall clock.
 */
export function getLagosNowISO(now = getServerNow()) {
  const { dateStr, hour, minute, second } = getLagosNowParts(now);
  return {
    iso: `${dateStr}T${pad2(hour)}:${pad2(minute)}:${pad2(second)}+01:00`,
    dateStr,
    timeStr: `${pad2(hour)}:${pad2(minute)}`
  };
}

/**
 * Format a 24-hour 'HH:MM' slot string into 12-hour lowercase label (e.g. '14:30' -> '2:30pm').
 */
export function formatTime12h(hhmm) {
  if (typeof hhmm !== 'string') return '';
  const match = /^(\d{1,2}):(\d{2})/.exec(hhmm.trim());
  if (!match) return hhmm;
  const hour = Number(match[1]);
  const minute = match[2];
  if (Number.isNaN(hour)) return hhmm;
  const period = hour >= 12 ? 'pm' : 'am';
  const h12 = hour % 12 || 12;
  return `${h12}:${minute}${period}`;
}

/**
 * Returns true if the given Lagos date ('YYYY-MM-DD') + 24h time ('HH:MM')
 * has already passed relative to current Lagos wall-clock time.
 */
export function isPastLagosSlot(dateStr, timeStr, now = getServerNow()) {
  if (!dateStr || !timeStr) return false;
  const { dateStr: todayStr, hour, minute } = getLagosNowParts(now);
  if (dateStr < todayStr) return true;
  if (dateStr > todayStr) return false;
  const match = /^(\d{1,2}):(\d{2})/.exec(String(timeStr).trim());
  if (!match) return false;
  const slotMinutes = Number(match[1]) * 60 + Number(match[2]);
  const nowMinutes = hour * 60 + minute;
  return slotMinutes <= nowMinutes;
}
