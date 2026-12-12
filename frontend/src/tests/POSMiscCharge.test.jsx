import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import POS from '../components/POS';
import { apiGet, apiPost } from '../utils/api';

jest.mock('socket.io-client', () =>
  jest.fn(() => ({
    on: jest.fn(),
    off: jest.fn(),
    emit: jest.fn(),
    disconnect: jest.fn()
  }))
);

jest.mock('react-router-dom', () => ({
  useSearchParams: () => [new URLSearchParams(), jest.fn()]
}));

jest.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'mgr-1', name: 'Test Manager', email: 'manager@vonniesalon.com' },
    hasRole: () => true
  })
}));

jest.mock('react-hot-toast', () => {
  const toast = { success: jest.fn(), error: jest.fn(), loading: jest.fn(), dismiss: jest.fn() };
  return { __esModule: true, default: toast, toast };
});

jest.mock('../utils/api', () => ({
  ...jest.requireActual('../utils/api'),
  apiGet: jest.fn(),
  apiPost: jest.fn(),
  apiPatch: jest.fn()
}));

describe('POS miscellaneous charge-only checkout', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    apiGet.mockResolvedValue([]);
    apiPost.mockResolvedValue({
      success: true,
      data: { id: 'txn-1', transaction_number: 'TXN-555' }
    });
  });

  test('shows physical payment button for misc-charge-only checkout and submits misc_charges to /pos/checkout', async () => {
    render(<POS />);

    // Enter customer details (wait for initial product load to finish)
    fireEvent.change(await screen.findByPlaceholderText('Customer Name *'), {
      target: { value: 'Ada Lovelace' }
    });
    fireEvent.change(screen.getByPlaceholderText('Phone Number *'), {
      target: { value: '08011112222' }
    });

    // Open Add Miscellaneous Charge modal
    fireEvent.click(screen.getByRole('button', { name: /\+ Add Charge/i }));
    fireEvent.change(screen.getByPlaceholderText('e.g., Delivery fee, Wrapping'), {
      target: { value: 'Detangling Fee' }
    });
    fireEvent.change(screen.getByPlaceholderText('0.00'), {
      target: { value: '5000' }
    });
    fireEvent.click(screen.getByRole('button', { name: /^Add Charge$/i }));

    // Physical payment button should now be visible even with empty cart & no booking
    const payButton = await screen.findByRole('button', { name: /Bank Transfer \/ Physical POS/i });
    expect(payButton).toBeInTheDocument();
    expect(screen.getAllByText('₦5000').length).toBeGreaterThan(0);

    // Click physical payment button, enter receipt reference, and confirm
    fireEvent.click(payButton);
    fireEvent.change(screen.getByPlaceholderText('e.g. 0123456789'), {
      target: { value: 'POS12345' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Confirm Payment/i }));

    await waitFor(() => {
      expect(apiPost).toHaveBeenCalledWith(
        '/pos/checkout',
        expect.objectContaining({
          booking_number: null,
          items: [],
          misc_charges: [{ name: 'Detangling Fee', amount: 5000 }],
          payment_method: 'bank_transfer_pos',
          payment_reference: 'POS12345',
          payment_status: 'completed'
        })
      );
    });
  });
});
