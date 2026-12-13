import express from 'express';
import { query } from '../config/db.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { successResponse, errorResponse } from '../utils/apiResponse.js';
import { BOOKING_OPTION_JOIN, BOOKING_SERVICE_LABEL } from '../utils/serviceOptions.js';
import { getLagosDateStr } from '../utils/lagosTime.js';

const router = express.Router();

const toLagosPeriodKey = (val, period = 'daily') => {
  let dateStr;
  if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val)) {
    dateStr = val.slice(0, 10);
  } else {
    dateStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date(val));
  }
  if (period === 'monthly') return dateStr.slice(0, 7);
  if (period === 'yearly') return dateStr.slice(0, 4);
  return dateStr;
};

// Sales report
router.get('/sales', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  try {
    const { start_date, end_date, period = 'daily' } = req.query;
    
    let sql = `
      SELECT 
        t.id,
        t.total_amount,
        COALESCE(t.voucher_amount, 0) AS voucher_amount,
        t.created_at,
        tii.quantity,
        tii.unit_price,
        tii.total_price,
        tii.size,
        p.name as product_name,
        p.category as product_category
      FROM pos_transactions t
      LEFT JOIN pos_transaction_items tii ON t.id = tii.transaction_id
      LEFT JOIN products p ON tii.product_id = p.id
      WHERE t.status = 'completed'
        AND t.payment_status = 'completed'
    `;
    
    const params = [];
    let paramCount = 0;
    
    if (start_date) {
      paramCount++;
      sql += ` AND (t.created_at AT TIME ZONE 'Africa/Lagos')::date >= $${paramCount}::date`;
      params.push(start_date);
    }
    
    if (end_date) {
      paramCount++;
      sql += ` AND (t.created_at AT TIME ZONE 'Africa/Lagos')::date <= $${paramCount}::date`;
      params.push(end_date);
    }
    
    sql += ` ORDER BY t.created_at DESC`;
    
    const result = await query(sql, params);
    const data = result.rows;
    
    // Group by period (deduplicate transactions joined against multiple items)
    const seenTransactions = new Set();
    const groupedData = data.reduce((acc, transaction) => {
      const key = toLagosPeriodKey(transaction.created_at, period);
      
      if (!acc[key]) {
        acc[key] = {
          period: key,
          total_sales: 0,
          transaction_count: 0,
          items_sold: 0
        };
      }
      
      if (!seenTransactions.has(transaction.id)) {
        seenTransactions.add(transaction.id);
        acc[key].total_sales += parseFloat(transaction.total_amount || 0) + parseFloat(transaction.voucher_amount || 0);
        acc[key].transaction_count += 1;
      }
      acc[key].items_sold += parseInt(transaction.quantity || 0);
      
      // Optional: Track size breakdown in metadata if needed
      if (transaction.size) {
         if (!acc[key].size_breakdown) acc[key].size_breakdown = {};
         if (!acc[key].size_breakdown[transaction.size]) acc[key].size_breakdown[transaction.size] = 0;
         acc[key].size_breakdown[transaction.size] += parseInt(transaction.quantity || 0);
      }

      return acc;
    }, {});
    
    res.json(successResponse(Object.values(groupedData), 'Sales report generated successfully'));
  } catch (error) {
    console.error('Sales report error:', error);
    res.status(400).json(errorResponse(error.message, 'SALES_REPORT_ERROR', 400));
  }
});

// Inventory report
router.get('/inventory', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  try {
    const result = await query('SELECT * FROM products WHERE is_active = true ORDER BY name');
    const data = result.rows;
    
    const report = {
      total_products: data.length,
      low_stock_items: data.filter(p => p.stock_level < 5).length,
      out_of_stock_items: data.filter(p => p.stock_level === 0).length,
      total_value: data.reduce((sum, p) => sum + (parseFloat(p.price || 0) * parseInt(p.stock_level || 0)), 0),
      products: data.map(p => ({
        ...p,
        stock_status: p.stock_level === 0 ? 'out_of_stock' : 
                     p.stock_level < 5 ? 'low_stock' : 'in_stock'
      }))
    };
    
    res.json(successResponse(report, 'Inventory report generated successfully'));
  } catch (error) {
    console.error('Inventory report error:', error);
    res.status(400).json(errorResponse(error.message, 'INVENTORY_REPORT_ERROR', 400));
  }
});

