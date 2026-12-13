import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import Bookings from '../pages/Bookings';
import { apiGet, API_ENDPOINTS } from '../utils/api';
import { syncServerTime, resetServerTimeForTests } from '../utils/lagosTime';

jest.mock('react-router-dom', () => ({
  useNavigate: () => jest.fn(),
}));

jest.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'admin-1', role: 'admin', name: 'Admin User' },
    hasRole: (role) => role === 'admin' || role === 'manager',
  }),
}));

jest.mock('react-hot-toast', () => {
  const toast = { success: jest.fn(), error: jest.fn(), loading: jest.fn(), dismiss: jest.fn() };
  return { __esModule: true, default: toast, toast };
});

jest.mock('../hooks/useNetworkStatus', () => ({
  useNetworkStatus: () => ({ isOnline: true }),
}));

jest.mock('../services/offlineStore', () => ({
  queueBooking: jest.fn(),
  getPendingBookings: jest.fn().mockResolvedValue([]),
}));

jest.mock('../utils/api', () => ({
  ...jest.requireActual('../utils/api'),
  apiGet: jest.fn(),
  apiPost: jest.fn(),
  apiPatch: jest.fn(),
  apiPut: jest.fn(),
  apiDelete: jest.fn(),
  isAuthenticated: () => true,
}));

const sampleBookings = [
  {
    id: 'bk-nov',
    booking_number: 'NOV-001',
    customer_name: 'November Guest',
    customer_phone: '08011111111',
    service_names: ['Knotless Braids'],
    scheduled_time: '2026-11-30T12:00:00+01:00',
    status: 'completed',
    payment_status: 'completed',
    customer_type: 'pre_booked',
    total_amount: 20000,
    workers: [],
  },
  {
    id: 'bk-dec2',
    booking_number: 'CHEV-001',
    customer_name: 'Chevy Boss',
    customer_phone: '08022222222',
    service_names: ['Fulani Braid'],
    scheduled_time: '2026-12-02T10:30:00+01:00',
    status: 'pending_confirmation',
    payment_status: 'pending',
    customer_type: 'pre_booked',
    total_amount: 25000,
    workers: [],
  },
  {
    id: 'bk-dec11',
    booking_number: 'EUGE-002',
    customer_name: 'Eugene Odibenuah',
    customer_phone: '08033333333',
    service_names: ['Lemonade Braids'],
    scheduled_time: '2026-12-11T17:30:00+01:00',
    status: 'cancelled',
    payment_status: 'pending',
    customer_type: 'pre_booked',
    total_amount: 18000,
    workers: [{ worker_id: 'w-1', worker_name: 'Amaka Stylist' }],
  },
  {
    id: 'bk-dec12',
    booking_number: 'EUGE-003',
    customer_name: 'eugene',
    customer_phone: '09064185442',
    service_names: [null],
    scheduled_time: '2026-12-12T11:13:10+01:00',
    status: 'pending_confirmation',
    payment_status: 'pending',
    customer_type: 'walk_in',
    total_amount: 0,
    workers: [{ worker_id: 'w-2', worker_name: 'Tunde Barber' }],
  },
  {
    id: 'bk-dec13',
    booking_number: 'SUN-001',
    customer_name: 'Sunday Client',
    customer_phone: '08044444444',
    service_names: ['Pedicure'],
    scheduled_time: '2026-12-13T14:00:00+01:00',
    status: 'scheduled',
    payment_status: 'pending',
    customer_type: 'walk_in',
    total_amount: 12000,
    workers: [],
  },
  {
    id: 'bk-dec14',
    booking_number: 'MON-001',
    customer_name: 'Monday Client',
    customer_phone: '08055555555',
    service_names: ['Lashes'],
    scheduled_time: '2026-12-14T11:00:00+01:00',
    status: 'scheduled',
    payment_status: 'pending',
    customer_type: 'pre_booked',
    total_amount: 15000,
    workers: [],
  },
];

