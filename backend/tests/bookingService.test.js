import { jest } from '@jest/globals';

// Define mocks before imports
const mockQuery = jest.fn();
const mockGetClient = jest.fn();
const mockSendEmail = jest.fn();
const mockGenerateUniqueBookingNumber = jest.fn().mockResolvedValue('BK-12345');
const mockGenerateBookingNumberWithName = jest.fn().mockResolvedValue('TEST-12345');
const mockIsTimeAvailable = jest.fn().mockResolvedValue(true);

jest.unstable_mockModule('../src/config/db.js', () => ({
  query: mockQuery,
  getClient: mockGetClient
}));

jest.unstable_mockModule('../src/services/email.js', () => ({
  sendEmail: mockSendEmail
}));

jest.unstable_mockModule('../src/utils/bookingUtils.js', () => ({
  generateUniqueBookingNumber: mockGenerateUniqueBookingNumber,
  generateBookingNumberWithName: mockGenerateBookingNumberWithName
}));

jest.unstable_mockModule('../src/utils/slotAvailability.js', () => ({
  isTimeAvailable: mockIsTimeAvailable,
  BLOCKING_BOOKING_STATUSES: ['pending_confirmation', 'scheduled', 'in-progress', 'confirmed']
}));

// Dynamic import after mocking
const { createBooking, restoreStockForBooking } = await import('../src/services/bookingService.js');
const { ensureVoucherSchema } = await import('../src/utils/voucherSchema.js');
const { ensureServiceOptionsSchema } = await import('../src/utils/serviceOptions.js');

const KNOTLESS = '11111111-1111-4111-8111-111111111111';
const OPT_BIG = '22222222-2222-4222-8222-222222222222';
const HAIR = '44444444-4444-4444-8444-444444444444';