// Booking report
router.get('/bookings', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  try {
    const { start_date, end_date } = req.query;
    
    let sql = `
      SELECT 
        b.*,
        (svc.service_names)[1] AS service_name,
        svc.service_names AS service_names,
        COALESCE(svc.service_price, 0) AS service_price,
        u.name as user_name,
        u.email as user_email
      FROM bookings b
      LEFT JOIN LATERAL (
        SELECT 
          array_agg(${BOOKING_SERVICE_LABEL} ORDER BY ${BOOKING_SERVICE_LABEL}) AS service_names,
          SUM(bs.total_price) AS service_price
        FROM booking_services bs
        JOIN services s ON bs.service_id = s.id
        ${BOOKING_OPTION_JOIN}
        WHERE bs.booking_id = b.id
      ) svc ON true
      LEFT JOIN users u ON b.worker_id = u.id
      WHERE 1=1
    `;
    
    const params = [];
    let paramCount = 0;
    
    if (start_date) {
      paramCount++;
      sql += ` AND (b.scheduled_time AT TIME ZONE 'Africa/Lagos')::date >= $${paramCount}::date`;
      params.push(start_date);
    }
    
    if (end_date) {
      paramCount++;
      sql += ` AND (b.scheduled_time AT TIME ZONE 'Africa/Lagos')::date <= $${paramCount}::date`;
      params.push(end_date);
    }
    
    sql += ` ORDER BY b.scheduled_time DESC`;
    
    const result = await query(sql, params);
    const data = result.rows;
    
    const report = {
      total_bookings: data.length,
      scheduled_bookings: data.filter(b => b.status === 'scheduled').length,
      pending_confirmation_bookings: data.filter(b => b.status === 'pending_confirmation').length,
      cancelled_bookings: data.filter(b => b.status === 'cancelled').length,
      completed_bookings: data.filter(b => b.status === 'completed').length,
      total_revenue: data
        .filter(b => b.status === 'completed')
        .reduce((sum, b) => sum + parseFloat(b.service_price || 0), 0),
      bookings_by_service: data.reduce((acc, booking) => {
        const serviceNames = Array.isArray(booking.service_names)
          ? booking.service_names
          : (booking.service_name ? [booking.service_name] : []);
        const names = serviceNames.length > 0 ? serviceNames : ['Unknown Service'];
        names.forEach(serviceName => {
          if (!acc[serviceName]) {
            acc[serviceName] = { count: 0, revenue: 0 };
          }
          acc[serviceName].count += 1;
          if (booking.status === 'completed') {
            // Split revenue evenly across services if multiple exist
            const share = parseFloat(booking.service_price || 0) / names.length;
            acc[serviceName].revenue += share;
          }
        });
        return acc;
      }, {})
    };
    
    res.json(successResponse(report, 'Booking report generated successfully'));
  } catch (error) {
    console.error('Booking report error:', error);
    res.status(400).json(errorResponse(error.message, 'BOOKING_REPORT_ERROR', 400));
  }
});

