import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import toast from 'react-hot-toast';
import Expenses from '../pages/Expenses';
import AdminSettings from '../pages/AdminSettings';
import FraudReview from '../pages/FraudReview';
import { apiGet, apiPost, apiPut, getAdminSettings, updateAdminSettings, API_ENDPOINTS } from '../utils/api';
import { syncServerTime, resetServerTimeForTests } from '../utils/lagosTime';

const authValue = {
  user: { id: 'adm-1', role: 'admin', name: 'Admin User' },
  hasRole: (r) => r === 'admin',
};

jest.mock('../contexts/AuthContext', () => {
  const ReactActual = require('react');
  return {
    __esModule: true,
    default: ReactActual.createContext(authValue),
    useAuth: () => authValue,
  };
});

jest.mock('react-hot-toast', () => {
  const toastFn = { success: jest.fn(), error: jest.fn(), loading: jest.fn(), dismiss: jest.fn() };
  return { __esModule: true, default: toastFn, toast: toastFn };
});

jest.mock('../hooks/useNetworkStatus', () => ({
  useNetworkStatus: () => ({ isOnline: true }),
}));

jest.mock('../services/offlineStore', () => ({
  queueExpense: jest.fn(),
  queueExpenseEdit: jest.fn(),
  getPendingExpenses: jest.fn().mockResolvedValue([]),
}));

jest.mock('../utils/api', () => ({
  ...jest.requireActual('../utils/api'),
  apiGet: jest.fn(),
  apiPost: jest.fn(),
  apiPut: jest.fn(),
  apiDelete: jest.fn(),
  getAdminSettings: jest.fn(),
  updateAdminSettings: jest.fn(),
}));

describe('Phase 3: Reports, Expenses, AdminSettings & FraudReview fixes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetServerTimeForTests();
  });

  test('Expenses: uses Lagos month-start filter and submits receipt_reference', async () => {
    // Freeze server time at 2026-12-01 00:30 WAT (still Nov 30 23:30 UTC!)
    const serverMs = new Date('2026-12-01T00:30:00+01:00').getTime();
    syncServerTime(new Date(serverMs).toUTCString());

    apiGet.mockImplementation((url) => {
      if (url === API_ENDPOINTS.EXPENSES_SUMMARY) {
        return Promise.resolve({ total: 0, byPaymentMethod: [] });
      }
      return Promise.resolve({ expenses: [] });
    });
    apiPost.mockResolvedValue({ id: 'exp-1' });

    render(<Expenses />);

    await waitFor(() => {
      expect(apiGet).toHaveBeenCalledWith(
        API_ENDPOINTS.EXPENSES,
        expect.objectContaining({ start_date: '2026-12-01', end_date: '2026-12-01' })
      );
    });

    fireEvent.click(screen.getByRole('button', { name: /Add Expense/i }));
    fireEvent.change(screen.getByPlaceholderText('0.00'), { target: { value: '60000' } });
    fireEvent.change(screen.getByDisplayValue('Select category'), { target: { value: 'petty_cash' } });
    fireEvent.change(screen.getByDisplayValue('Select method'), { target: { value: 'cash' } });
    fireEvent.change(screen.getByLabelText('Receipt Reference'), { target: { value: 'REC-991' } });

    const submitButtons = screen.getAllByRole('button', { name: 'Add Expense' });
    fireEvent.click(submitButtons[submitButtons.length - 1]);

    await waitFor(() => {
      expect(apiPost).toHaveBeenCalledWith(
        API_ENDPOINTS.EXPENSES,
        expect.objectContaining({
          amount: 60000,
          receipt_reference: 'REC-991',
        })
      );
    });
  });

  test('AdminSettings: does not overwrite signup status on Save when /public/signup-status fails', async () => {
    getAdminSettings.mockResolvedValue({
      enable_online_booking: true,
      enable_email_notifications: true,
      enable_maintenance_mode: false,
    });
    apiGet.mockRejectedValue(new Error('Network error'));
    updateAdminSettings.mockResolvedValue({ success: true });

    render(<AdminSettings />);

    await waitFor(() => {
      expect(screen.getByLabelText(/Enable Online Bookings/i)).toBeInTheDocument();
    });
    expect(screen.getByLabelText(/Enable Worker Registration/i)).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Save Settings' }));

    await waitFor(() => {
      expect(updateAdminSettings).toHaveBeenCalled();
    });
    expect(apiPut).not.toHaveBeenCalled();
  });

  test('FraudReview: queries refund,void,delete and renders null fields as "-" instead of "null"', async () => {
    apiGet.mockImplementation((url) => {
      if (url === API_ENDPOINTS.FRAUD_ALERTS) {
        return Promise.resolve({
          alerts: [
            {
              type: 'high_cash_expense_no_receipt',
              severity: 'medium',
              message: '1 high-value cash expense',
              data: [{ amount: 75000, receipt_reference: null }],
            },
          ],
          totalAlerts: 1,
          highSeverity: 0,
          mediumSeverity: 1,
        });
      }
      return Promise.resolve({ logs: [] });
    });

    render(<FraudReview />);

    await waitFor(() => {
      expect(screen.getByText('High Cash Expenses Without Receipt')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText('High Cash Expenses Without Receipt'));
    expect(screen.getByText('-')).toBeInTheDocument();
    expect(screen.queryByText('null')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Audit Log/i }));
    await waitFor(() => {
      expect(apiGet).toHaveBeenCalledWith(`${API_ENDPOINTS.AUDIT_LOGS}?limit=100&action=refund,void,delete`);
    });
  });
});
