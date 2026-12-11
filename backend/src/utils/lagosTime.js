// All attendance "days" are Lagos calendar days (Africa/Lagos, UTC+1, no DST).
// Timestamps are stored in Postgres as timestamptz (UTC); these helpers convert
// between the storage format and Lagos wall-clock labels without re-parsing
// locale strings (which silently yields Invalid Date on some ICU builds).

const LAGOS_TZ = 'Africa/Lagos';

/**
 * Get the Lagos wall-clock components for an instant.
 * @param {Date} date
 * @returns {{date: string, hour: number, minute: number, second: number}}
 *   date is 'YYYY-MM-DD' (en-CA format).
 */
export function getLagosParts(date = new Date()) {
  const parts = {};
  for (const p of new Intl.DateTimeFormat('en-CA', {
    timeZone: LAGOS_TZ,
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
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour === '24' ? '0' : parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second)
  };
}

/**
 * Today's (or the given instant's) calendar date in Lagos as 'YYYY-MM-DD'.
 */
export function getLagosDateStr(date = new Date()) {
  return getLagosParts(date).date;
}

/**
 * Today's (or the given instant's) day of the week in Lagos (0 = Sunday, 1 = Monday, ..., 6 = Saturday).
 */
export function getLagosDayOfWeek(date = new Date()) {
  const dateStr = getLagosDateStr(date);
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

// Shop operating schedule (Lagos time).
// Opening / staff resumption is 9:00 AM Monday & Wednesday–Saturday and
// 12:30 PM on Sunday; closing is 8:30 PM Mon–Sat and 7:00 PM on Sunday.
// The shop is closed every Tuesday, so attendance is not recorded that day.
export const BUSINESS_SCHEDULE = {
  CLOSED_DAY: 2, // Tuesday
  RESUMPTION: {
    DEFAULT: { hour: 9, minute: 0 },   // Mon, Wed–Sat 9:00 AM
    0: { hour: 12, minute: 30 },       // Sunday 12:30 PM
  },
  BOOKING_OPENING: {
    DEFAULT: { hour: 9, minute: 0 },   // Mon, Wed–Sat 9:00 AM
    0: { hour: 12, minute: 30 },       // Sunday 12:30 PM
  },
  CLOSING: {
    DEFAULT: { hour: 20, minute: 30 }, // Mon–Sat 8:30 PM
    0: { hour: 19, minute: 0 },        // Sunday 7:00 PM
  },
};

/**
 * Is the given Lagos day of week a non-working day for the shop?
 */
export function isShopClosedDay(dayOfWeek = getLagosDayOfWeek()) {
  return dayOfWeek === BUSINESS_SCHEDULE.CLOSED_DAY;
}

/**
 * The shop's staff resumption time for the given Lagos day of week,
 * or null on the closed day.
 */
export function getBusinessResumption(dayOfWeek = getLagosDayOfWeek()) {
  if (isShopClosedDay(dayOfWeek)) return null;
  return BUSINESS_SCHEDULE.RESUMPTION[dayOfWeek] || BUSINESS_SCHEDULE.RESUMPTION.DEFAULT;
}

/**
 * The shop's customer booking opening time for the given Lagos day of week,
 * or null on the closed day.
 */
export function getBookingOpening(dayOfWeek = getLagosDayOfWeek()) {
  if (isShopClosedDay(dayOfWeek)) return null;
  return BUSINESS_SCHEDULE.BOOKING_OPENING[dayOfWeek] || BUSINESS_SCHEDULE.BOOKING_OPENING.DEFAULT;
}

/**
 * The shop's closing time for the given Lagos day of week,
 * or null on the closed day.
 */
export function getBusinessClosing(dayOfWeek = getLagosDayOfWeek()) {
  if (isShopClosedDay(dayOfWeek)) return null;
  return BUSINESS_SCHEDULE.CLOSING[dayOfWeek] || BUSINESS_SCHEDULE.CLOSING.DEFAULT;
}

const pad2 = (n) => String(n).padStart(2, '0');

/**
 * Parse and strictly validate a 'YYYY-MM-DD' Lagos calendar date string.
 * Rejects malformed strings and rolled-over dates like '2026-02-31'.
 * @param {string} dateStr
 * @returns {{year: number, month: number, day: number, dateStr: string, dayOfWeek: number}|null}
 */
export function parseLagosDateStr(dateStr) {
  if (typeof dateStr !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(utc.getTime()) ||
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return null;
  }
  return {
    year,
    month,
    day,
    dateStr: `${year}-${pad2(month)}-${pad2(day)}`,
    dayOfWeek: utc.getUTCDay()
  };
}

/**
 * Parse 'HH:MM' or 'HH:MM:SS' into hour/minute/total-minutes-from-midnight.
 * @param {string} timeStr
 * @returns {{hour: number, minute: number, minutes: number}|null}
 */
export function parseHHMM(timeStr) {
  if (typeof timeStr !== 'string') return null;
  const match = /^([0-1]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(timeStr.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return { hour, minute, minutes: hour * 60 + minute };
}

/**
 * Customer booking operating window for a given Lagos day of week, or null when closed.
 */
export function getBusinessHours(dayOfWeek = getLagosDayOfWeek()) {
  const open = getBookingOpening(dayOfWeek);
  const close = getBusinessClosing(dayOfWeek);
  if (!open || !close) return null;
  return {
    open: { ...open, minutes: open.hour * 60 + open.minute },
    close: { ...close, minutes: close.hour * 60 + close.minute },
    openStr: `${pad2(open.hour)}:${pad2(open.minute)}`,
    closeStr: `${pad2(close.hour)}:${pad2(close.minute)}`
  };
}

/**
 * Default 7-day worker schedule matching staff resumption and closing hours.
 */
export function getDefaultWorkerSchedule() {
  return Array.from({ length: 7 }, (_, dayOfWeek) => {
    const resumption = getBusinessResumption(dayOfWeek);
    const closing = getBusinessClosing(dayOfWeek);
    if (!resumption || !closing) {
      const defOpen = BUSINESS_SCHEDULE.RESUMPTION.DEFAULT;
      const defClose = BUSINESS_SCHEDULE.CLOSING.DEFAULT;
      return {
        day_of_week: dayOfWeek,
        start_time: `${pad2(defOpen.hour)}:${pad2(defOpen.minute)}`,
        end_time: `${pad2(defClose.hour)}:${pad2(defClose.minute)}`,
        is_available: false
      };
    }
    return {
      day_of_week: dayOfWeek,
      start_time: `${pad2(resumption.hour)}:${pad2(resumption.minute)}`,
      end_time: `${pad2(closing.hour)}:${pad2(closing.minute)}`,
      is_available: true
    };
  });
}

/**
 * Convert a Lagos wall-clock date + hour/minute into a UTC Date instant.
 * Africa/Lagos is fixed UTC+1 (no DST).
 */
export function lagosTimeToUTC(dateStr, hour, minute = 0) {
  const parsed = parseLagosDateStr(dateStr);
  if (!parsed) return new Date(NaN);
  return new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day, hour - 1, minute, 0, 0));
}

/**
 * Format a Lagos wall-clock hour/minute as a booking slot payload.
 * Example: (8, 30) -> { time: '08:30', label: '8:30am' }
 */
export function formatSlotTime(hour, minute) {
  const ampm = hour >= 12 ? 'pm' : 'am';
  const h12 = hour % 12 || 12;
  return {
    time: `${pad2(hour)}:${pad2(minute)}`,
    label: `${h12}:${pad2(minute)}${ampm}`
  };
}

/**
 * Format an instant as a full Lagos wall-clock date & time string for emails.
 */
export function formatLagosDateTime(date = new Date()) {
  return new Date(date).toLocaleString('en-US', {
    timeZone: LAGOS_TZ,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function formatHourMinute12h(hour, minute) {
  const ampm = hour >= 12 ? 'PM' : 'AM';
  const h12 = hour % 12 || 12;
  return `${h12}:${pad2(minute)} ${ampm}`;
}

/**
 * Validate that a booking instant (and optional duration) falls within Lagos
 * shop operating hours and not on the closed day (Tuesday).
 * Immediate in-salon walk-ins (within 60 mins of `now`) are allowed to finish
 * past closing as long as they start while the shop is open.
 * @returns {{isValid: boolean, code?: string, message?: string}}
 */
export function validateBookingShopHours(
  scheduledTime,
  durationMinutes = 60,
  { isWalkIn = false, now = new Date() } = {}
) {
  const dateObj = scheduledTime instanceof Date ? scheduledTime : new Date(scheduledTime);
  if (Number.isNaN(dateObj.getTime())) {
    return { isValid: false, code: 'INVALID_SCHEDULED_TIME', message: 'Invalid scheduled time.' };
  }

  const parts = getLagosParts(dateObj);
  const parsedDate = parseLagosDateStr(parts.date);
  if (!parsedDate || isShopClosedDay(parsedDate.dayOfWeek)) {
    return {
      isValid: false,
      code: 'SHOP_CLOSED',
      message: 'The salon is closed on Tuesdays. Please choose another day.'
    };
  }

  const hours = getBusinessHours(parsedDate.dayOfWeek);
  const startMinutes = parts.hour * 60 + parts.minute;
  const duration = Math.max(0, Number(durationMinutes) || 0);
  const isImmediateWalkIn =
    isWalkIn && Math.abs(dateObj.getTime() - now.getTime()) <= 60 * 60 * 1000;

  if (startMinutes < hours.open.minutes) {
    const openLabel = formatHourMinute12h(hours.open.hour, hours.open.minute);
    const dayLabel = parsedDate.dayOfWeek === 0 ? 'on Sundays' : 'Monday & Wednesday–Saturday';
    return {
      isValid: false,
      code: 'BEFORE_OPENING_TIME',
      message: `The salon opens at ${openLabel} ${dayLabel}. Please choose a time within operating hours.`
    };
  }

  if (startMinutes >= hours.close.minutes) {
    const closeLabel = formatHourMinute12h(hours.close.hour, hours.close.minute);
    const dayLabel = parsedDate.dayOfWeek === 0 ? 'on Sundays' : 'Monday & Wednesday–Saturday';
    return {
      isValid: false,
      code: 'AFTER_CLOSING_TIME',
      message: `The salon closes at ${closeLabel} ${dayLabel}. Please choose an earlier time.`
    };
  }

  if (!isImmediateWalkIn && duration > 0 && startMinutes + duration > hours.close.minutes) {
    const closeLabel = formatHourMinute12h(hours.close.hour, hours.close.minute);
    return {
      isValid: false,
      code: 'EXCEEDS_CLOSING_TIME',
      message: `This appointment would finish after our ${closeLabel} closing time. Please choose an earlier time.`
    };
  }

  return { isValid: true };
}

/**
 * Is the current Lagos wall clock strictly after the given resumption time?
 * Matches the previous Date-comparison semantics (exactly the resumption time
 * is not late). When no resumption is passed, the day-aware shop schedule is
 * used and a closed day is never late.
 */
export function isLateNow(resumption = null) {
  const effective = resumption || getBusinessResumption();
  if (!effective) return false;
  const { hour, minute } = getLagosParts();
  return hour * 60 + minute > effective.hour * 60 + effective.minute;
}

/**
 * Format an instant as a Lagos wall-clock time string, e.g. "09:45 AM".
 */
export function formatLagosTime(date = new Date()) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: LAGOS_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }).format(date);
}

/**
 * UTC Date boundaries for a Lagos calendar day.
 * @param {string} lagosDateStr 'YYYY-MM-DD'
 * @returns {{startUTC: Date, endUTC: Date}} endUTC is exclusive
 */
export function lagosDayBoundsUTC(lagosDateStr) {
  // Lagos is fixed UTC+1, so midnight Lagos = 23:00 UTC of the previous day.
  const startUTC = new Date(`${lagosDateStr}T00:00:00+01:00`);
  const endUTC = new Date(startUTC.getTime() + 24 * 60 * 60 * 1000);
  return { startUTC, endUTC };
}