describe('Bookings Filters & Search responsiveness', () => {
  const renderBookings = async (bookingsList = sampleBookings) => {
    apiGet.mockImplementation((endpoint) => {
      if (endpoint === API_ENDPOINTS.BOOKINGS) {
        syncServerTime('2026-12-13T08:30:00+01:00');
        return Promise.resolve(bookingsList);
      }
      return Promise.resolve([]);
    });

    render(<Bookings />);

    await waitFor(() => {
      expect(screen.getByText('Filters & Search')).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getByText(new RegExp(`of ${bookingsList.length}`))).toBeInTheDocument();
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    resetServerTimeForTests();
    jest.useFakeTimers({
      doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    });
    // Sunday Dec 13, 2026 08:30 AM Lagos
    jest.setSystemTime(new Date('2026-12-13T08:30:00+01:00'));
  });

  afterEach(() => {
    resetServerTimeForTests();
    jest.useRealTimers();
  });

  test('This Month shows all December bookings (past and present) and excludes November', async () => {
    await renderBookings();

    fireEvent.change(screen.getByLabelText('Date Range'), { target: { value: 'this-month' } });

    expect(screen.getByText('#CHEV-001')).toBeInTheDocument();
    expect(screen.getByText('#EUGE-002')).toBeInTheDocument();
    expect(screen.getByText('#EUGE-003')).toBeInTheDocument();
    expect(screen.getByText('#SUN-001')).toBeInTheDocument();
    expect(screen.getByText('#MON-001')).toBeInTheDocument();
    expect(screen.queryByText('#NOV-001')).not.toBeInTheDocument();
  });

  test('This Week shows Mon Dec 7 through Sun Dec 13 and excludes Dec 2 and Dec 14', async () => {
    await renderBookings();

    fireEvent.change(screen.getByLabelText('Date Range'), { target: { value: 'this-week' } });

    expect(screen.getByText('#EUGE-002')).toBeInTheDocument();
    expect(screen.getByText('#EUGE-003')).toBeInTheDocument();
    expect(screen.getByText('#SUN-001')).toBeInTheDocument();
    expect(screen.queryByText('#CHEV-001')).not.toBeInTheDocument();
    expect(screen.queryByText('#MON-001')).not.toBeInTheDocument();
  });

  test('Yesterday shows Dec 12 only and Tomorrow shows Dec 14 only', async () => {
    await renderBookings();

    fireEvent.change(screen.getByLabelText('Date Range'), { target: { value: 'yesterday' } });
    expect(screen.getByText('#EUGE-003')).toBeInTheDocument();
    expect(screen.queryByText('#SUN-001')).not.toBeInTheDocument();
    expect(screen.queryByText('#MON-001')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Date Range'), { target: { value: 'tomorrow' } });
    expect(screen.getByText('#MON-001')).toBeInTheDocument();
    expect(screen.queryByText('#EUGE-003')).not.toBeInTheDocument();
    expect(screen.queryByText('#SUN-001')).not.toBeInTheDocument();
  });

  test('Customer Type filter distinguishes Pre-booked and Walk-in even without customer_id', async () => {
    await renderBookings();

    fireEvent.change(screen.getByLabelText('Date Range'), { target: { value: 'all' } });
    fireEvent.change(screen.getByLabelText('Customer Type'), { target: { value: 'pre_booked' } });

    expect(screen.getByText('#NOV-001')).toBeInTheDocument();
    expect(screen.getByText('#CHEV-001')).toBeInTheDocument();
    expect(screen.getByText('#EUGE-002')).toBeInTheDocument();
    expect(screen.getByText('#MON-001')).toBeInTheDocument();
    expect(screen.queryByText('#EUGE-003')).not.toBeInTheDocument();
    expect(screen.queryByText('#SUN-001')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Customer Type'), { target: { value: 'walk_in' } });

    expect(screen.getByText('#EUGE-003')).toBeInTheDocument();
    expect(screen.getByText('#SUN-001')).toBeInTheDocument();
    expect(screen.queryByText('#CHEV-001')).not.toBeInTheDocument();
    expect(screen.queryByText('#MON-001')).not.toBeInTheDocument();
  });

  test('Search matches #booking-number, trims whitespace, matches worker name, and survives null service_names', async () => {
    await renderBookings();

    fireEvent.change(screen.getByLabelText('Date Range'), { target: { value: 'all' } });

    const searchInput = screen.getByLabelText('Search');
    fireEvent.change(searchInput, { target: { value: '  #EUGE-003  ' } });
    expect(screen.getByText('#EUGE-003')).toBeInTheDocument();
    expect(screen.queryByText('#SUN-001')).not.toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: 'Amaka' } });
    expect(screen.getByText('#EUGE-002')).toBeInTheDocument();
    expect(screen.queryByText('#EUGE-003')).not.toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: 'Pedicure' } });
    expect(screen.getByText('#SUN-001')).toBeInTheDocument();
    expect(screen.queryByText('#EUGE-003')).not.toBeInTheDocument();
  });

  test('Quick date pills and empty-state Show All Bookings button update results immediately', async () => {
    // Only past bookings exist -> Today is initially empty
    await renderBookings([sampleBookings[1], sampleBookings[3]]);

    expect(screen.getByText('No bookings found')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show All Bookings' }));

    expect(screen.getByText('#CHEV-001')).toBeInTheDocument();
    expect(screen.getByText('#EUGE-003')).toBeInTheDocument();

    const quickGroup = screen.getByRole('group', { name: 'Quick date filters' });
    fireEvent.click(within(quickGroup).getByRole('button', { name: 'Yesterday' }));

    expect(screen.getByText('#EUGE-003')).toBeInTheDocument();
    expect(screen.queryByText('#CHEV-001')).not.toBeInTheDocument();

    fireEvent.click(within(quickGroup).getByRole('button', { name: 'This Month' }));
    expect(screen.getByText('#CHEV-001')).toBeInTheDocument();
    expect(screen.getByText('#EUGE-003')).toBeInTheDocument();
  });
});