// Coupon usage report
router.get('/coupons', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  try {
    const { start_date, end_date } = req.query;
    
    // Get all coupons with usage statistics
    const couponsResult = await query('SELECT * FROM coupons ORDER BY created_at DESC');
    const coupons = couponsResult.rows;
    
    // Get detailed usage data from coupon_usage table
    let usageQuery = `
      SELECT 
        cu.coupon_id,
        COUNT(cu.id) as actual_usage_count,
        SUM(cu.discount_amount) as total_discount_given,
        COUNT(DISTINCT cu.customer_email) as unique_customers
      FROM coupon_usage cu
      WHERE 1=1
    `;
    
    const usageParams = [];
    let paramIndex = 1;
    
    if (start_date) {
      usageQuery += ` AND (cu.used_at AT TIME ZONE 'Africa/Lagos')::date >= $${paramIndex}::date`;
      usageParams.push(start_date);
      paramIndex++;
    }
    
    if (end_date) {
      usageQuery += ` AND (cu.used_at AT TIME ZONE 'Africa/Lagos')::date <= $${paramIndex}::date`;
      usageParams.push(end_date);
    }
    
    usageQuery += ` GROUP BY cu.coupon_id`;
    
    const usageResult = await query(usageQuery, usageParams);
    const usageData = usageResult.rows.reduce((acc, row) => {
      acc[row.coupon_id] = row;
      return acc;
    }, {});
    
    const report = {
      total_coupons: coupons.length,
      active_coupons: coupons.filter(c => c.is_active).length,
      expired_coupons: coupons.filter(c => c.valid_until && new Date(c.valid_until) < new Date()).length,
      total_usage: coupons.reduce((sum, c) => sum + c.used_count, 0),
      total_actual_usage: Object.values(usageData).reduce((sum, data) => sum + parseInt(data.actual_usage_count || 0), 0),
      total_discount_given: Object.values(usageData).reduce((sum, data) => sum + parseFloat(data.total_discount_given || 0), 0),
      unique_customers_reached: Object.values(usageData).reduce((sum, data) => sum + parseInt(data.unique_customers || 0), 0),
      coupons: coupons.map(c => {
        const usage = usageData[c.id] || { actual_usage_count: 0, total_discount_given: 0, unique_customers: 0 };
        return {
          ...c,
          usage_rate: c.usage_limit ? (c.used_count / c.usage_limit * 100).toFixed(2) : 'Unlimited',
          actual_usage_count: parseInt(usage.actual_usage_count),
          total_discount_given: parseFloat(usage.total_discount_given),
          unique_customers: parseInt(usage.unique_customers),
          status: !c.is_active ? 'inactive' :
                  (c.valid_until && new Date(c.valid_until) < new Date()) ? 'expired' :
                  c.usage_limit && c.used_count >= c.usage_limit ? 'exhausted' : 'active'
        };
      })
    };
    
    res.json(successResponse(report, 'Coupon usage report generated successfully'));
  } catch (error) {
    console.error('Coupon report error:', error);
    res.status(400).json(errorResponse(error.message, 'COUPON_REPORT_ERROR', 400));
  }
});

// Missed Attendance Report
router.get('/missed-attendance', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  try {
    const { start_date, end_date } = req.query;
    
    let sql = `
      SELECT 
        u.id, 
        u.name, 
        u.email, 
        u.role,
        CASE WHEN a.date IS NOT NULL THEN a.date ELSE CURRENT_DATE END as date,
        u.current_status
      FROM users u
      LEFT JOIN attendance a ON u.id = a.worker_id
      WHERE u.role IN ('staff', 'manager')
      AND u.is_active = true
      AND (u.current_status = 'absent' OR a.id IS NULL)
    `;
    
    // If filtering by date, we might need a more complex query to find gaps
    // For simplicity, let's just return users currently marked 'absent' OR those who have no attendance record for the specific range
    // Actually, the requirement "see who missed attendance" usually implies a list of people who *should* have been there but weren't.
    // Given our 'absent' status logic, we can query users with 'absent' status.
    // Or we can query the attendance table for gaps if we had a schedule table.
    // Since we don't have a schedule table, we'll rely on the 'absent' status set by the system or manual checks.
    
    // Better approach:
    // 1. Get all active staff/managers
    // 2. Check their attendance for the date range
    // 3. If no check-in record for a day (and it's a workday?), list them.
    // For now, let's list those currently marked as 'absent' and those who have NO attendance record for today (if querying for today).
    
    const params = [];
    
    if (start_date && end_date) {
        // If historical data is needed, we'd need to generate a series of dates and cross join with users, then left join attendance
        // This is complex in standard SQL without generate_series permissions or helper functions sometimes.
        // Let's stick to a simpler version: List all users who are currently 'absent' or have 'absent' status in history if we tracked it (we don't track status history, only current).
        // BUT we do have the attendance table. If someone is absent, they might NOT be in the attendance table at all for that day.
        
        // Let's query: For the given date range, which users have NO attendance record?
        // We can generate dates in JS or SQL.
        
        sql = `
            SELECT 
                u.id, 
                u.name, 
                u.email,
                d.date::date as date
            FROM users u
            CROSS JOIN generate_series(
              $1::date,
              LEAST($2::date, (NOW() AT TIME ZONE 'Africa/Lagos')::date),
              '1 day'::interval
            ) d(date)
            WHERE u.role IN ('staff', 'manager') 
            AND u.is_active = true
            AND EXTRACT(DOW FROM d.date) != 2
            AND d.date::date >= (u.created_at AT TIME ZONE 'Africa/Lagos')::date
            AND NOT EXISTS (
                SELECT 1 FROM time_off_requests tor
                WHERE tor.worker_id = u.id
                AND tor.status = 'approved'
                AND d.date::date BETWEEN tor.start_date AND tor.end_date
            )
            AND NOT EXISTS (
                SELECT 1 FROM attendance a 
                WHERE a.worker_id = u.id 
                AND a.date = d.date::date
            )
            ORDER BY d.date DESC, u.name
        `;
        params.push(start_date, end_date);
    } else {
        // Default to today/current status if no range
        sql = `
            SELECT id, name, email, current_status, (NOW() AT TIME ZONE 'Africa/Lagos')::date as date
            FROM users 
            WHERE role IN ('staff', 'manager') 
            AND is_active = true 
            AND current_status = 'absent'
        `;
    }

    const result = await query(sql, params);
    res.json(successResponse(result.rows, 'Missed attendance report generated successfully'));
  } catch (error) {
    console.error('Missed attendance report error:', error);
    res.status(400).json(errorResponse(error.message, 'MISSED_ATTENDANCE_REPORT_ERROR', 400));
  }
});

