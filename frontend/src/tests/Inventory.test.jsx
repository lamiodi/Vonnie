import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import Inventory from '../components/Inventory';
import { apiGet, API_ENDPOINTS } from '../utils/api';

let mockUser = { id: 'mgr-1', role: 'manager', name: 'Manager User' };

jest.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: mockUser,
    hasRole: (role) => mockUser.role === role,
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
  queueInventoryAdjustment: jest.fn(),
  getCachedProducts: jest.fn().mockResolvedValue([]),
  updateCachedProductStock: jest.fn(),
  getPendingInventoryAdjustments: jest.fn().mockResolvedValue([]),
}));

jest.mock('../utils/api', () => ({
  ...jest.requireActual('../utils/api'),
  apiGet: jest.fn(),
  apiPost: jest.fn(),
  apiPut: jest.fn(),
  apiPatch: jest.fn(),
  apiDelete: jest.fn(),
  getFullImageUrl: (u) => u || '',
}));

describe('Phase 1: Inventory fixes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUser = { id: 'mgr-1', role: 'manager', name: 'Manager User' };
  });

  test('Manager can edit products with null sku/category without crashing, and Movements hides Add button and respects top search', async () => {
    apiGet.mockImplementation((url) => {
      if (url === API_ENDPOINTS.INVENTORY) {
        return Promise.resolve([
          { id: 'p1', name: 'Edge Control', sku: null, category: null, price: 3500, stock_level: 10, images: [] },
        ]);
      }
      if (url === API_ENDPOINTS.SERVICES) {
        return Promise.resolve([]);
      }
      if (String(url).startsWith(API_ENDPOINTS.INVENTORY_MOVEMENTS)) {
        return Promise.resolve({
          movements: [
            { id: 'm1', product_name: 'Edge Control', sku: 'EC-1', movement_type: 'sale', quantity: -1, created_at: '2026-12-10T10:00:00Z' },
            { id: 'm2', product_name: 'Lace Glue', sku: 'LG-1', movement_type: 'restock', quantity: 5, created_at: '2026-12-10T11:00:00Z' },
          ],
        });
      }
      return Promise.resolve([]);
    });

    render(<Inventory />);

    await waitFor(() => {
      expect(screen.getByText('Edge Control')).toBeInTheDocument();
    });

    // Manager sees Edit button on Products and can open Edit without null.trim() TypeError
    const editBtn = screen.getByRole('button', { name: 'Edit' });
    fireEvent.click(editBtn);
    expect(screen.getByText('Edit Product')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    // Switch to Movements tab: Add button should be hidden and top search filters rows
    fireEvent.click(screen.getByRole('button', { name: /Movements/i }));
    await waitFor(() => {
      expect(screen.getByText('Lace Glue')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Add Product|Add Service/i })).not.toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText('Search movements...');
    fireEvent.change(searchInput, { target: { value: 'Edge' } });
    expect(screen.queryByText('Lace Glue')).not.toBeInTheDocument();
  });

  test('Staff users do not see Image Studio upload/edit controls on products or services', async () => {
    mockUser = { id: 'staff-1', role: 'staff', name: 'Staff User' };
    apiGet.mockImplementation((url) => {
      if (url === API_ENDPOINTS.INVENTORY) {
        return Promise.resolve([
          { id: 'p1', name: 'Mousse', sku: 'MS-1', category: 'Hair Care', price: 2500, stock_level: 5, images: [] },
        ]);
      }
      if (url === API_ENDPOINTS.SERVICES) {
        return Promise.resolve([
          { id: 's1', name: 'Wash & Set', category: 'Hair Care', price: 5000, duration: 45, images: [] },
        ]);
      }
      return Promise.resolve([]);
    });

    render(<Inventory />);

    await waitFor(() => {
      expect(screen.getByText('Mousse')).toBeInTheDocument();
    });

    expect(screen.queryByRole('button', { name: /Images/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Services/i }));
    await waitFor(() => {
      expect(screen.getByText('Wash & Set')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Edit Photos/i })).not.toBeInTheDocument();
  });
});