// Pick a guaranteed future Wednesday in Lagos (never Tuesday, never in the past)
function futureLagosSlot(targetDayOfWeek, hhmm) {
  const now = new Date();
  const base = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 2));
  while (base.getUTCDay() !== targetDayOfWeek) {
    base.setUTCDate(base.getUTCDate() + 1);
  }
  const y = base.getUTCFullYear();
  const m = String(base.getUTCMonth() + 1).padStart(2, '0');
  const d = String(base.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}T${hhmm}:00+01:00`;
}

describe('BookingService', () => {
  let mockClient;

  beforeEach(async () => {
    jest.clearAllMocks();
    
    // Setup mock client for transactions
    mockClient = {
      query: jest.fn(),
      release: jest.fn()
    };
    mockGetClient.mockResolvedValue(mockClient);

    // Each schema check runs its statements once per process. Run them now with
    // empty answers, so the answers a test sets up all go to the booking's own reads.
    mockQuery.mockResolvedValue({ rows: [] });
    await ensureVoucherSchema();
    await ensureServiceOptionsSchema();
    mockQuery.mockReset();
    mockIsTimeAvailable.mockReset();
    mockIsTimeAvailable.mockResolvedValue(true);
  });

  describe('createBooking', () => {
    const validBookingData = {
      customer_name: 'Test Customer',
      customer_email: 'test@example.com',
      customer_phone: '1234567890',
      customer_type: 'walk_in',
      scheduled_time: futureLagosSlot(3, '10:00'),
      service_ids: [1, 2],
      notes: 'Test notes'
    };

    it('should successfully create a walk-in booking', async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [
          { id: 1, name: 'Service 1', price: 1000, duration: 60 },
          { id: 2, name: 'Service 2', price: 2000, duration: 30 }
        ]
      });
      // Mock product requirements query
      mockQuery.mockResolvedValueOnce({
        rows: []
      });

      // Mock transaction queries
      mockClient.query
        .mockResolvedValueOnce() // BEGIN
        .mockResolvedValueOnce({ // INSERT booking
          rows: [{
            id: 1,
            booking_number: 'TEST-12345',
            customer_name: 'Test Customer',
            status: 'pending_confirmation',
            total_amount: 3000
          }]
        })
        .mockResolvedValueOnce() // INSERT service 1
        .mockResolvedValueOnce() // INSERT service 2
        .mockResolvedValueOnce(); // COMMIT

      const result = await createBooking(validBookingData);

      expect(mockQuery).toHaveBeenCalledWith(
        expect.stringContaining('FROM services'),
        [[1, 2]]
      );

      expect(mockClient.query).toHaveBeenCalledWith('BEGIN');
      expect(mockClient.query).toHaveBeenCalledWith('COMMIT');
      expect(mockClient.release).toHaveBeenCalled();

      // A service without options is recorded without one
      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO booking_services'),
        [1, 1, 1, 1000, 1000, null, null]
      );
      
      expect(result).toHaveProperty('id', 1);
      expect(result.total_amount).toBe(3000);
      expect(result.services).toEqual([
        expect.objectContaining({ id: 1, name: 'Service 1', option_id: null, option_name: null, price: 1000, duration: 60 }),
        expect.objectContaining({ id: 2, name: 'Service 2', option_id: null, option_name: null, price: 2000, duration: 30 })
      ]);
      expect(mockSendEmail).toHaveBeenCalled();
    });

    it('prices and records a style at the option chosen for it', async () => {
      const option = { id: OPT_BIG, name: 'Short – Big', price: '30000.00', duration: 180, max_duration: 240, product_id: HAIR, product_quantity: 1 };
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: KNOTLESS, name: 'Knotless Braids', price: '30000.00', duration: 180, max_duration: 420, options: [option] }]
      });
      // No stock is linked to the style itself; the hair is linked to the option
      mockQuery.mockResolvedValueOnce({ rows: [] });
      mockQuery.mockResolvedValueOnce({ rows: [{ id: HAIR, name: 'Attachment (Big Size) - Black', stock_level: 17 }] });

      mockClient.query
        .mockResolvedValueOnce() // BEGIN
        .mockResolvedValueOnce({ rows: [{ id: 'booking-1' }] }) // INSERT booking
        .mockResolvedValueOnce() // INSERT booking service
        .mockResolvedValueOnce() // UPDATE stock
        .mockResolvedValueOnce(); // COMMIT

      const result = await createBooking({
        ...validBookingData,
        service_ids: [KNOTLESS],
        service_options: { [KNOTLESS]: OPT_BIG }
      });

      // The booking takes the option's price and its longest time
      const insertBooking = mockClient.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO bookings'));
      expect(insertBooking[1]).toEqual(expect.arrayContaining([240, 30000]));

      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('service_option_id, service_option_name'),
        ['booking-1', KNOTLESS, 1, 30000, 30000, OPT_BIG, 'Short – Big']
      );
      expect(mockClient.query).toHaveBeenCalledWith(
        'UPDATE products SET stock_level = stock_level - $1 WHERE id = $2',
        [1, HAIR]
      );
      expect(result.services).toEqual([
        expect.objectContaining({ name: 'Knotless Braids', option_id: OPT_BIG, option_name: 'Short – Big', price: 30000, duration: 180 })
      ]);
    });

    it('refuses a style that has options when no option was chosen', async () => {
      const option = { id: OPT_BIG, name: 'Short – Big', price: '30000.00', duration: 180 };
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: KNOTLESS, name: 'Knotless Braids', price: '30000.00', duration: 180, options: [option] }]
      });

      await expect(createBooking({ ...validBookingData, service_ids: [KNOTLESS] })).rejects.toMatchObject({
        status: 400,
        message: 'Please choose an option for Knotless Braids.'
      });
      expect(mockGetClient).not.toHaveBeenCalled();
    });

    it('stops when the option has no stock left', async () => {
      const option = { id: OPT_BIG, name: 'Short – Big', price: '30000.00', duration: 180, product_id: HAIR, product_quantity: 1 };
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: KNOTLESS, name: 'Knotless Braids', price: '30000.00', duration: 180, options: [option] }]
      });
      mockQuery.mockResolvedValueOnce({ rows: [] });
      mockQuery.mockResolvedValueOnce({ rows: [{ id: HAIR, name: 'Attachment (Big Size) - Black', stock_level: 0 }] });

      await expect(
        createBooking({ ...validBookingData, service_ids: [KNOTLESS], service_options: { [KNOTLESS]: OPT_BIG } })
      ).rejects.toMatchObject({
        status: 409,
        message: 'Insufficient stock for Attachment (Big Size) - Black. Required: 1, Available: 0'
      });
      expect(mockGetClient).not.toHaveBeenCalled();
    });

    it('should throw error if required fields are missing', async () => {
      const invalidData = { ...validBookingData };
      delete invalidData.customer_name;

      await expect(createBooking(invalidData)).rejects.toHaveProperty('status', 400);
    });

    it('should throw error if services are invalid', async () => {
      // Mock services query returning fewer services than requested
      mockQuery.mockResolvedValueOnce({
        rows: [
          { id: 1, name: 'Service 1', price: 1000, duration: 60 }
        ]
      });

      await expect(createBooking(validBookingData)).rejects.toHaveProperty('message', 'One or more services not found or inactive');
    });

    it('rejects bookings on Tuesday (closed day)', async () => {
      await expect(
        createBooking({
          ...validBookingData,
          customer_type: 'pre_booked',
          service_ids: [],
          scheduled_time: futureLagosSlot(2, '10:00')
        })
      ).rejects.toMatchObject({ status: 400, code: 'SHOP_CLOSED' });
      expect(mockGetClient).not.toHaveBeenCalled();
    });

    it('rejects bookings before opening time on Mon–Sat (before 9:00 AM) and Sunday (before 12:30 PM)', async () => {
      await expect(
        createBooking({
          ...validBookingData,
          customer_type: 'pre_booked',
          service_ids: [],
          scheduled_time: futureLagosSlot(1, '08:30')
        })
      ).rejects.toMatchObject({ status: 400, code: 'BEFORE_OPENING_TIME' });

      await expect(
        createBooking({
          ...validBookingData,
          customer_type: 'pre_booked',
          service_ids: [],
          scheduled_time: futureLagosSlot(0, '12:00')
        })
      ).rejects.toMatchObject({ status: 400, code: 'BEFORE_OPENING_TIME' });
    });

    it('rejects pre-booked appointments that finish after closing time', async () => {
      await expect(
        createBooking({
          ...validBookingData,
          customer_type: 'pre_booked',
          service_ids: [], // default 60 mins -> 18:30 + 60 = 19:30 > 19:00 Sunday close
          scheduled_time: futureLagosSlot(0, '18:30')
        })
      ).rejects.toMatchObject({ status: 400, code: 'EXCEEDS_CLOSING_TIME' });
    });

    it('rejects a scheduled unassigned booking with 409 SLOT_UNAVAILABLE when the slot is full', async () => {
      mockIsTimeAvailable.mockResolvedValueOnce(false);

      await expect(
        createBooking({
          ...validBookingData,
          customer_type: 'pre_booked',
          service_ids: [],
          scheduled_time: futureLagosSlot(3, '11:00')
        })
      ).rejects.toMatchObject({ status: 409, code: 'SLOT_UNAVAILABLE' });

      expect(mockIsTimeAvailable).toHaveBeenCalled();
      expect(mockGetClient).not.toHaveBeenCalled();
    });

    it('allows immediate walk-in ("Service Now") into the queue even when slots are full', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-12-16T10:00:00Z')); // Wed 11:00 Lagos
      try {
        mockIsTimeAvailable.mockResolvedValue(false);
        mockClient.query
          .mockResolvedValueOnce() // BEGIN
          .mockResolvedValueOnce({
            rows: [{
              id: 'walkin-now-1',
              booking_number: 'TEST-12345',
              customer_name: 'Walk-in Guest',
              status: 'pending_confirmation',
              total_amount: 0
            }]
          })
          .mockResolvedValueOnce(); // COMMIT

        const result = await createBooking({
          customer_name: 'Walk-in Guest',
          customer_phone: '08012345678',
          customer_type: 'walk_in',
          service_ids: [],
          scheduled_time: '2026-12-16T11:00:00+01:00'
        });

        expect(result).toHaveProperty('id', 'walkin-now-1');
        expect(mockIsTimeAvailable).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });

    it('uses server time and bypasses BEFORE_OPENING_TIME for Service Now walk-ins with skewed client time', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-12-16T07:30:00Z')); // Wed 08:30 Lagos (before 9 AM)
      try {
        mockClient.query
          .mockResolvedValueOnce() // BEGIN
          .mockResolvedValueOnce({
            rows: [{
              id: 'walkin-service-now-2',
              booking_number: 'TEST-12345',
              customer_name: 'Early Walk-in',
              status: 'pending_confirmation',
              total_amount: 0
            }]
          })
          .mockResolvedValueOnce(); // COMMIT

        const result = await createBooking({
          customer_name: 'Early Walk-in',
          customer_phone: '08012345678',
          customer_type: 'walk_in',
          service_now: true,
          service_ids: [],
          scheduled_time: '2026-12-16T06:00:00+01:00' // skewed client clock before opening
        });

        expect(result).toHaveProperty('id', 'walkin-service-now-2');
        const insertCall = mockClient.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO bookings'));
        expect(insertCall[1]).toContain('2026-12-16T07:30:00.000Z');
      } finally {
        jest.useRealTimers();
      }
    });

    it('uses server time in confirmation email for Service Now walk-ins with skewed client time', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-12-16T10:13:00Z')); // Wed 11:13 AM Lagos
      try {
        mockClient.query
          .mockResolvedValueOnce() // BEGIN
          .mockResolvedValueOnce({
            rows: [{
              id: 'walkin-service-now-email',
              booking_number: 'TEST-12345',
              customer_name: 'Walk-in Guest',
              customer_email: 'guest@example.com',
              status: 'pending_confirmation',
              total_amount: 0
            }]
          })
          .mockResolvedValueOnce(); // COMMIT

        await createBooking({
          customer_name: 'Walk-in Guest',
          customer_email: 'guest@example.com',
          customer_phone: '08012345678',
          customer_type: 'walk_in',
          service_now: true,
          service_ids: [],
          scheduled_time: '2026-12-16T17:00:00+01:00' // skewed client clock (5:00 PM Lagos)
        });

        expect(mockSendEmail).toHaveBeenCalledTimes(1);
        const [, , plainText, htmlBody] = mockSendEmail.mock.calls[0];
        expect(plainText).toContain('11:13 AM');
        expect(plainText).not.toContain('05:00 PM');
        expect(htmlBody).toContain('11:13 AM');
        expect(htmlBody).not.toContain('05:00 PM');
      } finally {
        jest.useRealTimers();
      }
    });

    it('should rollback transaction on error', async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [
          { id: 1, name: 'Service 1', price: 1000, duration: 60 },
          { id: 2, name: 'Service 2', price: 2000, duration: 30 }
        ]
      });
      // Mock product requirements query
      mockQuery.mockResolvedValueOnce({
        rows: []
      });

      // Mock transaction error
      mockClient.query
        .mockResolvedValueOnce() // BEGIN
        .mockRejectedValueOnce(new Error('Database error')); // INSERT booking fails

      await expect(createBooking(validBookingData)).rejects.toThrow('Database error');

      expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
      expect(mockClient.release).toHaveBeenCalled();
    });
  });

  describe('restoreStockForBooking', () => {
    it('gives back the stock of the services and of the options chosen', async () => {
      // Stock linked to the booking's services, then stock linked to the options
      mockQuery.mockResolvedValueOnce({ rows: [{ product_id: 'lash-product', quantity_required: 1 }] });
      mockQuery.mockResolvedValueOnce({ rows: [{ product_id: HAIR, product_quantity: 2 }] });

      await restoreStockForBooking('booking-1');

      expect(mockQuery).toHaveBeenCalledWith(
        'UPDATE products SET stock_level = stock_level + $1 WHERE id = $2',
        [1, 'lash-product']
      );
      expect(mockQuery).toHaveBeenCalledWith(
        'UPDATE products SET stock_level = stock_level + $1 WHERE id = $2',
        [2, HAIR]
      );
    });
  });
});
