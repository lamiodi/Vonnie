import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import toast from 'react-hot-toast';
import VoucherManagement from '../components/VoucherManagement';
import { buildVoucherPrintDocument } from '../utils/voucherPrint';
import { apiGet, apiPost } from '../utils/api';

// The real endpoint paths stay; only the calls are replaced
jest.mock('../utils/api', () => ({
  ...jest.requireActual('../utils/api'),
  apiGet: jest.fn(),
  apiPost: jest.fn(),
  apiPatch: jest.fn()
}));
jest.mock('../utils/voucherPrint', () => ({
  ...jest.requireActual('../utils/voucherPrint'),
  printHorizontalVouchers: jest.fn(() => true)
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

describe('VoucherManagement physical bearer vouchers and printing', () => {
  const samplePhysicalVouchers = [
    {
      id: 'pv-1',
      code: 'VONNE-AB12-CD34',
      voucher_type: 'value',
      is_physical: true,
      serial_number: 'PV-500K-01',
      initial_balance: 500000,
      remaining_balance: 500000,
      status: 'active',
      recipient_name: null,
      recipient_email: null,
      expires_at: null
    },
    {
      id: 'pv-2',
      code: 'VONNE-XY98-ZW76',
      voucher_type: 'value',
      is_physical: true,
      serial_number: 'PV-10M-01',
      initial_balance: 10000000,
      remaining_balance: 10000000,
      status: 'active',
      recipient_name: null,
      recipient_email: null,
      expires_at: null
    }
  ];

  const sampleBreakdown = [
    { amount: 500000, total_count: 10, active_count: 10, redeemed_count: 0, remaining_balance: 5000000 },
    { amount: 1000000, total_count: 10, active_count: 10, redeemed_count: 0, remaining_balance: 10000000 },
    { amount: 2000000, total_count: 10, active_count: 10, redeemed_count: 0, remaining_balance: 20000000 },
    { amount: 5000000, total_count: 6, active_count: 6, redeemed_count: 0, remaining_balance: 30000000 },
    { amount: 10000000, total_count: 4, active_count: 4, redeemed_count: 0, remaining_balance: 40000000 }
  ];

  beforeEach(() => {
    jest.clearAllMocks();
    apiGet.mockImplementation((url) => {
      if (String(url).includes('/services')) return Promise.resolve([knotless, wash]);
      return Promise.resolve({
        vouchers: samplePhysicalVouchers,
        summary: {
          total_count: 40,
          active_count: 40,
          outstanding_balance: 105000000,
          total_redeemed: 0,
          physical_count: 40,
          physical_active_count: 40,
          physical_outstanding_balance: 105000000,
          digital_count: 0,
          digital_active_count: 0
        },
        physical_breakdown: sampleBreakdown
      });
    });
    apiPost.mockResolvedValue({
      data: { vouchers: [samplePhysicalVouchers[0]], count: 1 }
    });
  });

  test('renders physical voucher denomination inventory, unnamed horizontal cards, and print modal', async () => {
    const { printHorizontalVouchers } = require('../utils/voucherPrint');
    render(<VoucherManagement />);

    // Denomination inventory breakdown shows all 5 requested tiers and quantities
    expect(await screen.findByText('Physical Voucher Inventory by Denomination')).toBeInTheDocument();
    expect(screen.getAllByText('Qty: 10')).toHaveLength(3);
    expect(screen.getByText('Qty: 6')).toBeInTheDocument();
    expect(screen.getByText('Qty: 4')).toBeInTheDocument();

    // Horizontal voucher card designs render with codes, edition numbers, and unnamed bearer label
    expect(screen.getByTestId('physical-voucher-card-VONNE-AB12-CD34')).toBeInTheDocument();
    expect(screen.getByTestId('physical-voucher-card-VONNE-XY98-ZW76')).toBeInTheDocument();
    expect(screen.getByText('NO. 01 / 10')).toBeInTheDocument();
    expect(screen.getByText('NO. 01 / 04')).toBeInTheDocument();
    expect(screen.getAllByText(/Physical Store Voucher · Redeemable In-Store/i)).toHaveLength(2);

    // Open print preview modal and trigger print
    const printButtons = screen.getAllByRole('button', { name: /^Print$/i });
    fireEvent.click(printButtons[0]);

    expect(await screen.findByRole('dialog', { name: /Print Voucher Preview/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Silver & Olive \(Ink-Saver\)/i }));
    fireEvent.click(screen.getByRole('button', { name: /Print Voucher$/i }));

    expect(printHorizontalVouchers).toHaveBeenCalledWith(
      [samplePhysicalVouchers[0]],
      expect.objectContaining({ theme: 'ivory', showCutGuides: true })
    );
  });

  test('builds self-contained horizontal A4 print document without customer names', () => {
    const html = buildVoucherPrintDocument(samplePhysicalVouchers, {
      theme: 'dark',
      showCutGuides: true,
      tierCounts: { 500000: 10, 10000000: 4 }
    });

    expect(html).toContain('size: A4 portrait');
    expect(html).toContain('VONNE');
    expect(html).toContain('X2X');
    expect(html).not.toContain('STUDIO');
    expect(html).toContain('PHYSICAL STORE VOUCHER · REDEEMABLE IN-STORE');
    expect(html).not.toContain('BEARER VOUCHER');
    expect(html).toContain('VONNE-AB12-CD34');
    expect(html).toContain('VONNE-XY98-ZW76');
    expect(html).toContain('₦500,000');
    expect(html).toContain('₦10,000,000');
    expect(html).toContain('NO. 01 / 10');
    expect(html).toContain('NO. 01 / 04');
    expect(html).toContain('Black Edition');
  });

  test('allows adding a new unnamed physical voucher batch', async () => {
    render(<VoucherManagement />);
    fireEvent.click(await screen.findByRole('button', { name: /Add Physical Batch/i }));

    fireEvent.change(screen.getByLabelText(/Voucher Value/i), { target: { value: '2000000' } });
    fireEvent.change(screen.getByLabelText(/Quantity/i), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: /Create Physical Vouchers/i }));

    await waitFor(() => {
      expect(apiPost).toHaveBeenCalledWith(
        expect.stringMatching(/\/vouchers\/physical\/batch$/),
        expect.objectContaining({ initial_balance: 2000000, quantity: 3 })
      );
    });
  });
});
