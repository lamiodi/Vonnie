import React, { useState, useEffect } from 'react';
import { apiGet, API_BASE_URL, API_ENDPOINTS } from '../utils/api';
import { handleError, handleSuccess } from '../utils/errorHandler';
import { getLagosNowParts, LAGOS_TIMEZONE } from '../utils/lagosTime';

const addDaysToDateStr = (dateStr, deltaDays) => {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
};

const Reports = () => {
  const [reportType, setReportType] = useState('sales');
  const [dateRange, setDateRange] = useState(() => {
    const todayLagos = getLagosNowParts().dateStr;
    return {
      startDate: addDaysToDateStr(todayLagos, -30),
      endDate: todayLagos
    };
  });
  const [reportData, setReportData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [groupBy, setGroupBy] = useState('daily');

  useEffect(() => {
    fetchReport();
  }, [reportType, dateRange, groupBy]);

  const fetchReport = async () => {
    setLoading(true);
    setReportData(null);
    try {
      const params = {
        start_date: dateRange.startDate,
        end_date: dateRange.endDate,
        period: groupBy
      };

      let endpoint;
      switch (reportType) {
        case 'sales':
          endpoint = API_ENDPOINTS.REPORTS_SALES;
          break;
        case 'inventory':
          endpoint = API_ENDPOINTS.REPORTS_INVENTORY;
          break;
        case 'bookings':
          endpoint = API_ENDPOINTS.REPORTS_BOOKINGS;
          break;
        case 'coupons':
          endpoint = API_ENDPOINTS.REPORTS_COUPONS;
          break;
        case 'expenses':
          endpoint = '/reports/expenses';
          break;
        case 'profit':
          endpoint = '/reports/profit';
          break;
        case 'missed_attendance':
          endpoint = '/reports/missed-attendance';
          break;
        default:
          endpoint = API_ENDPOINTS.REPORTS_SALES;
      }

      const response = await apiGet(endpoint, params);
      setReportData(response.data || response);
    } catch (error) {
      setReportData(null);
      handleError(error, 'Failed to load report data');
    } finally {
      setLoading(false);
    }
  };

  const formatCurrency = (amount) => {
    // Handle null, undefined, or invalid amounts
    if (amount === null || amount === undefined || isNaN(amount) || amount === '') {
      return '₦0';
    }
    
    // Convert to number and handle edge cases
    const numAmount = parseFloat(amount);
    if (isNaN(numAmount)) {
      return '₦0';
    }
    
    const formatted = new Intl.NumberFormat('en-NG', {
      style: 'currency',
      currency: 'NGN'
    }).format(numAmount);
    
    // Remove trailing .00 decimals
    return formatted.replace(/\.00$/, '');
  };

  const formatDate = (dateString) => {
    if (!dateString) return 'Invalid Date';
    
    // Handle yearly format first (YYYY - 4 digits)
    if (/^\d{4}$/.test(dateString)) {
      return dateString;
    }
    
    // Handle different date formats from backend
    if (dateString.includes('-')) {
      const parts = dateString.split('-');
      if (parts.length === 3) {
        // Daily format: YYYY-MM-DD (format at noon Lagos to avoid UTC midnight shift)
        return new Date(`${parts[0]}-${parts[1]}-${parts[2]}T12:00:00+01:00`).toLocaleDateString('en-US', {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
          timeZone: LAGOS_TIMEZONE
        });
      } else if (parts.length === 2) {
        // Monthly format: YYYY-MM
        const date = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, 15, 12, 0, 0));
        return date.toLocaleDateString('en-US', {
          year: 'numeric',
          month: 'long',
          timeZone: LAGOS_TIMEZONE
        });
      }
    }
    
    // Fallback for other formats
    try {
      return new Date(dateString).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        timeZone: LAGOS_TIMEZONE
      });
    } catch (error) {
      return 'Invalid Date';
    }
  };

  // Helper to determine if there's data for the selected report type
  const hasDataForReport = (data, type) => {
    if (!data) return false;
    switch (type) {
      case 'sales':
        return Array.isArray(data) && data.length > 0;
      case 'inventory':
        // Inventory returns an object with summary metrics even when products array may be empty
        return typeof data === 'object';
      case 'bookings':
        // Bookings returns an object with summary metrics even when there are zero bookings
        return typeof data === 'object';
      case 'coupons':
        // Coupons returns an object with summary metrics even when coupons array may be empty
        return typeof data === 'object';
      case 'missed_attendance':
        return Array.isArray(data) && data.length > 0;
      default:
        return !!data;
    }
  };

  const exportToCSV = () => {
    if (!hasDataForReport(reportData, reportType)) return;

    const lines = [];
    const pushSectionHeader = (title) => {
      lines.push(title);
    };
    const pushRow = (cols) => {
      // Basic CSV escaping for commas and quotes
      const escaped = cols.map(val => {
        if (val === null || val === undefined) return '';
        const s = String(val);
        const needsQuotes = s.includes(',') || s.includes('"') || s.includes('\n');
        const escapedS = s.replace(/\"/g, '\"\"');
        return needsQuotes ? `"${escapedS}"` : escapedS;
      });
      lines.push(escaped.join(','));
    };

    switch (reportType) {
      case 'sales': {
        pushSectionHeader('Sales Report');
        pushRow(['Date', 'Total Sales', 'Transaction Count', 'Average Sale']);
        reportData.forEach(item => {
          const avg = item.transaction_count > 0 ? (parseFloat(item.total_sales || 0) / parseInt(item.transaction_count || 0)) : 0;
          pushRow([
            formatDate(item.period || item.date),
            formatCurrency(item.total_sales || 0),
            item.transaction_count || 0,
            formatCurrency(avg)
          ]);
        });
        break;
      }
      case 'inventory': {
        pushSectionHeader('Inventory Summary');
        pushRow(['Metric', 'Value']);
        pushRow(['Total Products', reportData.total_products || 0]);
        pushRow(['Low Stock Items', reportData.low_stock_items || 0]);
        pushRow(['Out of Stock Items', reportData.out_of_stock_items || 0]);
        pushRow(['Total Inventory Value', formatCurrency(reportData.total_value || 0)]);
        lines.push('');
        pushSectionHeader('Products');
        pushRow(['Product Name', 'Stock Level', 'Status', 'Unit Price', 'Total Value']);
        (reportData.products || []).forEach(item => {
          const unitPrice = parseFloat(item.price || 0);
          const stockLevel = parseInt(item.stock_level || 0);
          const totalValue = unitPrice * stockLevel;
          pushRow([
            item.name,
            stockLevel,
            item.stock_status,
            formatCurrency(unitPrice),
            formatCurrency(totalValue)
          ]);
        });
        break;
      }
      case 'bookings': {
        pushSectionHeader('Bookings Summary');
        pushRow(['Metric', 'Value']);
        pushRow(['Total Bookings', reportData.total_bookings || 0]);
        pushRow(['Total Revenue', formatCurrency(reportData.total_revenue || 0)]);
        pushRow(['Scheduled', reportData.scheduled_bookings || 0]);
        pushRow(['Pending Confirmation', reportData.pending_confirmation_bookings || 0]);
        pushRow(['Cancelled', reportData.cancelled_bookings || 0]);
        pushRow(['Completed', reportData.completed_bookings || 0]);
        if (reportData.bookings_by_service && Object.keys(reportData.bookings_by_service).length > 0) {
          lines.push('');
          pushSectionHeader('Bookings by Service');
          pushRow(['Service Name', 'Total Bookings', 'Revenue']);
          Object.entries(reportData.bookings_by_service).forEach(([serviceName, data]) => {
            pushRow([serviceName, data.count || 0, formatCurrency(data.revenue || 0)]);
          });
        }
        break;
      }
      case 'coupons': {
        pushSectionHeader('Coupons Summary');
        pushRow(['Metric', 'Value']);
        pushRow(['Total Coupons', reportData.total_coupons || 0]);
        pushRow(['Active Coupons', reportData.active_coupons || 0]);
        pushRow(['Expired Coupons', reportData.expired_coupons || 0]);
        pushRow(['Total Usage (Period)', reportData.total_actual_usage ?? reportData.total_usage ?? 0]);
        lines.push('');
        pushSectionHeader('Coupons Details');
        pushRow(['Coupon Code', 'Discount Type', 'Discount Value', 'Used Count (Period)', 'Usage Limit', 'Usage Rate', 'Status', 'Valid Until']);
        (reportData.coupons || []).forEach(c => {
          const usageRateDisplay = c.usage_rate === 'Unlimited' ? 'Unlimited' : `${String(c.usage_rate ?? 0).replace(/%$/, '')}%`;
          pushRow([
            c.code,
            c.discount_type,
            c.discount_type === 'percentage' ? `${c.discount_value}%` : formatCurrency(c.discount_value || 0),
            c.actual_usage_count ?? c.used_count ?? 0,
            c.usage_limit || '',
            usageRateDisplay,
            c.status,
            c.valid_until ? formatDate(c.valid_until) : ''
          ]);
        });
        break;
      }
      case 'expenses': {
        pushSectionHeader('Expenses Summary');
        pushRow(['Metric', 'Value']);
        pushRow(['Total Expenses', formatCurrency(reportData.total_expenses || 0)]);
        pushRow(['Expense Count', reportData.expense_count || 0]);
        pushRow(['Average Expense', formatCurrency(reportData.expense_count > 0 ? (reportData.total_expenses || 0) / reportData.expense_count : 0)]);
        if ((reportData.by_category || []).length > 0) {
          lines.push('');
          pushSectionHeader('Expenses by Category');
          pushRow(['Category', 'Total', 'Count']);
          reportData.by_category.forEach(item => {
            pushRow([item.category || '', formatCurrency(item.total || 0), item.count || 0]);
          });
        }
        if ((reportData.grouped_data || []).length > 0) {
          lines.push('');
          pushSectionHeader('Expense Trend');
          pushRow(['Date', 'Total Expenses', 'Count']);
          reportData.grouped_data.forEach(item => {
            pushRow([formatDate(item.period), formatCurrency(item.total_expenses || 0), item.expense_count || 0]);
          });
        }
        break;
      }
      case 'profit': {
        const summary = reportData.summary || {};
        pushSectionHeader('Profit & Loss Summary');
        pushRow(['Metric', 'Value']);
        pushRow(['Total Revenue', formatCurrency(summary.total_revenue || 0)]);
        pushRow(['POS Sales', formatCurrency(summary.total_pos_sales || 0)]);
        pushRow(['Booking Sales', formatCurrency(summary.total_booking_sales || 0)]);
        pushRow(['Total Expenses', formatCurrency(summary.total_expenses || 0)]);
        pushRow(['Net Profit', formatCurrency(summary.net_profit || 0)]);
        pushRow(['Profit Margin', `${summary.profit_margin || 0}%`]);
        if ((reportData.daily_trend || []).length > 0) {
          lines.push('');
          pushSectionHeader('Daily Profit Trend');
          pushRow(['Date', 'Sales', 'Expenses', 'Net Profit']);
          reportData.daily_trend.forEach(item => {
            pushRow([
              formatDate(item.date),
              formatCurrency(item.sales || 0),
              formatCurrency(item.expenses || 0),
              formatCurrency(item.net_profit || 0)
            ]);
          });
        }
        break;
      }
      case 'missed_attendance': {
        pushSectionHeader('Missed Attendance Report');
        pushRow(['Date', 'Worker Name', 'Email', 'Status']);
        (Array.isArray(reportData) ? reportData : []).forEach(record => {
          pushRow([formatDate(record.date), record.name || '', record.email || '', 'Absent']);
        });
        break;
      }
      default:
        break;
    }

    const csvContent = lines.join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', `${reportType}_report_${dateRange.startDate}_to_${dateRange.endDate}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    handleSuccess(`${reportType} report exported successfully`);
  };

  const renderSalesReport = () => {
    if (!reportData || reportData.length === 0) return null;

    // Calculate totals from the actual data structure
    const totalSales = reportData.reduce((sum, item) => sum + parseFloat(item.total_sales || 0), 0);
    const totalTransactions = reportData.reduce((sum, item) => sum + parseInt(item.transaction_count || 0), 0);
    const averageSale = totalTransactions > 0 ? totalSales / totalTransactions : 0;

    return (
      <div className="space-y-6">
        {/* Summary Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">Total Sales</div>
            <div className="text-3xl font-bold text-green-600">{formatCurrency(totalSales)}</div>
          </div>
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">Total Transactions</div>
            <div className="text-3xl font-bold text-[#1f1f1f]">{totalTransactions}</div>
          </div>
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">Average Sale</div>
            <div className="text-3xl font-bold text-[#1f1f1f]">{formatCurrency(averageSale)}</div>
          </div>
        </div>

        {/* Data Table */}
        <div className="bg-white rounded-lg shadow overflow-hidden">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Date
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Total Sales
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Transactions
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Average Sale
                  </th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {reportData.map((item, index) => {
                  // Calculate average sale for each row
                  const rowAverage = item.transaction_count > 0 ? item.total_sales / item.transaction_count : 0;
                  
                  return (
                    <tr key={index} className="hover:bg-gray-50">
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                        {formatDate(item.period || item.date)}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-green-600">
                        {formatCurrency(item.total_sales)}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                        {item.transaction_count}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                        {formatCurrency(rowAverage)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  };

  const renderInventoryReport = () => {
    if (!reportData) return null;

    // Handle backend response structure
    const products = reportData.products || [];
    const lowStockItems = reportData.low_stock_items || 0;
    const outOfStockItems = reportData.out_of_stock_items || 0;
    const totalValue = reportData.total_value || 0;

    return (
      <div className="space-y-6">
        {/* Summary Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">Total Inventory Value</div>
            <div className="text-3xl font-bold text-green-600">{formatCurrency(totalValue)}</div>
          </div>
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">Low Stock Items</div>
            <div className="text-3xl font-bold text-yellow-600">{lowStockItems}</div>
          </div>
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">Out of Stock Items</div>
            <div className="text-3xl font-bold text-red-600">{outOfStockItems}</div>
          </div>
        </div>

        {/* Data Table */}
        <div className="bg-white rounded-lg shadow overflow-hidden">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Product Name
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Current Stock
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Status
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Value
                  </th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {products.map((item, index) => (
                  <tr key={index} className="hover:bg-gray-50">
                    <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900">
                      {item.name}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                      {item.stock_level}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <span className={`inline-flex px-2 py-1 text-xs font-semibold rounded-full ${
                        item.stock_status === 'in_stock' ? 'bg-green-100 text-green-800' :
                        item.stock_status === 'low_stock' ? 'bg-yellow-100 text-yellow-800' :
                        'bg-red-100 text-red-800'
                      }`}>
                        {item.stock_status.replace('_', ' ').toUpperCase()}
                      </span>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                      {formatCurrency((parseFloat(item.price || 0) * parseInt(item.stock_level || 0)))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  };

  const renderBookingsReport = () => {
    if (!reportData) return null;

    // Handle backend response structure
    const totalBookings = reportData.total_bookings || 0;
    const totalRevenue = reportData.total_revenue || 0;
    const scheduledBookings = reportData.scheduled_bookings || 0;
    const pendingBookings = reportData.pending_confirmation_bookings || 0;
    const cancelledBookings = reportData.cancelled_bookings || 0;
    const completedBookings = reportData.completed_bookings || 0;

    return (
      <div className="space-y-6">
        {/* Summary Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">Total Bookings</div>
            <div className="text-3xl font-bold text-[#1f1f1f]">{totalBookings}</div>
          </div>
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">Total Revenue</div>
            <div className="text-3xl font-bold text-green-600">{formatCurrency(totalRevenue)}</div>
          </div>
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">Completed Bookings</div>
            <div className="text-3xl font-bold text-[#1f1f1f]">{completedBookings}</div>
          </div>
        </div>

        {/* Booking Status Breakdown */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">Scheduled</div>
            <div className="text-2xl font-bold text-[#1f1f1f]">{scheduledBookings}</div>
          </div>
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">Pending Confirmation</div>
            <div className="text-2xl font-bold text-yellow-600">{pendingBookings}</div>
          </div>
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">Cancelled</div>
            <div className="text-2xl font-bold text-red-600">{cancelledBookings}</div>
          </div>
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">Completed</div>
            <div className="text-2xl font-bold text-green-600">{completedBookings}</div>
          </div>
        </div>

        {/* Bookings by Service */}
        {reportData.bookings_by_service && Object.keys(reportData.bookings_by_service).length > 0 && (
          <div className="bg-white rounded-lg shadow overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-200">
              <h3 className="text-lg font-medium text-gray-900">Bookings by Service</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-200">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Service Name
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Total Bookings
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Revenue
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-gray-200">
                  {Object.entries(reportData.bookings_by_service).map(([serviceName, data], index) => (
                    <tr key={index} className="hover:bg-gray-50">
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900">
                        {serviceName}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                        {data.count}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-green-600">
                        {formatCurrency(data.revenue)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderCouponsReport = () => {
    if (!reportData) return null;

    // Handle backend response structure
    const coupons = reportData.coupons || [];
    const totalUsage = reportData.total_actual_usage ?? reportData.total_usage ?? 0;
    const activeCoupons = reportData.active_coupons || 0;
    const totalCoupons = reportData.total_coupons || 0;
    const expiredCoupons = reportData.expired_coupons || 0;

    return (
      <div className="space-y-6">
        {/* Summary Cards */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">Total Coupons</div>
            <div className="text-3xl font-bold text-[#1f1f1f]">{totalCoupons}</div>
          </div>
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">Active Coupons</div>
            <div className="text-3xl font-bold text-green-600">{activeCoupons}</div>
          </div>
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">Expired Coupons</div>
            <div className="text-3xl font-bold text-red-600">{expiredCoupons}</div>
          </div>
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">Total Usage</div>
            <div className="text-3xl font-bold text-[#1f1f1f]">{totalUsage}</div>
          </div>
        </div>

        {/* Data Table */}
        <div className="bg-white rounded-lg shadow overflow-hidden">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Coupon Code
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Discount
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Usage Count
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Usage Rate
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Status
                  </th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {coupons.map((item, index) => (
                  <tr key={index} className="hover:bg-gray-50">
                    <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900">
                      {item.code}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                      {item.discount_type === 'percentage'
                        ? `${item.discount_value || 0}%`
                        : formatCurrency(item.discount_value || 0)}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                      {item.actual_usage_count ?? item.used_count ?? 0}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                      {item.usage_rate === 'Unlimited' ? 'Unlimited' : `${String(item.usage_rate ?? 0).replace(/%$/, '')}%`}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <span className={`inline-flex px-2 py-1 text-xs font-semibold rounded-full ${
                        item.status === 'active' ? 'bg-green-100 text-green-800' :
                        item.status === 'expired' ? 'bg-red-100 text-red-800' :
                        item.status === 'exhausted' ? 'bg-yellow-100 text-yellow-800' :
                        'bg-gray-100 text-gray-800'
                      }`}>
                        {(item.status || 'unknown').toUpperCase()}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  };

  const renderMissedAttendanceReport = () => {
    if (!reportData || !Array.isArray(reportData) || reportData.length === 0) return <div className="p-6 text-center text-gray-500">No missed attendance records found</div>;

    return (
      <div className="bg-white rounded-lg shadow overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Date</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Worker Name</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Email</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Status</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {reportData.map((record, idx) => (
                <tr key={idx}>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">{formatDate(record.date)}</td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">{record.name}</td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{record.email}</td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <span className="px-2 inline-flex text-xs leading-5 font-semibold rounded-full bg-red-100 text-red-800">
                      Absent
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  const renderExpensesReport = () => {
    if (!reportData) return null;
    const totalExpenses = reportData.total_expenses || 0;
    const expenseCount = reportData.expense_count || 0;
    const byCategory = reportData.by_category || [];
    const groupedData = reportData.grouped_data || [];

    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">Total Expenses</div>
            <div className="text-3xl font-bold text-red-600">{formatCurrency(totalExpenses)}</div>
          </div>
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">Expense Count</div>
            <div className="text-3xl font-bold text-[#1f1f1f]">{expenseCount}</div>
          </div>
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">Average Expense</div>
            <div className="text-3xl font-bold text-[#1f1f1f]">{formatCurrency(expenseCount > 0 ? totalExpenses / expenseCount : 0)}</div>
          </div>
        </div>

        {byCategory.length > 0 && (
          <div className="bg-white rounded-lg shadow overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-200">
              <h3 className="text-lg font-medium text-gray-900">Expenses by Category</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-200">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Category</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Total</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Count</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">% of Total</th>
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-gray-200">
                  {byCategory.map((item, index) => (
                    <tr key={index} className="hover:bg-gray-50">
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900 capitalize">{item.category?.replace('_', ' ')}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-red-600">{formatCurrency(item.total)}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">{item.count}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{totalExpenses > 0 ? ((parseFloat(item.total) / totalExpenses) * 100).toFixed(1) : 0}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {groupedData.length > 0 && (
          <div className="bg-white rounded-lg shadow overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-200">
              <h3 className="text-lg font-medium text-gray-900">{groupBy.charAt(0).toUpperCase() + groupBy.slice(1)} Expense Trend</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-200">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Date</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Total</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Count</th>
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-gray-200">
                  {groupedData.map((item, index) => (
                    <tr key={index} className="hover:bg-gray-50">
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">{formatDate(item.period)}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-red-600">{formatCurrency(item.total_expenses)}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">{item.expense_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderProfitReport = () => {
    if (!reportData) return null;
    const summary = reportData.summary || {};
    const expenseByCategory = reportData.expense_by_category || [];
    const dailyTrend = reportData.daily_trend || [];

    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">Total Revenue</div>
            <div className="text-3xl font-bold text-green-600">{formatCurrency(summary.total_revenue)}</div>
            <div className="text-xs text-gray-400 mt-1">POS: {formatCurrency(summary.total_pos_sales)} | Bookings: {formatCurrency(summary.total_booking_sales)}</div>
          </div>
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">Total Expenses</div>
            <div className="text-3xl font-bold text-red-600">{formatCurrency(summary.total_expenses)}</div>
          </div>
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">Net Profit</div>
            <div className={`text-3xl font-bold ${(summary.net_profit || 0) >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>{formatCurrency(summary.net_profit)}</div>
            <div className="text-xs text-gray-400 mt-1">Margin: {summary.profit_margin}%</div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">POS Transactions</div>
            <div className="text-2xl font-bold text-[#1f1f1f]">{summary.transaction_count || 0}</div>
          </div>
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">Completed Bookings</div>
            <div className="text-2xl font-bold text-[#1f1f1f]">{summary.booking_count || 0}</div>
          </div>
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">Expense Records</div>
            <div className="text-2xl font-bold text-red-600">{summary.expense_count || 0}</div>
          </div>
          <div className="bg-white rounded-lg shadow p-6">
            <div className="text-sm font-medium text-gray-500">Profit Margin</div>
            <div className={`text-2xl font-bold ${(summary.net_profit || 0) >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>{summary.profit_margin || 0}%</div>
          </div>
        </div>

        {expenseByCategory.length > 0 && (
          <div className="bg-white rounded-lg shadow overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-200">
              <h3 className="text-lg font-medium text-gray-900">Expense Breakdown by Category</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-200">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Category</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Total</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Count</th>
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-gray-200">
                  {expenseByCategory.map((item, index) => (
                    <tr key={index} className="hover:bg-gray-50">
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900 capitalize">{item.category?.replace('_', ' ')}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-red-600">{formatCurrency(item.total)}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">{item.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {dailyTrend.length > 0 && (
          <div className="bg-white rounded-lg shadow overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-200">
              <h3 className="text-lg font-medium text-gray-900">Daily Profit Trend</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-200">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Date</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Sales</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Expenses</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Net Profit</th>
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-gray-200">
                  {dailyTrend.map((item, index) => (
                    <tr key={index} className="hover:bg-gray-50">
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">{formatDate(item.date)}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-green-600">{formatCurrency(item.sales)}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-red-600">{formatCurrency(item.expenses)}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-bold">
                        <span className={parseFloat(item.net_profit) >= 0 ? 'text-emerald-600' : 'text-rose-600'}>{formatCurrency(item.net_profit)}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderReport = () => {
    switch (reportType) {
      case 'sales':
        return renderSalesReport();
      case 'inventory':
        return renderInventoryReport();
      case 'bookings':
        return renderBookingsReport();
      case 'coupons':
        return renderCouponsReport();
      case 'expenses':
        return renderExpensesReport();
      case 'profit':
        return renderProfitReport();
      case 'missed_attendance':
        return renderMissedAttendanceReport();
      default:
        return null;
    }
  };

  const handleExportCustomers = async () => {
    try {
      // Use direct fetch/axios to handle blob response properly since apiGet wrapper might expect JSON
      const token = localStorage.getItem('token'); // Assuming token is stored in localStorage
      const response = await fetch(`${API_BASE_URL}/admin/export-customers`, {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      
      if (!response.ok) throw new Error('Failed to export customers');
      
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `customer_contact_list_${getLagosNowParts().dateStr}.csv`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      handleSuccess('Customer list exported successfully');
    } catch (error) {
      handleError(error, 'Failed to export customer list');
    }
  };

  return (
    <div className="p-4 sm:p-6">
      <div className="flex flex-wrap justify-between items-center gap-3 mb-6">
        <h1 className="text-3xl font-bold text-gray-900">Reports & Analytics</h1>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={handleExportCustomers}
            className="bg-[#1f1f1f] hover:bg-black text-white px-4 py-2 rounded-md font-medium transition-colors flex items-center"
            title="Export all customer names, emails, and phones for newsletter"
          >
            <svg className="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" />
            </svg>
            Export Customers
          </button>
          <button
            onClick={exportToCSV}
            disabled={!hasDataForReport(reportData, reportType)}
            className="bg-green-600 hover:bg-green-700 disabled:bg-gray-400 text-white px-4 py-2 rounded-md font-medium transition-colors"
            aria-label="Export report data to CSV file"
          >
            Export Report CSV
          </button>
        </div>
      </div>

      {/* Controls */}
      <div className="bg-white rounded-lg shadow p-6 mb-6" role="region" aria-label="Report configuration controls">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div>
            <label htmlFor="report-type" className="block text-sm font-medium text-gray-700 mb-2">
              Report Type
            </label>
            <select
              id="report-type"
              value={reportType}
              onChange={(e) => setReportType(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1f1f1f]"
              aria-describedby="report-type-help"
            >
              <option value="sales">Sales Report</option>
              <option value="inventory">Inventory Report</option>
              <option value="bookings">Bookings Report</option>
              <option value="coupons">Coupons Report</option>
              <option value="expenses">Expense Report</option>
              <option value="profit">Profit Report</option>
              <option value="missed_attendance">Missed Attendance</option>
            </select>
            <span id="report-type-help" className="sr-only">Select the type of report to generate</span>
          </div>

          {(reportType === 'sales' || reportType === 'expenses') && (
            <div>
              <label htmlFor="group-by" className="block text-sm font-medium text-gray-700 mb-2">
                Group By
              </label>
              <select
                id="group-by"
                value={groupBy}
                onChange={(e) => setGroupBy(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1f1f1f]"
                aria-describedby="group-by-help"
              >
                <option value="daily">Daily</option>
                <option value="monthly">Monthly</option>
                <option value="yearly">Yearly</option>
              </select>
              <span id="group-by-help" className="sr-only">Select how to group the report data</span>
            </div>
          )}

          <div>
            <label htmlFor="start-date" className="block text-sm font-medium text-gray-700 mb-2">
              Start Date
            </label>
            <input
              id="start-date"
              type="date"
              value={dateRange.startDate}
              onChange={(e) => setDateRange(prev => ({ ...prev, startDate: e.target.value }))}
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1f1f1f]"
              aria-describedby="start-date-help"
            />
            <span id="start-date-help" className="sr-only">Select the start date for the report</span>
          </div>

          <div>
            <label htmlFor="end-date" className="block text-sm font-medium text-gray-700 mb-2">
              End Date
            </label>
            <input
              id="end-date"
              type="date"
              value={dateRange.endDate}
              onChange={(e) => setDateRange(prev => ({ ...prev, endDate: e.target.value }))}
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1f1f1f]"
              aria-describedby="end-date-help"
            />
            <span id="end-date-help" className="sr-only">Select the end date for the report</span>
          </div>
        </div>
      </div>

      {/* Report Content */}
      {loading ? (
        <div className="flex justify-center items-center h-64" role="status" aria-label="Loading report data">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-[#1f1f1f]"></div>
          <span className="sr-only">Loading report data...</span>
        </div>
      ) : (
        hasDataForReport(reportData, reportType) ? (
          <div role="region" aria-label={`${reportType} report results`}>
            {renderReport()}
          </div>
        ) : (
          <div className="bg-white rounded-lg shadow p-12 text-center" role="status" aria-label="No report data available">
            <svg className="mx-auto h-12 w-12 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
            </svg>
            <h3 className="mt-2 text-sm font-medium text-gray-900">No data available</h3>
            <p className="mt-1 text-sm text-gray-500">
              No data found for the selected date range and report type.
            </p>
          </div>
        )
      )}
    </div>
  );
};

export default Reports;