// Worker service performance report
router.get('/worker-performance', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  try {
    const { start_date, end_date, worker_id } = req.query;
    
    const params = [];
    let paramCount = 0;
    let bookingDateFilter = '';

    if (start_date) {
      paramCount++;
      bookingDateFilter += ` AND (b.scheduled_time AT TIME ZONE 'Africa/Lagos')::date >= $${paramCount}::date`;
      params.push(start_date);
    }
    if (end_date) {
      paramCount++;
      bookingDateFilter += ` AND (b.scheduled_time AT TIME ZONE 'Africa/Lagos')::date <= $${paramCount}::date`;
      params.push(end_date);
    }

    let workerFilter = '';
    if (worker_id) {
      paramCount++;
      workerFilter = ` AND u.id = $${paramCount}`;
      params.push(worker_id);
    }

    // Aggregate per worker across both booking_workers and bookings.worker_id (1 row per worker)
    const sql = `
      WITH worker_bookings AS (
        SELECT DISTINCT u.id AS worker_id, b.id AS booking_id, b.status
        FROM users u
        LEFT JOIN booking_workers bw ON bw.worker_id = u.id AND bw.status != 'cancelled'
        LEFT JOIN bookings b ON (b.id = bw.booking_id OR b.worker_id = u.id) ${bookingDateFilter}
        WHERE u.role IN ('staff', 'manager') AND u.is_active = true ${workerFilter}
      )
      SELECT
        u.id as worker_id,
        u.name as worker_name,
        u.email as worker_email,
        COUNT(bs.id) FILTER (WHERE wb.status = 'completed') as total_services_performed,
        COUNT(DISTINCT wb.booking_id) FILTER (WHERE wb.status = 'completed') as completed_services,
        COUNT(DISTINCT wb.booking_id) FILTER (WHERE wb.status = 'scheduled') as scheduled_bookings,
        COALESCE(SUM(bs.total_price) FILTER (WHERE wb.status = 'completed'), 0) as total_service_revenue,
        COALESCE(AVG(bs.total_price) FILTER (WHERE wb.status = 'completed'), 0) as average_service_value,
        (
          SELECT s.name || COALESCE(' – ' || bs2.service_option_name, '')
          FROM worker_bookings wb2
          JOIN booking_services bs2 ON bs2.booking_id = wb2.booking_id
          JOIN services s ON s.id = bs2.service_id
          LEFT JOIN service_options so ON so.id = bs2.service_option_id
          WHERE wb2.worker_id = u.id AND wb2.status = 'completed'
          GROUP BY s.name || COALESCE(' – ' || bs2.service_option_name, '')
          ORDER BY COUNT(*) DESC
          LIMIT 1
        ) as most_performed_service
      FROM users u
      LEFT JOIN worker_bookings wb ON wb.worker_id = u.id
      LEFT JOIN booking_services bs ON bs.booking_id = wb.booking_id
      WHERE u.role IN ('staff', 'manager') AND u.is_active = true ${workerFilter}
      GROUP BY u.id, u.name, u.email
      ORDER BY total_service_revenue DESC
    `;

    const result = await query(sql, params);
    
    res.json(successResponse(result.rows, 'Worker performance report generated successfully'));
  } catch (error) {
    console.error('Worker performance report error:', error);
    res.status(400).json(errorResponse(error.message, 'WORKER_PERFORMANCE_REPORT_ERROR', 400));
  }
});

