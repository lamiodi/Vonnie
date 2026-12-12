import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import axios from 'axios';
import BookingConfirmation from '../pages/BookingConfirmation';
import { AuthProvider } from '../contexts/AuthContext';

jest.mock('axios');
jest.mock('react-hot-toast', () => {
  const toast = {
    success: jest.fn(),
    error: jest.fn(),
    loading: jest.fn(),
    dismiss: jest.fn(),
  };
  return { __esModule: true, default: toast, toast };
});

describe('BookingConfirmation Component', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  const renderConfirmation = (state) => {
    return render(
      <MemoryRouter initialEntries={[{ pathname: '/booking-confirmation', state }]}>
        <AuthProvider>
          <BookingConfirmation />
        </AuthProvider>
      </MemoryRouter>
    );
  };

  test('renders 11:13 AM Lagos time and overrides stale booking_time from server scheduled_time', async () => {
    axios.get.mockResolvedValueOnce({
      data: {
        data: {
          booking_number: 'EUGE-003',
          customer_name: 'eugene',
          customer_phone: '09064185442',
          scheduled_time: '2026-12-12T10:13:10.741Z',
          total_amount: '0.00',
          duration: 60,
          status: 'pending_confirmation',
          payment_status: 'pending',
          service_names: null,
        },
      },
    });

    renderConfirmation({
      bookingData: {
        booking_number: 'EUGE-003',
        customer_name: 'eugene',
        customer_phone: '09064185442',
        booking_date: '2026-12-12T17:00:00.000Z',
        booking_time: '18:00',
      },
    });

    await waitFor(() => {
      expect(screen.getByText('11:13 AM')).toBeInTheDocument();
    });
    expect(screen.queryByText('6:00 PM')).not.toBeInTheDocument();
  });

  test('renders Return to Dashboard link pointing to /dashboard when staff session exists', async () => {
    localStorage.setItem('token', 'staff-jwt-token');
    axios.get.mockResolvedValueOnce({
      data: {
        data: {
          booking_number: 'EUGE-003',
          customer_name: 'eugene',
          customer_phone: '09064185442',
          scheduled_time: '2026-12-12T10:13:10.741Z',
        },
      },
    });

    renderConfirmation({
      bookingData: {
        booking_number: 'EUGE-003',
        customer_name: 'eugene',
        customer_phone: '09064185442',
        scheduled_time: '2026-12-12T10:13:10.741Z',
      },
    });

    const dashboardLinks = await screen.findAllByRole('link', { name: /Return to Dashboard/i });
    expect(dashboardLinks.length).toBeGreaterThanOrEqual(1);
    dashboardLinks.forEach((link) => {
      expect(link).toHaveAttribute('href', '/dashboard');
    });
  });

  test('does not render Return to Dashboard link for unauthenticated public users', async () => {
    axios.get.mockResolvedValueOnce({
      data: {
        data: {
          booking_number: 'EUGE-003',
          customer_name: 'eugene',
          customer_phone: '09064185442',
          scheduled_time: '2026-12-12T10:13:10.741Z',
        },
      },
    });

    renderConfirmation({
      bookingData: {
        booking_number: 'EUGE-003',
        customer_name: 'eugene',
        customer_phone: '09064185442',
        scheduled_time: '2026-12-12T10:13:10.741Z',
      },
    });

    await waitFor(() => {
      expect(screen.getByText('11:13 AM')).toBeInTheDocument();
    });
    expect(screen.queryByRole('link', { name: /Return to Dashboard/i })).not.toBeInTheDocument();
  });
});
