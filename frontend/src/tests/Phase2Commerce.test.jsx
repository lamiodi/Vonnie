import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import toast from 'react-hot-toast';
import CouponManagement from '../components/CouponManagement';
import TransactionManagement from '../components/TransactionManagement';
import { apiGet, apiPost, API_ENDPOINTS } from '../utils/api';

let mockRole = 'staff';

jest.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u1', role: mockRole, name: 'Test User' },
    hasRole: (role) => mockRole === role,
  }),
}));

jest.mock('react-hot-toast', () => {
  const toastFn = { success: jest.fn(), error: jest.fn(), loading: jest.fn(), dismiss: jest.fn() };
  return { __esModule: true, default: toastFn, toast: toastFn };
});

jest.mock('../utils/api', () => ({
  ...jest.requireActual('../utils/api'),
  apiGet: jest.fn(),
  apiPost: jest.fn(),
  apiPut: jest.fn(),
  apiPatch: jest.fn(),
}));

describe('Phase 2: Coupons & Transactions fixes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRole = 'staff';
  });

  test('CouponManagement: hides View Usage from staff, classifies Scheduled/Exhausted, and surfaces real error messages', async () => {
    mockRole = 'staff';
    apiGet.mockResolvedValue([
      {
        id: 'c-active',
        code: 'NOW10',
        name: 'Active 10%',
        discount_type: 'percentage',
        discount_value: 10,
        used_count: 2,
        usage_limit: 10,
        valid_from: '2020-01-01T00:00:00Z',
        valid_until: '2030-01-01T00:00:00Z',
        is_active: true,
      },
      {
        id: 'c-sched',
        code: 'FUTURE20',
        name: 'Future 20%',
        discount_type: 'percentage',
        discount_value: 20,
        used_count: 0,
        valid_from: '2030-01-01T00:00:00Z',
        valid_until: '2031-01-01T00:00:00Z',
        is_active: true,
      },
      {
        id: 'c-exhaust',
        code: 'MAXED',
        name: 'Maxed Out Deal',
        discount_type: 'fixed',
        discount_value: 1000,
        used_count: 5,
        usage_limit: 5,
        valid_from: '2020-01-01T00:00:00Z',
        valid_until: '2030-01-01T00:00:00Z',
        is_active: true,
      },
    ]);

    const { unmount } = render(<CouponManagement />);
    await waitFor(() => {
      expect(screen.getByText('NOW10')).toBeInTheDocument();
    });

    expect(screen.queryByRole('button', { name: /View Usage/i })).not.toBeInTheDocument();
    expect(screen.getByText('Scheduled')).toBeInTheDocument();
    expect(screen.getByText('Exhausted')).toBeInTheDocument();
    unmount();

    // Manager sees Edit and extracts backend error messages on submit failure
    mockRole = 'manager';
    apiPost.mockRejectedValue({
      success: false,
      error: { code: 'DUPLICATE_COUPON_CODE', message: 'Coupon code already exists' },
    });

    render(<CouponManagement />);
    await waitFor(() => {
      expect(screen.getByText('NOW10')).toBeInTheDocument();
    });
    expect(screen.getAllByRole('button', { name: /View Usage/i }).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: /Create new coupon/i }));
    fireEvent.change(screen.getByPlaceholderText('e.g., SAVE20'), { target: { value: ' dup ' } });
    fireEvent.change(screen.getByPlaceholderText('e.g., 20% Off Sale'), { target: { value: 'Dup Test' } });
    fireEvent.change(screen.getByPlaceholderText('20'), { target: { value: '15' } });
    const dateInputs = document.querySelectorAll('input[type="datetime-local"]');
    fireEvent.change(dateInputs[0], { target: { value: '2026-12-01T09:00' } });
    fireEvent.change(dateInputs[1], { target: { value: '2030-12-31T20:00' } });

    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create new coupon' }));
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Error saving coupon: Coupon code already exists');
    });
  });

  test('TransactionManagement: hides Pending tab for staff, shows pagination & coupon discount details for manager', async () => {
    mockRole = 'staff';
    apiGet.mockImplementation((url) => {
      if (String(url).startsWith(API_ENDPOINTS.POS_TRANSACTIONS_PENDING)) {
        return Promise.resolve({
          transactions: [],
          pagination: { page: 1, limit: 20, total: 1, pages: 1 },
        });
      }
      if (String(url).includes('/transactions/tx-1')) {
        return Promise.resolve({
          id: 'tx-1',
          transaction_number: 'TXN-1001',
          created_at: '2026-12-10T10:00:00Z',
          subtotal: 20000,
          discount_amount: 2000,
          total_amount: 18000,
          payment_method: 'transfer',
          payment_status: 'pending',
          status: 'pending',
          coupon_code: 'SAVE10',
          coupon_name: '10% Off',
          discount_type: 'percentage',
          discount_value: 10,
          items: [
            { product_id: 'p1', product_name: 'Wig Cap', size: 'M', quantity: 1, unit_price: 20000, total_price: 20000 },
          ],
          misc_charges: [],
        });
      }
      return Promise.resolve({
        transactions: [
          {
            id: 'tx-1',
            transaction_number: 'TXN-1001',
            created_at: '2026-12-10T10:00:00Z',
            total_amount: 18000,
            payment_method: 'transfer',
            payment_status: 'pending',
            status: 'pending',
            coupon_code: 'SAVE10',
            created_by_name: 'Chidi',
          },
        ],
        pagination: { page: 1, limit: 20, total: 25, pages: 2 },
      });
    });

    const { unmount } = render(<TransactionManagement />);
    await waitFor(() => {
      expect(screen.getByText('TXN-1001')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Pending Verification/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Verify Payment' })).not.toBeInTheDocument();
    unmount();

    mockRole = 'manager';
    render(<TransactionManagement />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Pending Verification/i })).toBeInTheDocument();
      expect(screen.getByText('Page 1 of 2 (25 total)')).toBeInTheDocument();
    });

    // Open Verify Modal defaults payment_method to transfer
    fireEvent.click(screen.getByRole('button', { name: 'Verify Payment' }));
    expect(screen.getByDisplayValue('Bank Transfer')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    // Open Details Modal shows percentage discount and product size
    fireEvent.click(screen.getByRole('button', { name: 'View Details' }));
    await waitFor(() => {
      expect(screen.getByText('10% off')).toBeInTheDocument();
    });
    expect(screen.getByText(/\(Size: M\)/)).toBeInTheDocument();
  });
});