// Customer report (NEW)
router.get('/customers', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  try {
    const { start_date, end_date } = req.query;
    
    // Aggregate customer data from bookings and pos_transactions
    const params = [];
    let paramCount = 0;
    let dateFilter = '';

    if (start_date) {
      paramCount++;
      dateFilter += ` AND (created_at AT TIME ZONE 'Africa/Lagos')::date >= $${paramCount}::date`;
      params.push(start_date);
    }

    if (end_date) {
      paramCount++;
      dateFilter += ` AND (created_at AT TIME ZONE 'Africa/Lagos')::date <= $${paramCount}::date`;
      params.push(end_date);
    }

    const sql = `
      WITH all_tx AS (
        SELECT
          COALESCE(customer_email, customer_phone, customer_name) as customer_id,
          id, customer_name, customer_email, customer_phone, total_amount, created_at
        FROM (
          SELECT b.id, b.customer_name, b.customer_email, b.customer_phone, b.total_amount, b.created_at
          FROM bookings b
          WHERE b.status = 'completed'
            AND NOT EXISTS (
              SELECT 1 FROM pos_transactions pt
              WHERE pt.booking_id = b.id AND pt.status = 'completed' AND pt.payment_status = 'completed'
            )
          UNION ALL
          SELECT id, customer_name, customer_email, customer_phone, total_amount, created_at
          FROM pos_transactions
          WHERE status = 'completed' AND payment_status = 'completed'
        ) raw_tx
      ),
      customer_first_seen AS (
        SELECT customer_id, MIN((created_at AT TIME ZONE 'Africa/Lagos')::date) as first_seen_lagos
        FROM all_tx
        GROUP BY customer_id
      ),
      customer_stats AS (
        SELECT
          a.customer_id,
          MAX(a.customer_name) as customer_name,
          MAX(a.customer_email) as customer_email,
          MAX(a.customer_phone) as customer_phone,
          COUNT(DISTINCT a.id) as total_transactions,
          SUM(a.total_amount) as total_spent,
          cfs.first_seen_lagos as first_seen,
          MAX(a.created_at) as last_seen
        FROM all_tx a
        JOIN customer_first_seen cfs ON cfs.customer_id = a.customer_id
        WHERE 1=1 ${dateFilter}
        GROUP BY a.customer_id, cfs.first_seen_lagos
      )
      SELECT * FROM customer_stats ORDER BY total_spent DESC
    `;

    const result = await query(sql, params);
    const customers = result.rows;

    const report = {
      total_unique_customers: customers.length,
      new_customers: customers.filter(c => {
        if (!start_date) return true;
        const firstSeenDate = typeof c.first_seen === 'string'
          ? c.first_seen.slice(0, 10)
          : new Date(c.first_seen).toISOString().slice(0, 10);
        return firstSeenDate >= start_date;
      }).length,
      returning_customers: customers.filter(c => parseInt(c.total_transactions) > 1).length,
      average_spend_per_customer: customers.length > 0 
        ? (customers.reduce((sum, c) => sum + parseFloat(c.total_spent), 0) / customers.length) 
        : 0,
      top_customers: customers.slice(0, 10)
    };
    
    res.json(successResponse(report, 'Customer report generated successfully'));
  } catch (error) {
    console.error('Customer report error:', error);
    res.status(400).json(errorResponse(error.message, 'CUSTOMER_REPORT_ERROR', 400));
  }
});

