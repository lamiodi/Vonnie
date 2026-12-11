import { jest } from '@jest/globals';

const mockDbQuery = jest.fn().mockResolvedValue({ rows: [] });
jest.unstable_mockModule('../src/config/db.js', () => ({
  query: mockDbQuery
}));

const {
  computeAvailableSlots,
  isSlotOpen,
  isTimeAvailable
} = await import('../src/utils/slotAvailability.js');
const { parseLagosDateStr, lagosTimeToUTC } = await import('../src/utils/lagosTime.js');
const { ensureServiceOptionsSchema } = await import('../src/utils/serviceOptions.js');

// Build a fake db whose queries answer in sequence: workers, schedules, bookings
function fakeScheduleDb({ workers = [], schedules = [], bookings = [] } = {}) {
  const query = jest
    .fn()
    .mockResolvedValueOnce({ rows: workers.map((id) => ({ id })) })
    .mockResolvedValueOnce({ rows: schedules })
    .mockResolvedValueOnce({ rows: bookings });
  return { query };
}

// Guaranteed future Wednesday in Lagos (never Tuesday, never in the past)
function futureWednesdayStr() {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 2);
  while (d.getUTCDay() !== 3) {
    d.setUTCDate(d.getUTCDate() + 1);
  }
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function futureTuesdayStr() {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 2);
  while (d.getUTCDay() !== 2) {
    d.setUTCDate(d.getUTCDate() + 1);
  }
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

