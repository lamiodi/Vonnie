import { jest } from '@jest/globals';
import request from 'supertest';
import express from 'express';

const mockQuery = jest.fn();
const mockGetClient = jest.fn();
const mockClientQuery = jest.fn();
const mockClientRelease = jest.fn();

jest.unstable_mockModule('../src/config/db.js', () => ({
  query: mockQuery,
  getClient: mockGetClient
}));

jest.unstable_mockModule('../src/config/database.js', () => ({
  query: mockQuery
}));

jest.unstable_mockModule('../src/middleware/auth.js', () => ({
  authenticate: (req, _res, next) => {
    req.user = { id: 'staff-1', role: 'manager', name: 'Test Manager' };
    next();
  },
  authorize: () => (_req, _res, next) => next()
}));

jest.unstable_mockModule('../src/utils/voucherSchema.js', () => ({
  ensureVoucherSchema: jest.fn().mockResolvedValue(undefined),
  normalizeVoucherCode: (code) => String(code || '').trim().toUpperCase(),
  validateVoucherRecord: () => ({ valid: false, reason: 'Not found' })
}));

jest.unstable_mockModule('../src/utils/serviceOptions.js', () => ({
  BOOKING_OPTION_JOIN: '',
  BOOKING_SERVICE_LABEL: "''",
  ensureServiceOptionsSchema: jest.fn().mockResolvedValue(undefined),
  resolveServiceWithOption: jest.fn()
}));

jest.unstable_mockModule('../src/services/email.js', () => ({
  sendEmail: jest.fn().mockResolvedValue(true),
  sendPOSTransactionEmail: jest.fn().mockResolvedValue(true),
  sendPaymentConfirmation: jest.fn().mockResolvedValue(true),
  sendVoucherRedemptionEmail: jest.fn().mockResolvedValue(true)
}));

const { default: posRouter } = await import('../src/routes/pos.js');

const app = express();
app.use(express.json());
app.use('/api/pos', posRouter);

const TXN_ID = '11111111-1111-4111-8111-111111111111';