// Expense report
router.get('/expenses', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  try {
    const { start_date, end_date, period = 'daily' } = req.query;
    
    let sql = `
      SELECT 
        e.id,
        e.date,
        e.amount,
        e.category,
        e.payment_method,
        e.supplier,
        e.description,
        u.name as recorded_by_name
      FROM expenses e
      LEFT JOIN users u ON e.recorded_by = u.id
      WHERE 1=1
    `;
    
    const params = [];
    let paramCount = 0;
    
    if (start_date) {
      paramCount++;
      sql += ` AND e.date >= $${paramCount}`;
      params.push(start_date);
    }
    
    if (end_date) {
      paramCount++;
      sql += ` AND e.date <= $${paramCount}`;
      params.push(end_date);
    }
    
    sql += ` ORDER BY e.date DESC`;
    
    const result = await query(sql, params);
    const data = result.rows;
    
    // Group by period
    const groupedData = data.reduce((acc, expense) => {
      const key = toLagosPeriodKey(expense.date, period);
      
      if (!acc[key]) {
        acc[key] = {
          period: key,
          total_expenses: 0,
          expense_count: 0
        };
      }
      
      acc[key].total_expenses += parseFloat(expense.amount || 0);
      acc[key].expense_count += 1;
      
      return acc;
    }, {});
    
    // Category breakdown
    const byCategory = data.reduce((acc, expense) => {
      if (!acc[expense.category]) {
        acc[expense.category] = { total: 0, count: 0 };
      }
      acc[expense.category].total += parseFloat(expense.amount || 0);
      acc[expense.category].count += 1;
      return acc;
    }, {});
    
    const totalExpenses = data.reduce((sum, e) => sum + parseFloat(e.amount || 0), 0);
    
    res.json(successResponse({
      total_expenses: totalExpenses,
      expense_count: data.length,
      by_category: Object.entries(byCategory).map(([category, d]) => ({
        category,
        total: d.total,
        count: d.count
      })).sort((a, b) => b.total - a.total),
      grouped_data: Object.values(groupedData),
      expenses: data.slice(0, 100)
    }, 'Expense report generated successfully'));
  } catch (error) {
    console.error('Expense report error:', error);
    res.status(400).json(errorResponse(error.message, 'EXPENSE_REPORT_ERROR', 400));
  }
});

