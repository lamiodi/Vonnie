import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router-dom';
import axios from 'axios';
import WalkInBooking from '../pages/WalkInBooking';
import { AuthProvider } from '../contexts/AuthContext';

// Mock axios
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

// Mock navigation
const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
}));

describe('WalkInBooking Component', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({
      doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    });
    jest.setSystemTime(new Date('2026-12-11T08:00:00+01:00'));
    axios.get.mockResolvedValue({ data: [] });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const renderComponent = () => {
    return render(
      <BrowserRouter>
        <AuthProvider>
          <WalkInBooking />
        </AuthProvider>
      </BrowserRouter>
    );
  };

  test('renders walk-in booking form correctly', () => {
    renderComponent();

    expect(screen.getByRole('heading', { name: /Walk-In/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/Name \*/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Phone \*/i)).toBeInTheDocument();
    expect(screen.getByText(/Service Now/i)).toBeInTheDocument();
    expect(screen.getByText(/Schedule Slot/i)).toBeInTheDocument();
  });

  test('validates required fields on submission in slot mode', async () => {
    renderComponent();

    fireEvent.click(screen.getByText(/Schedule Slot/i));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Booking/i }));

    await waitFor(() => {
      expect(screen.getByText(/Name is required/i)).toBeInTheDocument();
      expect(screen.getByText(/Phone number is required/i)).toBeInTheDocument();
      expect(screen.getByText(/Time is required/i)).toBeInTheDocument();
    });
  });

  test('fetches available slots when switching to Schedule Slot mode', async () => {
    const mockSlots = [
      { time: '12:00', label: '12:00 PM' },
      { time: '13:00', label: '1:00 PM' }
    ];
    axios.get.mockResolvedValueOnce({ data: mockSlots });

    renderComponent();
    fireEvent.click(screen.getByText(/Schedule Slot/i));

    await waitFor(() => {
      expect(axios.get).toHaveBeenCalledWith(
        expect.stringContaining('/public/bookings/available-slots'),
        expect.any(Object)
      );
    });

    await waitFor(() => {
      expect(screen.getByText('12:00 PM')).toBeInTheDocument();
      expect(screen.getByText('1:00 PM')).toBeInTheDocument();
    });
  });

  test('handles slot selection correctly', async () => {
    const mockSlots = [{ time: '12:00', label: '12:00 PM' }];
    axios.get.mockResolvedValueOnce({ data: mockSlots });

    renderComponent();
    fireEvent.click(screen.getByText(/Schedule Slot/i));

    const slotButton = await screen.findByText('12:00 PM');
    fireEvent.click(slotButton);
    expect(slotButton).toHaveClass('bg-black');
  });

  test('submits valid scheduled walk-in booking form', async () => {
    const mockSlots = [{ time: '12:00', label: '12:00 PM' }];
    axios.get.mockResolvedValue({ data: mockSlots });
    axios.post.mockResolvedValue({ data: { data: { id: 2, booking_number: 'W456' } } });

    renderComponent();

    await userEvent.type(screen.getByLabelText(/Name \*/i), 'Walk In User');
    await userEvent.type(screen.getByLabelText(/Phone \*/i), '08098765432');

    fireEvent.click(screen.getByText(/Schedule Slot/i));
    const slotButton = await screen.findByText('12:00 PM');
    fireEvent.click(slotButton);

    fireEvent.click(screen.getByRole('button', { name: /Confirm Booking/i }));

    await waitFor(() => {
      expect(axios.post).toHaveBeenCalledWith(
        expect.stringContaining('/public/bookings'),
        expect.objectContaining({
          customer_name: 'Walk In User',
          customer_phone: '08098765432',
          scheduled_time: expect.stringContaining('T12:00:00'),
          customer_type: 'walk_in'
        })
      );
      expect(mockNavigate).toHaveBeenCalledWith('/booking-confirmation', expect.any(Object));
    });
  });

  test('handles API errors gracefully when loading slots', async () => {
    axios.get.mockRejectedValue(new Error('Failed to fetch slots'));

    renderComponent();
    fireEvent.click(screen.getByText(/Schedule Slot/i));

    await waitFor(() => {
      expect(screen.getByText(/Could not load available times/i)).toBeInTheDocument();
    });
  });

  test('toggles optional fields visibility', async () => {
    renderComponent();

    const toggleButton = screen.getByText(/Add Email or Instagram/i);
    fireEvent.click(toggleButton);

    await waitFor(() => {
      expect(screen.getByLabelText(/Email/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/Instagram/i)).toBeInTheDocument();
    });
  });

  test('validates phone number format', async () => {
    renderComponent();

    const phoneInput = screen.getByLabelText(/Phone \*/i);
    await userEvent.type(phoneInput, 'invalid-phone');

    fireEvent.click(screen.getByRole('button', { name: /Confirm Booking/i }));

    await waitFor(() => {
      expect(screen.getByText(/valid phone number/i)).toBeInTheDocument();
    });
  });

  test('hides passed time slots for today in Schedule Slot mode', async () => {
    jest.setSystemTime(new Date('2026-12-11T16:25:00+01:00'));
    axios.get.mockResolvedValueOnce({
      data: [
        { time: '09:00', display: '9:00 AM' },
        { time: '12:00', display: '12:00 PM' },
        { time: '16:00', display: '4:00 PM' },
        { time: '17:00', display: '5:00 PM' },
      ],
    });

    renderComponent();
    fireEvent.click(screen.getByText(/Schedule Slot/i));

    expect(await screen.findByText('5:00 PM')).toBeInTheDocument();
    expect(screen.queryByText('9:00 AM')).not.toBeInTheDocument();
    expect(screen.queryByText('12:00 PM')).not.toBeInTheDocument();
    expect(screen.queryByText('4:00 PM')).not.toBeInTheDocument();
  });
});
