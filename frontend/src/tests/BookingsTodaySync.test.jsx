import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import Bookings from '../pages/Bookings';
import { apiGet, API_ENDPOINTS } from '../utils/api';
import {
  getLagosNowParts,
  syncServerTime,
  resetServerTimeForTests
} from '../utils/lagosTime';

jest.mock('react-router-dom', () => ({
  useNavigate: () => jest.fn()
}));

jest.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'admin-1', role: 'admin', name: 'Admin User' },
    hasRole: (role) => role === 'admin' || role === 'manager'
  })
}));

jest.mock('react-hot-toast', () => {
  const toast = { success: jest.fn(), error: jest.fn(), loading: jest.fn(), dismiss: jest.fn() };
  return { __esModule: true, default: toast, toast };
});

jest.mock('../hooks/useNetworkStatus', () => ({
  useNetworkStatus: () => ({ isOnline: true })
}));

jest.mock('../services/offlineStore', () => ({
  queueBooking: jest.fn(),
  getPendingBookings: jest.fn().mockResolvedValue([])
}));

jest.mock('../utils/api', () => ({
  ...jest.requireActual('../utils/api'),
  apiGet: jest.fn(),
  apiPost: jest.fn(),
  apiPatch: jest.fn(),
  apiPut: jest.fn(),
  apiDelete: jest.fn(),
  isAuthenticated: () => true
}));

describe('PC clock skew resilience for today bookings', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetServerTimeForTests();
    jest.useFakeTimers({
      doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']
    });
    // Simulate a PC whose OS clock is skewed far into the future
    jest.setSystemTime(new Date('2026-12-12T17:00:00+01:00'));
  });

  afterEach(() => {
    resetServerTimeForTests();
    jest.useRealTimers();
  });

  test('syncServerTime corrects getLagosNowParts() despite drifted PC clock', () => {
    expect(getLagosNowParts().dateStr).toBe('2026-12-12');

    syncServerTime('2026-04-17T10:00:00.000Z');
    expect(getLagosNowParts().dateStr).toBe('2026-04-17');
  });

  test('Bookings page shows server-today bookings under Today filter even when PC clock is skewed', async () => {
    apiGet.mockImplementation((endpoint) => {
      if (endpoint === API_ENDPOINTS.BOOKINGS) {
        syncServerTime('2026-04-17T10:00:00.000Z');
        return Promise.resolve([
          {
            id: 'bk-1',
            booking_number: 'BK-TODAY-1',
            customer_name: 'Chidinma Okafor',
            customer_phone: '08099998888',
            service_names: ['Knotless Braids'],
            scheduled_time: '2026-04-17T11:00:00+01:00',
            status: 'scheduled',
            payment_status: 'pending',
            customer_type: 'pre_booked',
            total_amount: 30000,
            workers: []
          }
        ]);
      }
      return Promise.resolve([]);
    });

    render(<Bookings />);

    await waitFor(() => {
      expect(screen.getByText('#BK-TODAY-1')).toBeInTheDocument();
    });
    expect(screen.getByText('Chidinma Okafor')).toBeInTheDocument();
  });
});