describe('POS miscellaneous charges checkout & retrieval', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetClient.mockResolvedValue({
      query: mockClientQuery,
      release: mockClientRelease
    });
    mockQuery.mockImplementation((sql) => {
      if (String(sql).includes("to_regclass('pos_misc_charges')")) {
        return Promise.resolve({ rows: [{ ready: true }] });
      }
      return Promise.resolve({ rows: [] });
    });
  });

  it('records a misc-charge-only walk-in checkout in pos_transactions and pos_misc_charges', async () => {
    mockClientQuery.mockImplementation((sql) => {
      const text = String(sql);
      if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK') {
        return Promise.resolve({ rows: [] });
      }
      if (text.includes('SELECT * FROM pos_transactions WHERE payment_reference')) {
        return Promise.resolve({ rows: [] });
      }
      if (text.includes('INSERT INTO pos_transactions')) {
        return Promise.resolve({
          rows: [{
            id: TXN_ID,
            transaction_number: 'TXN-12345',
            customer_name: 'Jane Doe',
            customer_phone: '08012345678',
            subtotal: 5000,
            discount_amount: 0,
            total_amount: 5000,
            payment_method: 'bank_transfer_pos',
            payment_status: 'completed',
            status: 'completed',
            payment_reference: 'REF-999'
          }]
        });
      }
      if (text.includes('INSERT INTO pos_misc_charges')) {
        return Promise.resolve({
          rows: [{
            id: '22222222-2222-4222-8222-222222222222',
            transaction_id: TXN_ID,
            name: 'Late Fee',
            amount: 5000
          }]
        });
      }
      return Promise.resolve({ rows: [] });
    });

    const response = await request(app)
      .post('/api/pos/checkout')
      .send({
        booking_number: null,
        items: [],
        customer_info: { name: 'Jane Doe', phone: '08012345678' },
        payment_method: 'bank_transfer_pos',
        payment_reference: 'REF-999',
        payment_status: 'completed',
        misc_charges: [{ name: 'Late Fee', amount: 5000 }]
      });

    expect(response.status).toBe(201);
    expect(response.body.success).toBe(true);
    expect(response.body.data.misc_charges).toEqual([
      expect.objectContaining({ transaction_id: TXN_ID, name: 'Late Fee', amount: 5000 })
    ]);

    const txnInsertCall = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO pos_transactions')
    );
    expect(txnInsertCall).toBeDefined();
    expect(txnInsertCall[1][4]).toBe(5000); // subtotal
    expect(txnInsertCall[1][6]).toBe(5000); // net_payable / total_amount
    expect(txnInsertCall[1][7]).toBe('bank_transfer_pos');

    const miscInsertCall = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO pos_misc_charges')
    );
    expect(miscInsertCall).toBeDefined();
    expect(miscInsertCall[1]).toEqual([TXN_ID, 'Late Fee', 5000]);

    const commitCall = mockClientQuery.mock.calls.find(([sql]) => sql === 'COMMIT');
    expect(commitCall).toBeDefined();
  });

  it('rejects a completely empty checkout with 400 EMPTY_CHECKOUT', async () => {
    mockClientQuery.mockResolvedValue({ rows: [] });

    const response = await request(app)
      .post('/api/pos/checkout')
      .send({
        booking_number: null,
        items: [],
        misc_charges: [],
        payment_method: 'bank_transfer_pos',
        payment_reference: 'REF-000',
        payment_status: 'completed'
      });

    expect(response.status).toBe(400);
    expect(response.body.error?.code || response.body.code).toBe('EMPTY_CHECKOUT');
    expect(mockClientQuery).toHaveBeenCalledWith('ROLLBACK');
  });

  it('rejects an invalid misc charge (missing name or non-positive amount) with 400 INVALID_MISC_CHARGE', async () => {
    mockClientQuery.mockResolvedValue({ rows: [] });

    const response = await request(app)
      .post('/api/pos/checkout')
      .send({
        booking_number: null,
        items: [],
        misc_charges: [{ name: '   ', amount: -500 }],
        payment_method: 'bank_transfer_pos',
        payment_reference: 'REF-001',
        payment_status: 'completed'
      });

    expect(response.status).toBe(400);
    expect(response.body.error?.code || response.body.code).toBe('INVALID_MISC_CHARGE');
    expect(mockClientQuery).toHaveBeenCalledWith('ROLLBACK');
  });

  it('returns misc_charges from pos_misc_charges on GET /transactions/:id for walk-in misc-charge-only transactions', async () => {
    mockQuery.mockImplementation((sql) => {
      const text = String(sql);
      if (text.includes("to_regclass('pos_misc_charges')")) {
        return Promise.resolve({ rows: [{ ready: true }] });
      }
      if (text.includes('FROM pos_transactions pt')) {
        return Promise.resolve({
          rows: [{
            id: TXN_ID,
            transaction_number: 'TXN-12345',
            booking_id: null,
            total_amount: 5000,
            payment_method: 'bank_transfer_pos',
            payment_status: 'completed'
          }]
        });
      }
      if (text.includes('FROM pos_transaction_items pti')) {
        return Promise.resolve({ rows: [] });
      }
      if (text.includes('FROM pos_misc_charges')) {
        return Promise.resolve({
          rows: [{ id: 'misc-1', transaction_id: TXN_ID, name: 'Late Fee', amount: 5000 }]
        });
      }
      return Promise.resolve({ rows: [] });
    });

    const response = await request(app).get(`/api/pos/transactions/${TXN_ID}`);

    expect(response.status).toBe(200);
    expect(response.body.items).toEqual([]);
    expect(response.body.misc_charges).toEqual([
      { id: 'misc-1', transaction_id: TXN_ID, name: 'Late Fee', amount: 5000 }
    ]);
  });
});
