// Frontend Lagos wall-clock helpers (Africa/Lagos, UTC+1, no DST).
// Keeps booking calendars, slot selections, walk-in timestamps, and confirmations
// accurate even when customers or staff browse from outside Nigeria.

export const LAGOS_TIMEZONE = 'Africa/Lagos';

const pad2 = (n) => String(n).padStart(2, '0');

/**
 * Extract Lagos wall-clock date/time components for an instant.
 * Safely guards ICU builds where hour12: false emits '24' for midnight.
 */
export function getLagosNowParts(date = new Date()) {
  const parts = {};
  for (const p of new Intl.DateTimeFormat('en-CA', {
    timeZone: LAGOS_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date)) {
    parts[p.type] = p.value;
  }
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const hour = Number(parts.hour === '24' ? '0' : parts.hour);
  const minute = Number(parts.minute);
  const second = Number(parts.second);
  const dayOfWeek = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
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
export function getLagosTodayDate(now = new Date()) {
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
export function getInitialBookingDate(now = new Date()) {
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
export function getLagosNowISO(now = new Date()) {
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
export function isPastLagosSlot(dateStr, timeStr, now = new Date()) {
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