describe('slotAvailability', () => {
  beforeAll(async () => {
    await ensureServiceOptionsSchema();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('computeAvailableSlots', () => {
    it('hides slots when unassigned pending_confirmation bookings fill all chairs', async () => {
      const dateStr = futureWednesdayStr();
      const parsedDate = parseLagosDateStr(dateStr);

      // 2 active workers, 2 unassigned bookings at 10:00 (60 mins)
      const db = fakeScheduleDb({
        workers: ['w1', 'w2'],
        bookings: [
          {
            id: 'b1',
            scheduled_time: `${dateStr}T10:00:00+01:00`,
            duration: 60,
            primary_worker_id: null,
            assigned_worker_id: null
          },
          {
            id: 'b2',
            scheduled_time: `${dateStr}T10:00:00+01:00`,
            duration: 60,
            primary_worker_id: null,
            assigned_worker_id: null
          }
        ]
      });

      const slots = await computeAvailableSlots(db, parsedDate, { durationMinutes: 60 });
      const times = slots.map((s) => s.time);

      // 09:30 (ends 10:30) and 10:00 (ends 11:00) and 10:30 (ends 11:30) all overlap 10:00-11:00
      expect(times).not.toContain('09:30');
      expect(times).not.toContain('10:00');
      expect(times).not.toContain('10:30');

      // 09:00 (ends 10:00) and 11:00 (starts 11:00) do not overlap and stay open
      expect(times).toContain('09:00');
      expect(times).toContain('11:00');
    });

    it('keeps slot open when only 1 of 2 workers is booked, unless specifically requesting the busy worker', async () => {
      const dateStr = futureWednesdayStr();
      const parsedDate = parseLagosDateStr(dateStr);

      const bookingRow = {
        id: 'b1',
        scheduled_time: `${dateStr}T10:00:00+01:00`,
        duration: 60,
        primary_worker_id: 'w1',
        assigned_worker_id: 'w1'
      };

      const anyWorkerSlots = await computeAvailableSlots(
        fakeScheduleDb({ workers: ['w1', 'w2'], bookings: [bookingRow] }),
        parsedDate,
        { durationMinutes: 60 }
      );
      expect(anyWorkerSlots.map((s) => s.time)).toContain('10:00');

      const busyWorkerSlots = await computeAvailableSlots(
        fakeScheduleDb({ workers: ['w1', 'w2'], bookings: [bookingRow] }),
        parsedDate,
        { durationMinutes: 60, workerIds: ['w1'] }
      );
      expect(busyWorkerSlots.map((s) => s.time)).not.toContain('10:00');
      expect(busyWorkerSlots.map((s) => s.time)).toContain('11:00');
    });

    it('respects worker_schedules is_available=false and shortened shift hours', async () => {
      const dateStr = futureWednesdayStr();
      const parsedDate = parseLagosDateStr(dateStr);

      const db = fakeScheduleDb({
        workers: ['w1', 'w2'],
        schedules: [
          { worker_id: 'w1', start_time: '09:00', end_time: '17:00', is_available: false },
          { worker_id: 'w2', start_time: '12:00', end_time: '15:00', is_available: true }
        ]
      });

      const slots = await computeAvailableSlots(db, parsedDate, { durationMinutes: 60 });
      const times = slots.map((s) => s.time);

      expect(times).not.toContain('09:00');
      expect(times).not.toContain('11:30');
      expect(times).toContain('12:00');
      expect(times).toContain('14:00');
      expect(times).not.toContain('14:30'); // 14:30 + 60 = 15:30 > 15:00 shift end
    });

    it('counts peak concurrent unassigned bookings rather than summing non-overlapping ones', () => {
      const dateStr = futureWednesdayStr();
      const schedule = {
        shifts: new Map([
          ['w1', { startMin: 540, endMin: 1230 }],
          ['w2', { startMin: 540, endMin: 1230 }]
        ]),
        bookings: [
          {
            id: 'b1',
            start: new Date(`${dateStr}T10:00:00+01:00`),
            duration: 60, // 10:00 - 11:00
            workers: new Set()
          },
          {
            id: 'b2',
            start: new Date(`${dateStr}T13:00:00+01:00`),
            duration: 60, // 13:00 - 14:00
            workers: new Set()
          }
        ]
      };

      // Candidate 4-hour slot 10:00 - 14:00 overlaps both b1 and b2,
      // but b1 and b2 never overlap each other -> peak concurrency is 1, leaving 1 free chair!
      const open = isSlotOpen(
        schedule,
        lagosTimeToUTC(dateStr, 10, 0),
        10 * 60,
        240
      );
      expect(open).toBe(true);
    });

    it('excludes current/past slots on today in Lagos and returns [] on Tuesday or past dates', async () => {
      // Wednesday 2026-12-09 11:00 Lagos time (10:00 UTC)
      const now = new Date('2026-12-09T10:00:00Z');
      const todayParsed = parseLagosDateStr('2026-12-09');

      const dbToday = fakeScheduleDb({ workers: ['w1'] });
      const todaySlots = await computeAvailableSlots(dbToday, todayParsed, {
        durationMinutes: 60,
        now
      });
      const todayTimes = todaySlots.map((s) => s.time);

      expect(todayTimes).not.toContain('10:30');
      expect(todayTimes).not.toContain('11:00'); // slotMinutes <= nowMinutes
      expect(todayTimes).toContain('11:30');

      const tuesdaySlots = await computeAvailableSlots(
        fakeScheduleDb({ workers: ['w1'] }),
        parseLagosDateStr(futureTuesdayStr()),
        { now }
      );
      expect(tuesdaySlots).toEqual([]);

      const pastSlots = await computeAvailableSlots(
        fakeScheduleDb({ workers: ['w1'] }),
        parseLagosDateStr('2026-12-08'),
        { now }
      );
      expect(pastSlots).toEqual([]);
    });
  });

  describe('isTimeAvailable', () => {
    it('returns false when all chairs are occupied and true when a chair is open', async () => {
      const dateStr = futureWednesdayStr();
      const targetTime = new Date(`${dateStr}T14:00:00+01:00`);

      const fullDb = fakeScheduleDb({
        workers: ['w1'],
        bookings: [
          {
            id: 'b1',
            scheduled_time: `${dateStr}T13:30:00+01:00`,
            duration: 90,
            primary_worker_id: null,
            assigned_worker_id: null
          }
        ]
      });
      expect(await isTimeAvailable(fullDb, targetTime, 60)).toBe(false);

      const openDb = fakeScheduleDb({
        workers: ['w1', 'w2'],
        bookings: [
          {
            id: 'b1',
            scheduled_time: `${dateStr}T13:30:00+01:00`,
            duration: 90,
            primary_worker_id: null,
            assigned_worker_id: null
          }
        ]
      });
      expect(await isTimeAvailable(openDb, targetTime, 60)).toBe(true);
    });
  });
});
