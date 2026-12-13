import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import POS from '../components/POS';
import { apiGet, apiPost, API_ENDPOINTS } from '../utils/api';
import { toast } from 'react-hot-toast';

jest.mock('socket.io-client', () =>
  jest.fn(() => ({
    on: jest.fn(),
    off: jest.fn(),
    emit: jest.fn(),
    disconnect: jest.fn(),
  }))
);

jest.mock('react-router-dom', () => ({
  useSearchParams: () => [new URLSearchParams(), jest.fn()],
}));

jest.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'mgr-1', name: 'Test Manager', email: 'manager@vonniesalon.com' },
    hasRole: () => true,
  }),
}));

jest.mock('react-hot-toast', () => {
  const toastMock = { success: jest.fn(), error: jest.fn(), loading: jest.fn(), dismiss: jest.fn() };
  return { __esModule: true, default: toastMock, toast: toastMock };
});

jest.mock('../utils/api', () => ({
  ...jest.requireActual('../utils/api'),
  apiGet: jest.fn(),
  apiPost: jest.fn(),
  apiPatch: jest.fn(),
}));

const sampleProducts = [
  { id: 'p-1', name: 'Tote Bag', sku: 'BAG-01', category: 'Bags', price: 15000, stock_level: 5 },
  { id: 'p-2', name: 'Mink Lashes', sku: 'LASH-01', category: 'Lashes', price: 6000, stock_level: 8 },
];

const sampleServices = [
  { id: 's-1', name: 'Small Knotless', category: 'Knotless Braids', price: 30000, duration: 180 },
  { id: 's-2', name: 'Luxury Pedicure', category: 'Pedicure', price: 12000, duration: 60 },
];

