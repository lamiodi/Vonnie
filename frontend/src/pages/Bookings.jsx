import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useBookings } from '@/hooks/useBookings';
import { useAuth } from '@/contexts/AuthContext';
import {
  apiGet,
  apiPost,
  apiPatch,
  apiDelete,
  API_ENDPOINTS,
  isAuthenticated
} from '../utils/api';
import { formatCurrency, formatDateTime } from '@/utils/formatters';
import { toast } from 'react-hot-toast';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { getPendingCount } from '../services/syncService';
import { queueBooking, getPendingBookings } from '../services/offlineStore';
import {
  getCustomerTypeLabel,
  getCustomerTypeColor,
  normalizeCustomerType
} from '@/utils/bookingUtils';
import BookingForm from '../components/BookingForm';
import { getLagosNowParts, subscribeServerTime, getServerTimeVersion } from '../utils/lagosTime';

// ============================================
// Constants
// ============================================

const DAY_MS = 24 * 60 * 60 * 1000;

const DATE_FILTER_OPTIONS = [
  { value: 'all', label: 'All Dates' },
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'tomorrow', label: 'Tomorrow' },
  { value: 'this-week', label: 'This Week' },
  { value: 'this-month', label: 'This Month' }
];

const STATUS_CONFIG = {
  pending_confirmation: { text: 'Pending Confirmation', classes: 'bg-yellow-100 text-yellow-800' },
  scheduled: { text: 'Scheduled', classes: 'bg-gray-100 text-[#1f1f1f]' },
  'in-progress': { text: 'In Progress', classes: 'bg-[#1f1f1f] text-white' },
  completed: { text: 'Completed', classes: 'bg-green-100 text-green-800' },
  cancelled: { text: 'Cancelled', classes: 'bg-red-100 text-red-800' }
};

const PAYMENT_STATUS_CONFIG = {
  completed: { text: 'Paid', classes: 'bg-green-100 text-green-800' },
  pending: { text: 'Pending', classes: 'bg-yellow-100 text-yellow-800' },
  failed: { text: 'Failed', classes: 'bg-red-100 text-red-800' },
  refunded: { text: 'Refunded', classes: 'bg-gray-100 text-gray-800' }
};

// ============================================
// Utility Functions
// ============================================

const getBookingTimestamp = (booking) =>
  booking?.scheduled_time || booking?.created_at || booking?.booking_date;

const getBookingDateRanges = () => {
  const { year, month, dayOfWeek, dateStr } = getLagosNowParts();
  const startOfToday = new Date(`${dateStr}T00:00:00+01:00`);
  const endOfToday = new Date(startOfToday.getTime() + DAY_MS);
  const startOfYesterday = new Date(startOfToday.getTime() - DAY_MS);
  const endOfTomorrow = new Date(endOfToday.getTime() + DAY_MS);
  const daysSinceMonday = (dayOfWeek + 6) % 7;
  const startOfWeek = new Date(startOfToday.getTime() - daysSinceMonday * DAY_MS);
  const endOfWeek = new Date(startOfWeek.getTime() + 7 * DAY_MS);
  const monthStr = String(month).padStart(2, '0');
  const startOfMonth = new Date(`${year}-${monthStr}-01T00:00:00+01:00`);
  const nextMonthYear = month === 12 ? year + 1 : year;
  const nextMonthStr = String(month === 12 ? 1 : month + 1).padStart(2, '0');
  const endOfMonth = new Date(`${nextMonthYear}-${nextMonthStr}-01T00:00:00+01:00`);
  return {
    startOfToday,
    endOfToday,
    startOfYesterday,
    endOfTomorrow,
    startOfWeek,
    endOfWeek,
    startOfMonth,
    endOfMonth
  };
};

const getTodayDateRange = () => {
  const { startOfToday, endOfToday } = getBookingDateRanges();
  return { startOfDay: startOfToday, endOfDay: endOfToday };
};

const isToday = (date) => {
  if (!date) return false;
  const { startOfDay, endOfDay } = getTodayDateRange();
  const d = new Date(date);
  return !Number.isNaN(d.getTime()) && d >= startOfDay && d < endOfDay;
};

// ============================================
// Badge Components
// ============================================

const BookingStatusBadge = ({ status }) => {
  const config = STATUS_CONFIG[status] || { text: status || 'Unknown', classes: 'bg-gray-100 text-gray-800' };
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${config.classes}`}>
      {config.text}
    </span>
  );
};

const PaymentStatusBadge = ({ status }) => {
  const config = PAYMENT_STATUS_CONFIG[status] || { text: status || 'Unknown', classes: 'bg-gray-100 text-gray-800' };
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${config.classes}`}>
      {config.text}
    </span>
  );
};

// ============================================
// BookingsFilters Component
// ============================================

