import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import toast from 'react-hot-toast';
import VoucherManagement from '../components/VoucherManagement';
import { apiGet, apiPost } from '../utils/api';

// The real endpoint paths stay; only the calls are replaced
jest.mock('../utils/api', () => ({
  ...jest.requireActual('../utils/api'),
  apiGet: jest.fn(),
  apiPost: jest.fn(),
  apiPatch: jest.fn()
}));
// The screen uses the library's default export
jest.mock('react-hot-toast', () => {
  const toast = { success: jest.fn(), error: jest.fn() };
  return { __esModule: true, default: toast, toast };
});
jest.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ hasRole: () => true })
}));

const knotless = {
  id: 'svc-knotless',
  name: 'Knotless Braids',
  category: 'Knotless Braids',
  price: 30000,
  duration: 180,
  max_duration: 420,
  options: [
    { id: 'opt-big', name: 'Short – Big', price: 30000, duration: 180, max_duration: 240 },
    { id: 'opt-small', name: 'Long – Small', price: 60000, duration: 360, max_duration: 420 }
  ]
};
const wash = { id: 'svc-wash', name: 'Regular Wash', category: 'Hair Care', price: 6000, duration: 45 };

const openServiceGiftForm = async () => {
  render(<VoucherManagement />);
  fireEvent.click(await screen.findByRole('button', { name: /Issue Digital Voucher/i }));
  fireEvent.click(screen.getByRole('button', { name: /Service Gift/i }));
};

describe('VoucherManagement with service options', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    apiGet.mockImplementation((url) => {
      if (String(url).includes('/services')) return Promise.resolve([knotless, wash]);
      return Promise.resolve({ vouchers: [], summary: { total_count: 0, active_count: 0, outstanding_balance: 0, total_redeemed: 0 } });
    });
    apiPost.mockResolvedValue({ data: { id: 'v1' } });
  });

  test('a style with options is listed "from ₦X", and the voucher is for one of its options', async () => {
    await openServiceGiftForm();

    const serviceSelect = screen.getByLabelText('Prepaid Service');
    expect([...serviceSelect.options].map((o) => o.textContent)).toEqual([
      'Select a service...',
      'Knotless Braids (from ₦30,000)',
      'Regular Wash (₦6,000)'
    ]);
    expect(screen.queryByLabelText('Option')).toBeNull();

    // Picking the style fills the value with its lowest price, and asks for the option
    fireEvent.change(serviceSelect, { target: { value: 'svc-knotless' } });
    const optionSelect = screen.getByLabelText('Option');
    expect([...optionSelect.options].map((o) => o.textContent)).toEqual([
      'Select an option...',
      'Short – Big (₦30,000)',
      'Long – Small (₦60,000)'
    ]);
    expect(document.querySelector('input[type="number"]')).toHaveValue(30000);

    // The option sets the value
    fireEvent.change(optionSelect, { target: { value: 'opt-small' } });
    expect(document.querySelector('input[type="number"]')).toHaveValue(60000);

    // Without the option the voucher is not issued: the form will not submit,
    // and the screen itself refuses one sent past that
    fireEvent.change(optionSelect, { target: { value: '' } });
    fireEvent.change(document.querySelector('input[type="email"]'), { target: { value: 'ada@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /Issue Voucher/i }));
    expect(apiPost).not.toHaveBeenCalled();

    fireEvent.submit(document.querySelector('form'));
    expect(toast.error).toHaveBeenCalledWith('"Knotless Braids" comes in options. Please choose one.');
    expect(apiPost).not.toHaveBeenCalled();

    fireEvent.change(optionSelect, { target: { value: 'opt-small' } });
    fireEvent.click(screen.getByRole('button', { name: /Issue Voucher/i }));

    await waitFor(() => {
      expect(apiPost).toHaveBeenCalledWith(
        expect.stringMatching(/\/vouchers$/),
        expect.objectContaining({
          voucher_type: 'service',
          service_id: 'svc-knotless',
          option_id: 'opt-small',
          initial_balance: 60000
        })
      );
    });
  });

  test('a voucher for a style without options is issued as before', async () => {
    await openServiceGiftForm();

    fireEvent.change(screen.getByLabelText('Prepaid Service'), { target: { value: 'svc-wash' } });
    expect(screen.queryByLabelText('Option')).toBeNull();

    fireEvent.change(document.querySelector('input[type="email"]'), { target: { value: 'ada@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /Issue Voucher/i }));

    await waitFor(() => {
      expect(apiPost).toHaveBeenCalledWith(
        expect.stringMatching(/\/vouchers$/),
        expect.objectContaining({ voucher_type: 'service', service_id: 'svc-wash', option_id: null, initial_balance: 6000 })
      );
    });
  });
});