describe('POS Page fixes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    apiGet.mockImplementation((endpoint) => {
      if (endpoint === API_ENDPOINTS.INVENTORY) return Promise.resolve(sampleProducts);
      if (endpoint === API_ENDPOINTS.SERVICES) return Promise.resolve(sampleServices);
      if (endpoint === API_ENDPOINTS.PUBLIC_SERVICES) return Promise.resolve(sampleServices);
      return Promise.resolve([]);
    });
  });

  afterEach(() => {
    localStorage.clear();
  });

  test('populates dynamic product & service categories and resets empty filter states', async () => {
    render(<POS />);

    const prodSelect = await screen.findByLabelText('Filter products by category');
    expect(prodSelect).toHaveTextContent('Bags');
    expect(prodSelect).toHaveTextContent('Lashes');

    fireEvent.change(prodSelect, { target: { value: 'Bags' } });
    expect(screen.getByText('Tote Bag')).toBeInTheDocument();
    expect(screen.queryByText('Mink Lashes')).not.toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText(/Search products/i), { target: { value: 'NonExistent' } });
    expect(screen.getByText('No products found')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
    expect(screen.getByText('Tote Bag')).toBeInTheDocument();
    expect(screen.getByText('Mink Lashes')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Services/i }));
    const svcSelect = screen.getByLabelText('Filter services by category');
    expect(svcSelect).toHaveTextContent('Knotless Braids');
    expect(svcSelect).toHaveTextContent('Pedicure');

    fireEvent.change(svcSelect, { target: { value: 'Pedicure' } });
    expect(screen.getByText('Luxury Pedicure')).toBeInTheDocument();
    expect(screen.queryByText('Small Knotless')).not.toBeInTheDocument();
  });

  test('blocks zero-due checkout for unpriced walk-in booking until priced + 100% coupon applied', async () => {
    apiGet.mockImplementation((endpoint, params) => {
      if (endpoint === API_ENDPOINTS.INVENTORY) return Promise.resolve(sampleProducts);
      if (endpoint === API_ENDPOINTS.SERVICES) return Promise.resolve(sampleServices);
      if (endpoint === API_ENDPOINTS.PUBLIC_SERVICES) return Promise.resolve(sampleServices);
      if (endpoint === API_ENDPOINTS.BOOKINGS && params?.booking_number === 'EUGE-003') {
        return Promise.resolve([
          {
            id: 'bk-walkin',
            booking_number: 'EUGE-003',
            customer_name: 'eugene',
            customer_phone: '09064185442',
            customer_type: 'walk_in',
            status: 'in-progress',
            payment_status: 'pending',
            service_price: 0,
            service_names: [],
          },
        ]);
      }
      return Promise.resolve([]);
    });

    render(<POS />);
    const lookup = await screen.findByPlaceholderText(/Enter booking number/i);
    fireEvent.change(lookup, { target: { value: '  #EUGE-003  ' } });
    fireEvent.keyDown(lookup, { key: 'Enter' });

    await waitFor(() => {
      expect(apiGet).toHaveBeenCalledWith(API_ENDPOINTS.BOOKINGS, { booking_number: 'EUGE-003' });
    });

    expect(
      await screen.findByText(/This booking has no priced services yet/i)
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Complete Order \(₦0 due\)/i })).not.toBeInTheDocument();

    // Add a priced product and apply a 100% coupon
    fireEvent.click(screen.getByText('Tote Bag'));
    apiPost.mockResolvedValueOnce({
      coupon: { code: 'FREE100', discount_type: 'percentage', discount_value: 100 },
    });
    fireEvent.change(screen.getByPlaceholderText('Enter coupon code'), { target: { value: 'FREE100' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Apply' })[0]);

    expect(await screen.findByRole('button', { name: /Complete Order \(₦0 due\)/i })).toBeInTheDocument();
  });

  test('rejects loading an already-paid booking in POS', async () => {
    apiGet.mockImplementation((endpoint, params) => {
      if (endpoint === API_ENDPOINTS.INVENTORY) return Promise.resolve(sampleProducts);
      if (endpoint === API_ENDPOINTS.SERVICES) return Promise.resolve(sampleServices);
      if (endpoint === API_ENDPOINTS.PUBLIC_SERVICES) return Promise.resolve(sampleServices);
      if (endpoint === API_ENDPOINTS.BOOKINGS && params?.booking_number === 'PAID-001') {
        return Promise.resolve([
          {
            id: 'bk-paid',
            booking_number: 'PAID-001',
            customer_name: 'Paid Guest',
            customer_phone: '08012345678',
            status: 'completed',
            payment_status: 'completed',
            service_price: 20000,
          },
        ]);
      }
      return Promise.resolve([]);
    });

    render(<POS />);
    const lookup = await screen.findByPlaceholderText(/Enter booking number/i);
    fireEvent.change(lookup, { target: { value: 'PAID-001' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find Booking' }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining('This booking has already been paid')
      );
    });
    expect(screen.queryByText('Booking Details')).not.toBeInTheDocument();
  });

  test('barcode scanner Start Scanning auto-adds product to cart on Enter (no stale closure)', async () => {
    apiGet.mockImplementation((endpoint) => {
      if (endpoint === API_ENDPOINTS.INVENTORY) return Promise.resolve(sampleProducts);
      if (endpoint === API_ENDPOINTS.SERVICES) return Promise.resolve(sampleServices);
      if (endpoint === API_ENDPOINTS.PUBLIC_SERVICES) return Promise.resolve(sampleServices);
      if (endpoint === API_ENDPOINTS.INVENTORY_BARCODE('BAG-01')) return Promise.resolve(sampleProducts[0]);
      return Promise.resolve([]);
    });

    render(<POS />);
    fireEvent.click(await screen.findByRole('button', { name: /Start Scanning/i }));

    const skuInput = screen.getByPlaceholderText('Scan or enter SKU...');
    fireEvent.change(skuInput, { target: { value: 'BAG-01' } });
    fireEvent.keyDown(skuInput, { key: 'Enter' });

    await waitFor(() => {
      expect(apiGet).toHaveBeenCalledWith(API_ENDPOINTS.INVENTORY_BARCODE('BAG-01'));
    });

    expect(await screen.findByText('₦15000 each')).toBeInTheDocument();
  });

  test('does not crash when updating quantity for a saved cart item missing from in-stock products', async () => {
    localStorage.setItem(
      'pos_cart',
      JSON.stringify([
        { id: 'p-oos', cartItemId: 'p-oos', name: 'Sold Out Serum', type: 'product', price: 5000, quantity: 2 },
      ])
    );

    render(<POS />);

    expect(await screen.findByText('Sold Out Serum')).toBeInTheDocument();

    // Find the '+' button inside the cart item's quantity stepper
    const qtySpan = screen.getByText('2');
    const stepper = qtySpan.parentElement;
    const buttons = stepper.querySelectorAll('button');
    const minusBtn = buttons[0];
    const plusBtn = buttons[1];

    // Increasing when product is missing should show an error without crashing
    fireEvent.click(plusBtn);
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('currently out of stock'));
    });
    expect(screen.getByText('2')).toBeInTheDocument();

    // Decreasing should work cleanly
    fireEvent.click(minusBtn);
    expect(within(stepper).getByText('1')).toBeInTheDocument();
  });
});