const BookingsFilters = ({
  searchTerm = '',
  onSearchChange,
  statusFilter = 'all',
  onStatusChange,
  customerTypeFilter = 'all',
  onCustomerTypeChange,
  dateFilter = 'all',
  onDateChange,
  onClearFilters,
  totalCount = 0,
  filteredCount = 0
}) => {
  const hasActiveFilters = Boolean(searchTerm.trim()) || statusFilter !== 'all' || customerTypeFilter !== 'all' || dateFilter !== 'all';
  const activeDateLabel = DATE_FILTER_OPTIONS.find(o => o.value === dateFilter)?.label || dateFilter.replace(/-/g, ' ');

  return (
    <div className="bg-white rounded-lg shadow p-4 sm:p-6 mb-6">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-lg font-medium text-gray-900">Filters & Search</h3>
          {totalCount > 0 && (
            <span className="text-xs font-medium text-gray-600 bg-gray-100 px-2.5 py-0.5 rounded-full">
              Showing {filteredCount} of {totalCount}
            </span>
          )}
        </div>
        {hasActiveFilters && (
          <button
            type="button"
            onClick={onClearFilters}
            className="text-sm text-[#1f1f1f] hover:text-black font-medium underline"
          >
            Clear all filters
          </button>
        )}
      </div>

      {/* Quick Date Presets */}
      <div className="flex flex-wrap gap-2 mb-4" role="group" aria-label="Quick date filters">
        {DATE_FILTER_OPTIONS.map((option) => {
          const isActive = dateFilter === option.value;
          return (
            <button
              key={option.value}
              type="button"
              onClick={() => onDateChange(option.value)}
              aria-pressed={isActive}
              className={`px-3 py-1.5 rounded-full text-xs sm:text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-[#1f1f1f] text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              {option.label}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="mobile-full-width">
          <label htmlFor="bookings-search" className="block text-sm font-medium text-gray-700 mb-2">Search</label>
          <div className="relative">
            <input
              id="bookings-search"
              type="text"
              placeholder="Search by customer, booking #, service..."
              value={searchTerm}
              onChange={(e) => onSearchChange(e.target.value)}
              className="w-full px-3 py-2 pr-8 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1f1f1f] mobile-form-input"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700 px-1 text-base leading-none"
              >
                ×
              </button>
            )}
          </div>
        </div>

        <div className="mobile-full-width">
          <label htmlFor="bookings-status-filter" className="block text-sm font-medium text-gray-700 mb-2">Booking Status</label>
          <select
            id="bookings-status-filter"
            value={statusFilter}
            onChange={(e) => onStatusChange(e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1f1f1f] mobile-form-input"
          >
            <option value="all">All Status</option>
            <option value="pending_confirmation">Pending Confirmation</option>
            <option value="scheduled">Scheduled</option>
            <option value="in-progress">In Progress</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>

        <div className="mobile-full-width">
          <label htmlFor="bookings-customer-type-filter" className="block text-sm font-medium text-gray-700 mb-2">Customer Type</label>
          <select
            id="bookings-customer-type-filter"
            value={customerTypeFilter}
            onChange={(e) => onCustomerTypeChange(e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1f1f1f] mobile-form-input"
          >
            <option value="all">All Customers</option>
            <option value="walk_in">Walk-in</option>
            <option value="pre_booked">Pre-booked</option>
          </select>
        </div>

        <div className="mobile-full-width">
          <label htmlFor="bookings-date-filter" className="block text-sm font-medium text-gray-700 mb-2">Date Range</label>
          <select
            id="bookings-date-filter"
            value={dateFilter}
            onChange={(e) => onDateChange(e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1f1f1f] mobile-form-input"
          >
            {DATE_FILTER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Active Filters Display */}
      {hasActiveFilters && (
        <div className="mt-4 flex flex-wrap gap-2">
          {searchTerm.trim() && (
            <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-medium bg-gray-100 text-[#1f1f1f]">
              Search: "{searchTerm.trim()}"
              <button type="button" onClick={() => onSearchChange('')} aria-label="Remove search filter" className="ml-2 text-gray-600 hover:text-black">×</button>
            </span>
          )}
          {statusFilter !== 'all' && (
            <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-medium bg-gray-100 text-[#1f1f1f]">
              Status: {statusFilter.replace('_', ' ')}
              <button type="button" onClick={() => onStatusChange('all')} aria-label="Remove status filter" className="ml-2 text-gray-600 hover:text-black">×</button>
            </span>
          )}
          {customerTypeFilter !== 'all' && (
            <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-medium bg-gray-100 text-[#1f1f1f]">
              Customer: {getCustomerTypeLabel(customerTypeFilter)}
              <button type="button" onClick={() => onCustomerTypeChange('all')} aria-label="Remove customer type filter" className="ml-2 text-gray-600 hover:text-black">×</button>
            </span>
          )}
          {dateFilter !== 'all' && (
            <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-medium bg-gray-100 text-[#1f1f1f]">
              Date: {activeDateLabel}
              <button type="button" onClick={() => onDateChange('all')} aria-label="Remove date filter" className="ml-2 text-gray-600 hover:text-black">×</button>
            </span>
          )}
        </div>
      )}
    </div>
  );
};

// ============================================
// BookingsHeader Component
// ============================================

const BookingsHeader = ({ todaysBookings = [] }) => {
  const navigate = useNavigate();

  const stats = useMemo(() => {
    return {
      total: todaysBookings.length,
      scheduled: todaysBookings.filter(b => b.status === 'scheduled').length,
      inProgress: todaysBookings.filter(b => b.status === 'in-progress').length,
      completed: todaysBookings.filter(b => b.status === 'completed').length,
      cancelled: todaysBookings.filter(b => b.status === 'cancelled').length,
      awaitingPayment: todaysBookings.filter(b => b.payment_status !== 'completed' && b.status !== 'cancelled' && b.status !== 'completed').length
    };
  }, [todaysBookings]);

  return (
    <div className="mb-8">
      {/* Main Header */}
      <div className="flex flex-col md:flex-row md:justify-between md:items-center mb-6">
        <div className="mb-4 md:mb-0">
          <h1 className="text-2xl md:text-3xl font-bold text-gray-900">Bookings Management</h1>
          <p className="mt-2 text-gray-600 mobile-text-base">Manage your salon bookings and appointments</p>
        </div>
        <div className="flex flex-col md:flex-row gap-3">
          <button
            onClick={() => navigate('/walk-in-booking')}
            className="bg-gray-700 hover:bg-[#1f1f1f] text-white px-3 md:px-4 py-2 rounded-md font-medium inline-flex items-center mobile-btn"
          >
            <svg className="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span className="mobile-text-sm">Walk-in Mode</span>
          </button>
        </div>
      </div>

      {/* Today's Overview */}
      <div className="bg-white rounded-lg shadow p-6 mb-6">
        <h2 className="text-xl font-semibold text-gray-900 mb-4">Today's Bookings Overview</h2>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
          <div className="bg-gray-100 rounded-lg p-4 text-center">
            <div className="text-3xl font-bold text-[#1f1f1f]">{stats.total}</div>
            <div className="text-sm text-gray-600 mt-1">Total</div>
          </div>
          <div className="bg-gray-50 rounded-lg p-4 text-center border border-gray-200">
            <div className="text-3xl font-bold text-gray-800">{stats.scheduled}</div>
            <div className="text-sm text-gray-600 mt-1">Scheduled</div>
          </div>
          <div className="bg-gray-200 rounded-lg p-4 text-center">
            <div className="text-3xl font-bold text-[#1f1f1f]">{stats.inProgress}</div>
            <div className="text-sm text-gray-600 mt-1">In Progress</div>
          </div>
          <div className="bg-green-50 rounded-lg p-4 text-center">
            <div className="text-3xl font-bold text-green-600">{stats.completed}</div>
            <div className="text-sm text-gray-600 mt-1">Completed</div>
          </div>
          <div className="bg-red-50 rounded-lg p-4 text-center">
            <div className="text-3xl font-bold text-red-600">{stats.cancelled}</div>
            <div className="text-sm text-gray-600 mt-1">Cancelled</div>
          </div>
        </div>
      </div>

      {/* Queue Dashboard */}
      <div className="bg-white rounded-lg shadow p-6">
        <h2 className="text-xl font-semibold text-gray-900 mb-4">Queue Management</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-red-50 border border-red-200 rounded-lg p-4">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-2xl font-bold text-red-600">{stats.awaitingPayment}</div>
                <div className="text-sm text-red-700 font-medium">Awaiting Payment</div>
              </div>
              <div className="text-red-500 text-2xl">💳</div>
            </div>
          </div>
          <div className="bg-orange-50 border border-orange-200 rounded-lg p-4">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-2xl font-bold text-orange-600">{stats.scheduled}</div>
                <div className="text-sm text-orange-700 font-medium">Ready for Service</div>
              </div>
              <div className="text-orange-500 text-2xl">⏰</div>
            </div>
          </div>
          <div className="bg-gray-100 border border-gray-300 rounded-lg p-4">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-2xl font-bold text-[#1f1f1f]">{stats.inProgress}</div>
                <div className="text-sm text-gray-800 font-medium">In Progress</div>
              </div>
              <div className="text-[#1f1f1f] text-2xl">✂️</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

// ============================================
// BookingsSummary Component
// ============================================

const BookingsSummary = ({ bookings = [] }) => {
  const summary = useMemo(() => ({
    total: bookings.length,
    revenue: bookings.reduce((sum, b) => sum + parseFloat(b.total_amount || 0), 0),
    scheduled: bookings.filter(b => b.status === 'scheduled').length,
    pending: bookings.filter(b => b.status === 'pending_confirmation').length
  }), [bookings]);

  if (!bookings.length) return null;

  const StatCard = ({ title, value, color = 'gray' }) => {
    const colorClasses = {
      blue: 'bg-gray-100 text-[#1f1f1f]',
      green: 'bg-green-50 text-green-600',
      yellow: 'bg-yellow-50 text-yellow-600',
      red: 'bg-red-50 text-red-600',
      gray: 'bg-gray-50 text-gray-600'
    };

    return (
      <div className={`p-4 rounded-lg ${colorClasses[color]}`}>
        <div className="text-sm font-medium text-gray-500">{title}</div>
        <div className="text-2xl font-bold mt-1">{value}</div>
      </div>
    );
  };

  return (
    <div className="mt-6">
      <h2 className="text-lg font-medium text-gray-900 mb-4">Bookings Summary</h2>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard title="Total Bookings" value={summary.total} color="blue" />
        <StatCard title="Total Revenue" value={formatCurrency(summary.revenue)} color="green" />
        <StatCard title="Scheduled" value={summary.scheduled} color="yellow" />
        <StatCard title="Pending Confirmation" value={summary.pending} color="red" />
      </div>
    </div>
  );
};

// ============================================
// BookingsTable Component
// ============================================

const BookingsTable = ({
  bookings = [],
  loading = false,
  onStatusUpdate,
  onEdit,
  onDelete,
  onAssignWorker,
  onRemoveWorker,
  onViewNote,
  onViewCustomerHistory,
  showQueueOrder = false,
  processingPayment = new Set(),
  onProcessPayment,
  hasActiveFilters = false,
  totalBookingsCount = 0,
  onClearFilters
}) => {
  const navigate = useNavigate();
  const [selectedBookings, setSelectedBookings] = useState(new Set());

  const handleSelectAll = useCallback(() => {
    if (selectedBookings.size === bookings.length) {
      setSelectedBookings(new Set());
    } else {
      setSelectedBookings(new Set(bookings.map(b => b.id)));
    }
  }, [bookings, selectedBookings.size]);

  const handleSelectBooking = useCallback((bookingId) => {
    setSelectedBookings(prev => {
      const newSet = new Set(prev);
      if (newSet.has(bookingId)) {
        newSet.delete(bookingId);
      } else {
        newSet.add(bookingId);
      }
      return newSet;
    });
  }, []);

  const handleBulkCancel = useCallback(() => {
    selectedBookings.forEach(id => onStatusUpdate(id, 'cancelled'));
    setSelectedBookings(new Set());
  }, [selectedBookings, onStatusUpdate]);

  const getCustomerDisplayData = useCallback((booking) => {
    if (booking.customer_name) {
      return { name: booking.customer_name, phone: booking.customer_phone };
    }
    if (booking.customer) {
      return {
        name: `${booking.customer.first_name || ''} ${booking.customer.last_name || ''}`.trim() || 'Unknown',
        phone: booking.customer.phone
      };
    }
    return { name: 'Unknown Customer', phone: 'N/A' };
  }, []);

  const getQueuePosition = useCallback((booking, allBookings) => {
    if (!showQueueOrder || !isToday(booking.scheduled_time)) return null;

    const activeBookings = allBookings.filter(b =>
      isToday(b.scheduled_time) && !['completed', 'cancelled'].includes(b.status)
    );

    const sorted = [...activeBookings].sort((a, b) => {
      // Payment priority: unpaid first
      const aPayment = a.payment_status === 'completed' ? 1 : 0;
      const bPayment = b.payment_status === 'completed' ? 1 : 0;
      if (aPayment !== bPayment) return aPayment - bPayment;

      // Customer type: walk-in first
      const aType = normalizeCustomerType(a.customer_type);
      const bType = normalizeCustomerType(b.customer_type);
      const isAWalkIn = aType === 'walk_in';
      const isBWalkIn = bType === 'walk_in';
      if (isAWalkIn !== isBWalkIn) return isAWalkIn ? -1 : 1;

      // Time: earlier first
      return new Date(a.scheduled_time) - new Date(b.scheduled_time);
    });

    const position = sorted.findIndex(b => b.id === booking.id);
    return position >= 0 ? position + 1 : null;
  }, [showQueueOrder]);

  if (loading) {
    return (
      <div className="text-center py-12">
        <div className="inline-flex items-center px-4 py-2 text-sm font-medium text-gray-700">
          <svg className="animate-spin -ml-1 mr-3 h-5 w-5 text-gray-500" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
          </svg>
          Loading bookings...
        </div>
      </div>
    );
  }

  if (!bookings.length) {
    return (
      <div className="bg-white shadow rounded-lg text-center py-12 px-4">
        <svg className="mx-auto h-12 w-12 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
        </svg>
        <h3 className="mt-2 text-sm font-medium text-gray-900">No bookings found</h3>
        <p className="mt-1 text-sm text-gray-500">
          {hasActiveFilters && totalBookingsCount > 0
            ? `No bookings match your current filters (${totalBookingsCount} total booking${totalBookingsCount === 1 ? '' : 's'} available).`
            : 'No bookings match your current filters.'}
        </p>
        {hasActiveFilters && totalBookingsCount > 0 && onClearFilters && (
          <button
            type="button"
            onClick={onClearFilters}
            className="mt-4 inline-flex items-center px-4 py-2 rounded-md text-sm font-medium bg-[#1f1f1f] text-white hover:bg-black transition-colors"
          >
            Show All Bookings
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="bg-white shadow rounded-lg">
      {/* Bulk Actions */}
      {selectedBookings.size > 0 && (
        <div className="px-6 py-4 bg-gray-50 border-b border-gray-200">
          <div className="flex items-center justify-between">
            <span className="text-sm text-gray-700">
              {selectedBookings.size} booking{selectedBookings.size !== 1 ? 's' : ''} selected
            </span>
            <div className="flex space-x-2">
              <button
                onClick={handleBulkCancel}
                className="inline-flex items-center px-3 py-1.5 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded"
              >
                Cancel Selected
              </button>
              <button
                onClick={() => setSelectedBookings(new Set())}
                className="inline-flex items-center px-3 py-1.5 text-xs font-medium text-gray-700 bg-gray-200 hover:bg-gray-300 rounded"
              >
                Clear Selection
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full divide-y divide-gray-200">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-3 py-3 text-left">
                <input
                  type="checkbox"
                  checked={selectedBookings.size === bookings.length && bookings.length > 0}
                  onChange={handleSelectAll}
                  className="h-4 w-4 text-[#1f1f1f] focus:ring-[#1f1f1f] border-gray-300 rounded"
                />
              </th>
              <th className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase">Booking #</th>
              {showQueueOrder && <th className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase">Queue</th>}
              <th className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase">Customer</th>
              <th className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase">Service</th>
              <th className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase">Time</th>
              <th className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase">Worker</th>
              <th className="px-2 py-3 text-center text-xs font-medium text-gray-500 uppercase">Note</th>
              <th className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase">Type</th>
              <th className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase">Status</th>
              <th className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase">Payment</th>
              <th className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase">Amount</th>
              <th className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase">Actions</th>
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-gray-200">
            {bookings.map((booking) => {
              const customer = getCustomerDisplayData(booking);
              const queuePos = getQueuePosition(booking, bookings);
              const hasWorkers = booking.workers?.length > 0;
              const isProcessing = processingPayment.has(booking.id);

              return (
                <tr key={booking.id} className="hover:bg-gray-50">
                  <td className="px-3 py-4">
                    <input
                      type="checkbox"
                      checked={selectedBookings.has(booking.id)}
                      onChange={() => handleSelectBooking(booking.id)}
                      className="h-4 w-4 text-[#1f1f1f] focus:ring-[#1f1f1f] border-gray-300 rounded"
                    />
                  </td>
                  <td className="px-3 py-4 whitespace-nowrap font-medium text-gray-900">
                    #{booking.booking_number}
                  </td>
                  {showQueueOrder && (
                    <td className="px-3 py-4 whitespace-nowrap">
                      {queuePos ? (
                        <span className={`inline-flex items-center justify-center w-8 h-8 rounded-full text-xs font-bold ${
                          queuePos === 1 ? 'bg-green-100 text-green-800' :
                          queuePos <= 3 ? 'bg-blue-100 text-blue-800' :
                          'bg-gray-100 text-gray-800'
                        }`}>
                          #{queuePos}
                        </span>
                      ) : <span className="text-gray-400">-</span>}
                    </td>
                  )}
                  <td className="px-3 py-4 whitespace-nowrap">
                    <div className="text-sm font-medium text-gray-900 truncate max-w-[140px]">{customer.name}</div>
                    <div className="text-xs text-gray-500 truncate max-w-[140px]">{customer.phone}</div>
                  </td>
                  <td className="px-3 py-4 whitespace-nowrap text-gray-900">
                    <div className="truncate max-w-[140px]">
                      {booking.service_names?.join(', ') || booking.service_name || 'N/A'}
                    </div>
                  </td>
                  <td className="px-3 py-4 whitespace-nowrap text-gray-900 text-xs">
                    {formatDateTime(booking.scheduled_time)}
                  </td>
                  <td className="px-3 py-4">
                    {hasWorkers ? (
                      <div className="flex flex-wrap gap-1 max-w-[180px]">
                        {booking.workers.map((w) => (
                          <span
                            key={w.worker_id || w.id}
                            title={w.worker_email || w.worker_name}
                            className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-teal-50 text-teal-700 border border-teal-200"
                          >
                            {w.worker_name}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="text-gray-400 italic text-sm">Unassigned</span>
                    )}
                  </td>
                  <td className="px-2 py-4 whitespace-nowrap text-center">
                    {booking.notes ? (
                      <button
                        onClick={() => onViewNote(booking.notes)}
                        className="text-gray-400 hover:text-blue-600 p-1 rounded-full hover:bg-blue-50"
                        title="View Note"
                      >
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                        </svg>
                      </button>
                    ) : <span className="text-gray-300">-</span>}
                  </td>
                  <td className="px-3 py-4 whitespace-nowrap">
                    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${getCustomerTypeColor(normalizeCustomerType(booking.customer_type))}`}>
                      {getCustomerTypeLabel(normalizeCustomerType(booking.customer_type))}
                    </span>
                  </td>
                  <td className="px-3 py-4 whitespace-nowrap">
                    <BookingStatusBadge status={booking.status} />
                  </td>
                  <td className="px-3 py-4 whitespace-nowrap">
                    <PaymentStatusBadge status={booking.payment_status} />
                  </td>
                  <td className="px-3 py-4 whitespace-nowrap font-medium text-gray-900">
                    {formatCurrency(booking.total_amount)}
                  </td>
                  <td className="px-3 py-4 whitespace-nowrap">
                    <div className="flex flex-wrap gap-1">
                      {/* Payment Button */}
                      {booking.payment_status !== 'completed' && (
                        <button
                          onClick={() => onProcessPayment(booking)}
                          disabled={isProcessing}
                          className={`inline-flex items-center px-2 py-1 text-xs font-semibold text-white rounded ${
                            isProcessing ? 'bg-green-400 cursor-not-allowed' : 'bg-green-600 hover:bg-green-700'
                          }`}
                        >
                          {isProcessing ? 'Processing...' : '💳 Pay'}
                        </button>
                      )}
                      
                      {/* Status Actions */}
                      {booking.status === 'pending_confirmation' && (
                        <button
                          onClick={() => onStatusUpdate(booking.id, 'scheduled')}
                          className="inline-flex items-center px-2 py-1 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded"
                          title="Confirm and schedule this booking"
                        >
                          ✓ Confirm
                        </button>
                      )}

                      {booking.status === 'scheduled' && (
                        <button
                          onClick={() => onStatusUpdate(booking.id, 'in-progress')}
                          className="inline-flex items-center px-2 py-1 text-xs font-semibold text-white bg-[#1f1f1f] hover:bg-black rounded"
                        >
                          Start
                        </button>
                      )}
                      
                      {booking.status === 'in-progress' && (
                        <button
                          onClick={() => onStatusUpdate(booking.id, 'completed')}
                          className="inline-flex items-center px-2 py-1 text-xs font-semibold text-white bg-[#1f1f1f] hover:bg-black rounded"
                        >
                          Done
                        </button>
                      )}
                      
                      {/* Worker Assignment */}
                      {!['cancelled', 'completed'].includes(booking.status) && (
                        <button
                          onClick={() => onAssignWorker(booking)}
                          className="inline-flex items-center px-1.5 py-0.5 text-xs font-medium text-[#1f1f1f] border border-gray-300 rounded hover:bg-gray-100"
                        >
                          {hasWorkers ? '👷 Reassign' : '👷 Assign'}
                        </button>
                      )}
                      
                      {/* Cancel */}
                      {!['cancelled', 'completed'].includes(booking.status) && (
                        <button
                          onClick={() => onStatusUpdate(booking.id, 'cancelled')}
                          className="inline-flex items-center px-1.5 py-0.5 text-xs font-medium text-red-700 border border-red-300 rounded hover:bg-red-50"
                        >
                          🚫 Cancel
                        </button>
                      )}
                      
                      {/* Edit/Delete */}
                      {booking.customer_email && onViewCustomerHistory && (
                        <button
                          onClick={() => onViewCustomerHistory(booking.customer_email)}
                          className="inline-flex items-center px-1.5 py-0.5 text-xs font-medium text-teal-700 border border-teal-300 rounded hover:bg-teal-50"
                          title="View customer history"
                        >
                          👤
                        </button>
                      )}
                      <button
                        onClick={() => onEdit(booking)}
                        className="inline-flex items-center px-1.5 py-0.5 text-xs font-medium text-gray-700 border border-gray-300 rounded hover:bg-gray-100"
                      >
                        ✏️
                      </button>
                      <button
                        onClick={() => onDelete(booking.id)}
                        className="inline-flex items-center px-1.5 py-0.5 text-xs font-medium text-red-700 border border-red-300 rounded hover:bg-red-50"
                      >
                        🗑️
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

// ============================================
// WorkerAssignmentModal Component
// ============================================

const WorkerAssignmentModal = ({ booking, onClose, onSuccess }) => {
  const [workers, setWorkers] = useState([]);
  const [selectedWorkers, setSelectedWorkers] = useState([]);
  const [currentWorkers, setCurrentWorkers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [dataLoading, setDataLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!booking) return;

    const fetchData = async () => {
      setDataLoading(true);
      setError('');

      try {
        const [workersData, currentData] = await Promise.all([
          apiGet(API_ENDPOINTS.WORKERS),
          apiGet(API_ENDPOINTS.BOOKING_WORKERS(booking.id))
        ]);

        const workerList = Array.isArray(workersData) ? workersData : workersData.data || [];
        const currentList = Array.isArray(currentData) ? currentData : currentData.data || [];

        setWorkers(workerList);
        setCurrentWorkers(currentList);
        setSelectedWorkers(currentList.map(w => w.worker_id));
      } catch (err) {
        console.error('Error fetching worker data:', err);
        setError('Failed to load workers. Please try again.');
        setWorkers([]);
        setCurrentWorkers([]);
      } finally {
        setDataLoading(false);
      }
    };

    fetchData();
  }, [booking]);

  const handleWorkerToggle = useCallback((workerId) => {
    setSelectedWorkers(prev => {
      if (prev.includes(workerId)) {
        return prev.filter(id => id !== workerId);
      }
      return [...prev, workerId];
    });
  }, []);

  const handleAssign = async () => {
    if (selectedWorkers.length === 0) {
      setError('Please select at least one worker');
      return;
    }

    setLoading(true);
    setError('');

    try {
      const assignmentWorkers = selectedWorkers.map(workerId => ({
        worker_id: workerId,
        role: 'primary'
      }));

      await apiPost(API_ENDPOINTS.BOOKING_ASSIGN_WORKERS(booking.id), { workers: assignmentWorkers });

      // Auto-start if scheduled (use PATCH /bookings/:id which updates status safely)
      if (booking.status === 'scheduled') {
        try {
          await apiPatch(`/bookings/${booking.id}`, { status: 'in-progress' });
          toast.success('Worker assigned and service started');
        } catch {
          toast.success('Worker assigned successfully');
        }
      } else {
        toast.success('Worker assigned successfully');
      }

      onSuccess();
      onClose();
    } catch (err) {
      console.error('Error assigning workers:', err);
      const msg = err?.error?.message || err?.response?.data?.error?.message || err?.message || 'Failed to assign workers';
      setError(typeof msg === 'string' ? msg : 'Failed to assign workers');
    } finally {
      setLoading(false);
    }
  };

  if (!booking) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-white rounded-lg p-6 w-full max-w-2xl max-h-screen overflow-y-auto">
        <div className="flex justify-between items-center mb-4">
          <h2 className="text-xl font-bold text-gray-900">Assign Workers</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Booking Info */}
        <div className="bg-gray-50 rounded-lg p-4 mb-6">
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div><span className="text-gray-600">Booking:</span> <span className="font-medium">#{booking.booking_number}</span></div>
            <div><span className="text-gray-600">Customer:</span> <span className="font-medium">{booking.customer_name}</span></div>
            <div className="col-span-2"><span className="text-gray-600">Service:</span> <span className="font-medium">{booking.service_names?.join(', ') || booking.service_name}</span></div>
          </div>
        </div>

        {/* Worker Selection */}
        <div className="mb-6">
          <label className="block text-sm font-medium text-gray-700 mb-2">
            Select Workers ({selectedWorkers.length} selected)
          </label>
          <div className="grid grid-cols-1 gap-2 max-h-48 overflow-y-auto border border-gray-200 rounded-md p-2">
            {dataLoading ? (
              <div className="text-center py-4 text-gray-500">Loading workers...</div>
            ) : workers.length === 0 ? (
              <div className="text-center py-4 text-gray-500">No workers available</div>
            ) : (
              workers.filter(w => w.is_active !== false).map(worker => {
                const isSelected = selectedWorkers.includes(worker.id);
                const isCurrent = currentWorkers.some(cw => cw.worker_id === worker.id);

                return (
                  <div
                    key={worker.id}
                    onClick={() => handleWorkerToggle(worker.id)}
                    className={`p-3 rounded-md border cursor-pointer transition-all ${
                      isSelected ? 'border-[#1f1f1f] bg-gray-100' : 'border-gray-200 hover:bg-gray-50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="font-medium text-gray-900">{worker.name}</div>
                        <div className="text-sm text-gray-600">{worker.role}</div>
                      </div>
                      <div className="flex gap-2">
                        {isSelected && (
                          <span className="px-2 py-1 rounded-full text-xs font-medium bg-[#1f1f1f] text-white">Selected</span>
                        )}
                        {isCurrent && !isSelected && (
                          <span className="px-2 py-1 rounded-full text-xs font-medium bg-gray-100 text-gray-800">Current</span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {error && (
          <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-md">
            <p className="text-red-800 text-sm">{error}</p>
          </div>
        )}

        <div className="flex justify-end space-x-3">
          <button
            onClick={onClose}
            className="px-4 py-2 text-gray-700 bg-gray-200 hover:bg-gray-300 rounded-md"
            disabled={loading}
          >
            Cancel
          </button>
          <button
            onClick={handleAssign}
            className="px-4 py-2 bg-[#1f1f1f] hover:bg-black text-white rounded-md disabled:opacity-50"
            disabled={loading || selectedWorkers.length === 0}
          >
            {loading ? 'Assigning...' : `Assign ${selectedWorkers.length} Worker${selectedWorkers.length !== 1 ? 's' : ''}`}
          </button>
        </div>
      </div>
    </div>
  );
};

// ============================================
// NoteModal Component
// ============================================

const NoteModal = ({ note, onClose }) => {
  if (!note) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-white rounded-lg p-6 w-full max-w-md">
        <div className="flex justify-between items-center mb-4">
          <h2 className="text-xl font-bold text-gray-900 flex items-center gap-2">
            <span className="text-2xl">📝</span> Booking Note
          </h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div className="bg-yellow-50 rounded-xl p-5 mb-6 border border-yellow-100 max-h-[60vh] overflow-y-auto">
          <p className="text-gray-800 whitespace-pre-wrap leading-relaxed">{note}</p>
        </div>
        <div className="flex justify-end">
          <button onClick={onClose} className="px-6 py-2.5 bg-gray-900 text-white rounded-xl hover:bg-gray-800 font-bold">
            Close
          </button>
        </div>
      </div>
    </div>
  );
};

// ============================================
// Main Bookings Component
// ============================================

const Bookings = () => {
  const navigate = useNavigate();
  const { user, hasRole } = useAuth();
  const { bookings, loading, error, createBooking, updateBooking, deleteBooking, approveBooking, refetch } = useBookings();
  const { isOnline } = useNetworkStatus();

  // State
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [customerTypeFilter, setCustomerTypeFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('today');
  const [showForm, setShowForm] = useState(false);
  const [editingBooking, setEditingBooking] = useState(null);
  const [showWorkerModal, setShowWorkerModal] = useState(false);
  const [selectedBooking, setSelectedBooking] = useState(null);
  const [processingPayment, setProcessingPayment] = useState(new Set());
  const [showNoteModal, setShowNoteModal] = useState(false);
  const [selectedNote, setSelectedNote] = useState(null);
  const [services, setServices] = useState([]);
  const [workers, setWorkers] = useState([]);
  const [showCustomerHistory, setShowCustomerHistory] = useState(false);
  const [customerHistoryEmail, setCustomerHistoryEmail] = useState('');
  const [customerHistory, setCustomerHistory] = useState(null);
  const [customerHistoryLoading, setCustomerHistoryLoading] = useState(false);
  const [pendingOfflineBookings, setPendingOfflineBookings] = useState([]);
  const [formKey, setFormKey] = useState(0);
  const [serverTimeVersion, setServerTimeVersion] = useState(() => getServerTimeVersion());

  useEffect(() => subscribeServerTime(setServerTimeVersion), []);

  // Load pending offline bookings (also used to refresh after sync)
  const loadPending = useCallback(async () => {
    try {
      const pending = await getPendingBookings();
      setPendingOfflineBookings(pending);
    } catch (e) {
      console.error('Error loading pending offline bookings:', e);
    }
  }, []);

  useEffect(() => {
    loadPending();
  }, [loadPending]);

  // Refresh pending list when coming back online (sync completes and clears synced items)
  useEffect(() => {
    if (isOnline) {
      loadPending();
    }
  }, [isOnline, loadPending]);

  // Initial data fetch (useBookings already fetches bookings on mount)
  useEffect(() => {
    const fetchData = async () => {
      try {
        // Fetch services and workers in parallel
        const [servicesData, workersData] = await Promise.allSettled([
          apiGet(API_ENDPOINTS.SERVICES).catch(() => apiGet(API_ENDPOINTS.PUBLIC_SERVICES)),
          apiGet(API_ENDPOINTS.WORKERS).catch(() => apiGet(API_ENDPOINTS.PUBLIC_WORKERS))
        ]);

        if (servicesData.status === 'fulfilled') {
          setServices(Array.isArray(servicesData.value) ? servicesData.value : servicesData.value?.data || []);
        }
        if (workersData.status === 'fulfilled') {
          setWorkers(Array.isArray(workersData.value) ? workersData.value : []);
        }
      } catch (err) {
        console.error('Error fetching initial data:', err);
      }
    };

    fetchData();
  }, []);

  // Filtered and sorted bookings
  const filteredBookings = useMemo(() => {
    if (!bookings) return [];

    const {
      startOfToday,
      endOfToday,
      startOfYesterday,
      endOfTomorrow,
      startOfWeek,
      endOfWeek,
      startOfMonth,
      endOfMonth
    } = getBookingDateRanges();

    const search = searchTerm.trim().toLowerCase();
    const normalizedRef = search.replace(/^#/, '');

    return bookings.filter(booking => {
      // Search
      if (search) {
        const customerName = booking.customer_name || `${booking.customer?.first_name || ''} ${booking.customer?.last_name || ''}`.trim();
        const bookingNumber = String(booking.booking_number || '').toLowerCase();
        const matches =
          customerName.toLowerCase().includes(search) ||
          Boolean(booking.customer_email?.toLowerCase().includes(search)) ||
          Boolean(booking.customer_phone?.toLowerCase().includes(search)) ||
          bookingNumber.includes(search) ||
          (normalizedRef !== '' && bookingNumber.includes(normalizedRef)) ||
          Boolean(booking.service_name?.toLowerCase().includes(search)) ||
          (Array.isArray(booking.service_names) && booking.service_names.some(s => typeof s === 'string' && s.toLowerCase().includes(search))) ||
          Boolean(booking.worker_name?.toLowerCase().includes(search)) ||
          (Array.isArray(booking.workers) && booking.workers.some(w => typeof w?.worker_name === 'string' && w.worker_name.toLowerCase().includes(search)));
        if (!matches) return false;
      }

      // Status
      if (statusFilter !== 'all' && booking.status !== statusFilter) return false;

      // Customer type
      if (customerTypeFilter !== 'all') {
        const type = normalizeCustomerType(booking.customer_type);
        if (type !== customerTypeFilter) return false;
      }

      // Date
      if (dateFilter !== 'all') {
        const bookingDate = new Date(getBookingTimestamp(booking));
        if (Number.isNaN(bookingDate.getTime())) return false;
        switch (dateFilter) {
          case 'today':
            if (bookingDate < startOfToday || bookingDate >= endOfToday) return false;
            break;
          case 'yesterday':
            if (bookingDate < startOfYesterday || bookingDate >= startOfToday) return false;
            break;
          case 'tomorrow':
            if (bookingDate < endOfToday || bookingDate >= endOfTomorrow) return false;
            break;
          case 'this-week':
            if (bookingDate < startOfWeek || bookingDate >= endOfWeek) return false;
            break;
          case 'this-month':
            if (bookingDate < startOfMonth || bookingDate >= endOfMonth) return false;
            break;
        }
      }

      return true;
    }).sort((a, b) => {
      // Today first
      const aToday = isToday(getBookingTimestamp(a));
      const bToday = isToday(getBookingTimestamp(b));
      if (aToday && !bToday) return -1;
      if (!aToday && bToday) return 1;

      // Unpaid first
      if (a.payment_status !== 'completed' && b.payment_status === 'completed') return -1;
      if (a.payment_status === 'completed' && b.payment_status !== 'completed') return 1;

      // Queue order (ascending) for today's bookings; newest first for multi-day views
      const aMs = new Date(getBookingTimestamp(a)).getTime() || 0;
      const bMs = new Date(getBookingTimestamp(b)).getTime() || 0;
      return aToday && bToday ? aMs - bMs : bMs - aMs;
    });
  }, [bookings, searchTerm, statusFilter, customerTypeFilter, dateFilter, serverTimeVersion]);

  // Today's bookings
  const todaysBookings = useMemo(() => {
    return (bookings || []).filter(b => isToday(getBookingTimestamp(b)));
  }, [bookings, serverTimeVersion]);

  // Handlers
  const handleStatusUpdate = useCallback(async (bookingId, newStatus) => {
    if (!isOnline) {
      toast.error('Cannot change status while offline. Please reconnect and try again.');
      return;
    }
    try {
      await updateBooking(bookingId, { status: newStatus });
      const messages = {
        scheduled: 'Booking scheduled',
        'in-progress': 'Service started',
        completed: 'Service completed',
        cancelled: 'Booking cancelled'
      };
      toast.success(messages[newStatus] || 'Status updated');
    } catch (err) {
      console.error('Error updating status:', err);
      toast.error(err.response?.data?.error || 'Failed to update status');
    }
  }, [updateBooking, isOnline]);

  const handleEdit = useCallback((booking) => {
    setEditingBooking(booking);
    setShowForm(true);
  }, []);

  const handleDelete = useCallback(async (bookingId) => {
    if (!isOnline) {
      toast.error('Cannot delete while offline. Please reconnect and try again.');
      return;
    }
    if (window.confirm('Are you sure you want to delete this booking?')) {
      try {
        await deleteBooking(bookingId);
        toast.success('Booking deleted');
      } catch (err) {
        console.error('Error deleting booking:', err);
        toast.error('Failed to delete booking');
      }
    }
  }, [deleteBooking, isOnline]);

  const handleAssignWorker = useCallback((booking) => {
    setSelectedBooking(booking);
    setShowWorkerModal(true);
  }, []);

  const handleViewCustomerHistory = useCallback(async (email) => {
    if (!email) return;
    setCustomerHistoryEmail(email);
    setShowCustomerHistory(true);
    setCustomerHistoryLoading(true);
    try {
      const data = await apiGet(API_ENDPOINTS.CUSTOMER_HISTORY(email));
      setCustomerHistory(data);
    } catch {
      setCustomerHistory(null);
    } finally {
      setCustomerHistoryLoading(false);
    }
  }, []);

  const handleProcessPayment = useCallback(async (booking) => {
    // Block payment processing when offline — POS requires server connection
    if (!isOnline) {
      toast.error('Cannot process payment while offline. Please reconnect and try again.');
      return;
    }

    setProcessingPayment(prev => new Set(prev).add(booking.id));

    try {
      // Approve if pending
      if (booking.status === 'pending_confirmation') {
        try {
          await approveBooking(booking.id);
        } catch (e) {
          console.warn('Could not auto-approve booking:', e);
        }
      }

      // Check worker assignment
      if (!booking.worker_id) {
        toast.error('Please assign a worker before processing payment');
        setSelectedBooking(booking);
        setShowWorkerModal(true);
        setProcessingPayment(prev => {
          const next = new Set(prev);
          next.delete(booking.id);
          return next;
        });
        return;
      }

      // Navigate to POS
      navigate(`/pos?customer_id=${booking.customer_id}&booking_id=${booking.id}&booking_number=${booking.booking_number}`);
    } catch (err) {
      console.error('Error processing payment:', err);
      toast.error('Failed to process payment');
    } finally {
      setProcessingPayment(prev => {
        const next = new Set(prev);
        next.delete(booking.id);
        return next;
      });
    }
  }, [approveBooking, navigate, isOnline]);

  const handleViewNote = useCallback((note) => {
    setSelectedNote(note);
    setShowNoteModal(true);
  }, []);

  const handleFormSubmit = useCallback(async (submittedData) => {
    try {
      // BookingForm already persists when online and passes the saved booking object back.
      // Only queue offline when the app is offline and no server ID was returned.
      if (!isOnline && !submittedData?.id) {
        const data = {
          ...submittedData,
          customer_type: submittedData?.customer_type ? normalizeCustomerType(submittedData.customer_type) : undefined
        };
        if (editingBooking) {
          toast.success('Booking edit saved offline — will sync when online');
        } else {
          await queueBooking({
            customerName: data.customer_name,
            customerEmail: data.customer_email,
            customerPhone: data.customer_phone,
            serviceId: data.service_id || data.service_ids?.[0],
            serviceIds: data.service_ids || (data.service_id ? [data.service_id] : []),
            scheduledTime: data.scheduled_time,
            status: 'scheduled',
            totalAmount: data.total_amount || 0,
            notes: data.notes,
            workerId: data.worker_id
          });
          toast.success('Booking saved offline — will sync when online');
          setPendingOfflineBookings(prev => [...prev, { ...data, localId: crypto.randomUUID() }]);
        }
      } else {
        await refetch();
      }

      setShowForm(false);
      setEditingBooking(null);
      setFormKey(prev => prev + 1); // Force BookingForm remount to reset internal state
    } catch (err) {
      console.error('Error saving booking:', err);
      toast.error(err?.error?.message || err?.message || 'Failed to save booking');
      throw err;
    }
  }, [editingBooking, isOnline, normalizeCustomerType, refetch]);

  const handleClearFilters = useCallback(() => {
    setSearchTerm('');
    setStatusFilter('all');
    setCustomerTypeFilter('all');
    setDateFilter('all');
  }, []);

  // Permission check
  const isManagerOrAdmin = hasRole('admin') || hasRole('manager');

  if (!isAuthenticated()) {
    return (
      <div className="w-full mx-auto px-4 py-6">
        <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-6 text-center">
          <h3 className="text-lg font-medium text-yellow-800 mb-2">Authentication Required</h3>
          <p className="text-yellow-700 mb-4">Please log in to access bookings.</p>
          <button onClick={() => navigate('/login')} className="bg-yellow-600 hover:bg-yellow-700 text-white px-4 py-2 rounded-md font-medium">
            Go to Login
          </button>
        </div>
      </div>
    );
  }

  if (!isManagerOrAdmin) {
    return (
      <div className="w-full mx-auto px-4 py-6">
        <div className="bg-red-50 border border-red-200 rounded-lg p-6 text-center">
          <h3 className="text-lg font-medium text-red-800 mb-2">Access Denied</h3>
          <p className="text-red-700 mb-4">You need manager or admin privileges to access this page.</p>
          <button onClick={() => navigate('/dashboard')} className="bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-md font-medium">
            Return to Dashboard
          </button>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6">
        <div className="bg-red-50 border border-red-200 rounded-lg p-4">
          <h3 className="text-red-800 font-semibold">Error Loading Bookings</h3>
          <p className="text-red-600">{error}</p>
          <button onClick={refetch} className="mt-3 bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-md font-medium">
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full mx-auto px-2 sm:px-3 lg:px-4 py-6">
      <BookingsHeader todaysBookings={todaysBookings} />

      {/* Pending Offline Bookings */}
      {pendingOfflineBookings.length > 0 && (
        <div className="mb-6 bg-yellow-50 rounded-xl border border-yellow-200 p-4">
          <div className="flex items-center gap-2 mb-3">
            <span className="text-yellow-600 text-lg">⏳</span>
            <h3 className="text-sm font-semibold text-yellow-800">
              {pendingOfflineBookings.length} Booking{pendingOfflineBookings.length !== 1 ? 's' : ''} Pending Sync
            </h3>
            <span className="text-xs text-yellow-600 bg-yellow-100 px-2 py-0.5 rounded-full">Offline</span>
          </div>
          <div className="space-y-2">
            {pendingOfflineBookings.map((booking) => (
              <div key={booking.localId} className="flex items-center justify-between bg-white rounded-lg p-3 border border-yellow-100">
                <div>
                  <div className="text-sm font-medium text-gray-900">
                    {booking.customerName || booking.customer_name} — {booking.serviceName || booking.service_name || 'Service'}
                  </div>
                  <div className="text-xs text-gray-500">
                    {booking.scheduledTime ? new Date(booking.scheduledTime).toLocaleString() : 'Time TBD'}
                  </div>
                </div>
                <span className="text-xs bg-yellow-100 text-yellow-700 px-2 py-1 rounded-full font-medium">
                  Pending
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <BookingsFilters
        searchTerm={searchTerm}
        onSearchChange={setSearchTerm}
        statusFilter={statusFilter}
        onStatusChange={setStatusFilter}
        customerTypeFilter={customerTypeFilter}
        onCustomerTypeChange={setCustomerTypeFilter}
        dateFilter={dateFilter}
        onDateChange={setDateFilter}
        onClearFilters={handleClearFilters}
        totalCount={bookings?.length || 0}
        filteredCount={filteredBookings.length}
      />

      <div className="mb-8 overflow-x-auto">
        <BookingsTable
          bookings={filteredBookings}
          loading={loading}
          onStatusUpdate={handleStatusUpdate}
          onEdit={handleEdit}
          onDelete={handleDelete}
          onAssignWorker={handleAssignWorker}
          onRemoveWorker={handleAssignWorker}
          onViewNote={handleViewNote}
          onViewCustomerHistory={handleViewCustomerHistory}
          showQueueOrder={true}
          processingPayment={processingPayment}
          onProcessPayment={handleProcessPayment}
          hasActiveFilters={Boolean(searchTerm.trim()) || statusFilter !== 'all' || customerTypeFilter !== 'all' || dateFilter !== 'all'}
          totalBookingsCount={bookings?.length || 0}
          onClearFilters={handleClearFilters}
        />
      </div>

      <BookingsSummary bookings={filteredBookings} />

      {/* Booking Form Modal */}
      {showForm && (
        <div className="fixed inset-0 bg-gray-500 bg-opacity-75 flex items-end sm:items-center justify-center p-0 sm:p-4 z-50">
          <div className="bg-white rounded-t-xl sm:rounded-lg w-full max-w-4xl max-h-[90vh] overflow-y-auto">
            <BookingForm
              key={formKey}
              booking={editingBooking}
              services={services}
              workers={workers}
              bookings={bookings}
              onSubmit={handleFormSubmit}
              onCancel={() => {
                setShowForm(false);
                setEditingBooking(null);
              }}
            />
          </div>
        </div>
      )}

      {/* Worker Assignment Modal */}
      {showWorkerModal && selectedBooking && (
        <WorkerAssignmentModal
          booking={selectedBooking}
          onClose={() => {
            setShowWorkerModal(false);
            setSelectedBooking(null);
          }}
          onSuccess={refetch}
        />
      )}

      {/* Note Modal */}
      {showNoteModal && (
        <NoteModal
          note={selectedNote}
          onClose={() => {
            setShowNoteModal(false);
            setSelectedNote(null);
          }}
        />
      )}

      {/* Customer History Modal */}
      {showCustomerHistory && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[60] p-4">
          <div className="bg-white rounded-lg shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col">
            <div className="flex justify-between items-center p-4 border-b">
              <h3 className="text-lg font-bold text-gray-900">Customer History</h3>
              <button onClick={() => { setShowCustomerHistory(false); setCustomerHistory(null); }} className="text-gray-400 hover:text-gray-600" aria-label="Close">
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              {customerHistoryLoading ? (
                <div className="flex justify-center py-8"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#1f1f1f]"></div></div>
              ) : !customerHistory ? (
                <p className="text-center text-gray-500 py-8">No customer history found</p>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-3 gap-3">
                    <div className="bg-gray-100 rounded-lg p-3 text-center">
                      <div className="text-xl font-bold text-[#1f1f1f]">{customerHistory.summary?.total_bookings || 0}</div>
                      <div className="text-xs text-gray-700">Bookings</div>
                    </div>
                    <div className="bg-green-50 rounded-lg p-3 text-center">
                      <div className="text-xl font-bold text-green-600">{customerHistory.summary?.total_transactions || 0}</div>
                      <div className="text-xs text-green-700">Transactions</div>
                    </div>
                    <div className="bg-gray-100 rounded-lg p-3 text-center">
                      <div className="text-xl font-bold text-[#1f1f1f]">₦{(customerHistory.summary?.total_spent || 0).toLocaleString()}</div>
                      <div className="text-xs text-gray-700">Total Spent</div>
                    </div>
                  </div>
                  {customerHistory.bookings?.length > 0 && (
                    <div>
                      <h4 className="text-sm font-semibold text-gray-700 mb-2">Recent Bookings</h4>
                      <div className="space-y-1">
                        {customerHistory.bookings.slice(0, 5).map(b => (
                          <div key={b.id} className="flex justify-between items-center p-2 bg-gray-50 rounded text-sm">
                            <div>
                              <span className="font-medium">{b.service_names || 'Service'}</span>
                              <span className="text-gray-400 ml-2">#{b.booking_number}</span>
                            </div>
                            <div className="text-right">
                              <div className="text-xs text-gray-500">{new Date(b.scheduled_time).toLocaleDateString('en-US', { timeZone: 'Africa/Lagos' })}</div>
                              <span className={`text-xs px-1.5 py-0.5 rounded ${b.status === 'completed' ? 'bg-green-100 text-green-700' : b.status === 'cancelled' ? 'bg-red-100 text-red-700' : 'bg-yellow-100 text-yellow-700'}`}>{b.status}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {customerHistory.transactions?.length > 0 && (
                    <div>
                      <h4 className="text-sm font-semibold text-gray-700 mb-2">Recent POS Transactions</h4>
                      <div className="space-y-1">
                        {customerHistory.transactions.slice(0, 5).map(t => (
                          <div key={t.id} className="flex justify-between items-center p-2 bg-gray-50 rounded text-sm">
                            <div>
                              <span className="font-mono text-xs text-[#1f1f1f] font-semibold">{t.transaction_number}</span>
                              <span className="text-gray-400 ml-2 capitalize">{t.payment_method?.replace(/_/g, ' ')}</span>
                            </div>
                            <div className="text-right">
                              <div className="font-medium">₦{(t.total_amount || 0).toLocaleString()}</div>
                              <div className="text-xs text-gray-500">{new Date(t.created_at).toLocaleDateString()}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="p-4 border-t flex justify-end">
              <button onClick={() => { setShowCustomerHistory(false); setCustomerHistory(null); }} className="px-4 py-2 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 font-medium">Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Bookings;
export { BookingsTable };