// Profit report (sales - expenses)
router.get('/profit', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  try {
    const { start_date, end_date } = req.query;
    
    // Default to current Lagos month when no explicit date bounds are provided
    const todayLagos = getLagosDateStr();
    const startDate = start_date || `${todayLagos.slice(0, 7)}-01`;
    const endDate = end_date || todayLagos;
    
    // Get total sales from POS transactions (including voucher-funded portion)
    const salesSql = `
      SELECT COALESCE(SUM(total_amount + COALESCE(voucher_amount, 0)), 0) as total_sales,
             COALESCE(SUM(COALESCE(voucher_amount, 0)), 0) as voucher_redemptions,
             COUNT(*) as transaction_count
      FROM pos_transactions
      WHERE status = 'completed'
        AND payment_status = 'completed'
        AND (created_at AT TIME ZONE 'Africa/Lagos')::date >= $1::date
        AND (created_at AT TIME ZONE 'Africa/Lagos')::date <= $2::date
    `;
    const salesResult = await query(salesSql, [startDate, endDate]);
    const totalSales = parseFloat(salesResult.rows[0].total_sales);
    const transactionCount = parseInt(salesResult.rows[0].transaction_count);
    
    // Get total sales from completed bookings not already accounted for in POS
    const bookingSalesSql = `
      SELECT COALESCE(SUM(b.total_amount), 0) as total_booking_sales, COUNT(*) as booking_count
      FROM bookings b
      WHERE b.status = 'completed'
        AND (b.scheduled_time AT TIME ZONE 'Africa/Lagos')::date >= $1::date
        AND (b.scheduled_time AT TIME ZONE 'Africa/Lagos')::date <= $2::date
        AND NOT EXISTS (
          SELECT 1 FROM pos_transactions pt
          WHERE pt.booking_id = b.id AND pt.status = 'completed' AND pt.payment_status = 'completed'
        )
    `;
    const bookingSalesResult = await query(bookingSalesSql, [startDate, endDate]);
    const totalBookingSales = parseFloat(bookingSalesResult.rows[0].total_booking_sales);
    const bookingCount = parseInt(bookingSalesResult.rows[0].booking_count);
    
    // Combined revenue
    const totalRevenue = totalSales + totalBookingSales;
    
    // Get total expenses
    const expenseResult = await query(
      `SELECT COALESCE(SUM(amount), 0) as total_expenses, COUNT(*) as expense_count
       FROM expenses
       WHERE date >= $1 AND date <= $2`,
      [startDate, endDate]
    );
    const totalExpenses = parseFloat(expenseResult.rows[0].total_expenses);
    const expenseCount = parseInt(expenseResult.rows[0].expense_count);
    
    // Net profit
    const netProfit = totalRevenue - totalExpenses;
    const profitMargin = totalRevenue > 0 ? (netProfit / totalRevenue * 100).toFixed(1) : 0;
    
    // Get expense breakdown by category
    const categoryResult = await query(
      `SELECT category, COALESCE(SUM(amount), 0) as total, COUNT(*) as count
       FROM expenses
       WHERE date >= $1 AND date <= $2
       GROUP BY category ORDER BY total DESC`,
      [startDate, endDate]
    );
    
    // Get daily profit trend (POS + completed non-POS bookings, Lagos calendar dates)
    const dailySql = `
      WITH combined_sales AS (
        SELECT (created_at AT TIME ZONE 'Africa/Lagos')::date as date,
               (total_amount + COALESCE(voucher_amount, 0)) as amount
        FROM pos_transactions
        WHERE status = 'completed'
          AND payment_status = 'completed'
          AND (created_at AT TIME ZONE 'Africa/Lagos')::date >= $1::date
          AND (created_at AT TIME ZONE 'Africa/Lagos')::date <= $2::date
        UNION ALL
        SELECT (b.scheduled_time AT TIME ZONE 'Africa/Lagos')::date as date,
               b.total_amount as amount
        FROM bookings b
        WHERE b.status = 'completed'
          AND (b.scheduled_time AT TIME ZONE 'Africa/Lagos')::date >= $1::date
          AND (b.scheduled_time AT TIME ZONE 'Africa/Lagos')::date <= $2::date
          AND NOT EXISTS (
            SELECT 1 FROM pos_transactions pt
            WHERE pt.booking_id = b.id AND pt.status = 'completed' AND pt.payment_status = 'completed'
          )
      ),
      daily_sales AS (
        SELECT date, COALESCE(SUM(amount), 0) as sales
        FROM combined_sales
        GROUP BY date
      ),
      daily_expenses AS (
        SELECT date, COALESCE(SUM(amount), 0) as expenses
        FROM expenses
        WHERE date >= $1 AND date <= $2
        GROUP BY date
      )
      SELECT 
        COALESCE(ds.date, de.date) as date,
        COALESCE(ds.sales, 0) as sales,
        COALESCE(de.expenses, 0) as expenses,
        COALESCE(ds.sales, 0) - COALESCE(de.expenses, 0) as net_profit
      FROM daily_sales ds
      FULL OUTER JOIN daily_expenses de ON ds.date = de.date
      ORDER BY date DESC
    `;
    const dailyResult = await query(dailySql, [startDate, endDate]);
    
    res.json(successResponse({
      summary: {
        total_revenue: totalRevenue,
        total_pos_sales: totalSales,
        total_booking_sales: totalBookingSales,
        total_expenses: totalExpenses,
        net_profit: netProfit,
        profit_margin: parseFloat(profitMargin),
        transaction_count: transactionCount,
        booking_count: bookingCount,
        expense_count: expenseCount
      },
      expense_by_category: categoryResult.rows,
      daily_trend: dailyResult.rows
    }, 'Profit report generated successfully'));
  } catch (error) {
    console.error('Profit report error:', error);
    res.status(400).json(errorResponse(error.message, 'PROFIT_REPORT_ERROR', 400));
  }
});

export default router;
