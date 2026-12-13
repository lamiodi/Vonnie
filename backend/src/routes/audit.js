import express from 'express';
import { query } from '../config/db.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { successResponse, errorResponse } from '../utils/apiResponse.js';

const router = express.Router();

// Get audit logs with filters
router.get('/', authenticate, authorize(['admin']), async (req, res) => {
  try {
    const { entity_type, entity_id, user_id, action, start_date, end_date, limit = 50, offset = 0 } = req.query;
    
    let sql = `
      SELECT al.*, u.name as user_name
      FROM audit_logs al
      LEFT JOIN users u ON al.user_id = u.id
      WHERE 1=1
    `;
    const params = [];
    let paramCount = 0;
    
    if (entity_type) {
      paramCount++;
      sql += ` AND al.entity_type = $${paramCount}`;
      params.push(entity_type);
    }
    
    if (entity_id) {
      paramCount++;
      sql += ` AND al.entity_id = $${paramCount}`;
      params.push(entity_id);
    }
    
    if (user_id) {
      paramCount++;
      sql += ` AND al.user_id = $${paramCount}`;
      params.push(user_id);
    }
    
    if (action) {
      const actions = String(action)
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean);
      if (actions.length === 1) {
        paramCount++;
        sql += ` AND al.action = $${paramCount}`;
        params.push(actions[0]);
      } else if (actions.length > 1) {
        paramCount++;
        sql += ` AND al.action = ANY($${paramCount})`;
        params.push(actions);
      }
    }
    
    if (start_date) {
      paramCount++;
      sql += ` AND (al.created_at AT TIME ZONE 'Africa/Lagos')::date >= $${paramCount}::date`;
      params.push(start_date);
    }
    
    if (end_date) {
      paramCount++;
      sql += ` AND (al.created_at AT TIME ZONE 'Africa/Lagos')::date <= $${paramCount}::date`;
      params.push(end_date);
    }
    
    sql += ` ORDER BY al.created_at DESC`;
    
    paramCount++;
    sql += ` LIMIT $${paramCount}`;
    params.push(parseInt(limit));
    
    paramCount++;
    sql += ` OFFSET $${paramCount}`;
    params.push(parseInt(offset));
    
    const result = await query(sql, params);
    
    res.json(successResponse({
      logs: result.rows,
      pagination: {
        limit: parseInt(limit),
        offset: parseInt(offset)
      }
    }, 'Audit logs retrieved successfully'));
  } catch (error) {
    console.error('Get audit logs error:', error);
    res.status(400).json(errorResponse(error.message, 'AUDIT_LOGS_ERROR', 400));
  }
});

// Get fraud alerts (suspicious activity)
router.get('/fraud-alerts', authenticate, authorize(['admin']), async (req, res) => {
  try {
    const alerts = [];
    
    // Check for duplicate payment references (excluding empty strings and cancelled/failed attempts)
    const duplicateRefs = await query(`
      SELECT payment_reference, COUNT(*) as count
      FROM pos_transactions
      WHERE payment_reference IS NOT NULL
      AND TRIM(payment_reference) != ''
      AND status != 'cancelled'
      AND payment_status != 'failed'
      AND (created_at AT TIME ZONE 'Africa/Lagos')::date >= (NOW() AT TIME ZONE 'Africa/Lagos')::date - INTERVAL '30 days'
      GROUP BY payment_reference
      HAVING COUNT(*) > 1
    `);
    
    if (duplicateRefs.rows.length > 0) {
      alerts.push({
        type: 'duplicate_payment_reference',
        severity: 'high',
        message: `${duplicateRefs.rows.length} duplicate payment reference(s) detected`,
        data: duplicateRefs.rows
      });
    }
    
    // Check for high-value cash expenses without receipt
    const highCashExpenses = await query(`
      SELECT e.*, u.name as recorded_by_name
      FROM expenses e
      LEFT JOIN users u ON e.recorded_by = u.id
      WHERE e.payment_method = 'cash'
      AND e.amount > 50000
      AND (e.receipt_reference IS NULL OR e.receipt_reference = '')
      AND e.date >= (NOW() AT TIME ZONE 'Africa/Lagos')::date - INTERVAL '30 days'
      ORDER BY e.amount DESC
    `);
    
    if (highCashExpenses.rows.length > 0) {
      alerts.push({
        type: 'high_cash_expense_no_receipt',
        severity: 'medium',
        message: `${highCashExpenses.rows.length} high-value cash expense(s) without receipt`,
        data: highCashExpenses.rows
      });
    }
    
    // Check for unusually high expense entries (exclude candidate row from its own category baseline)
    const unusualExpenses = await query(`
      SELECT e.*, u.name as recorded_by_name, ca.avg_amount
      FROM expenses e
      LEFT JOIN users u ON e.recorded_by = u.id
      JOIN LATERAL (
        SELECT AVG(e2.amount) as avg_amount, STDDEV(e2.amount) as stddev_amount, COUNT(*) as peer_count
        FROM expenses e2
        WHERE e2.category = e.category
          AND e2.id != e.id
          AND e2.date >= (NOW() AT TIME ZONE 'Africa/Lagos')::date - INTERVAL '90 days'
      ) ca ON true
      WHERE e.date >= (NOW() AT TIME ZONE 'Africa/Lagos')::date - INTERVAL '7 days'
        AND ca.peer_count >= 2
        AND (
          (COALESCE(ca.stddev_amount, 0) > 0 AND e.amount > ca.avg_amount + (2 * ca.stddev_amount))
          OR (COALESCE(ca.stddev_amount, 0) = 0 AND e.amount > ca.avg_amount * 2)
        )
      ORDER BY e.amount DESC
    `);
    
    if (unusualExpenses.rows.length > 0) {
      alerts.push({
        type: 'unusual_expense_amount',
        severity: 'medium',
        message: `${unusualExpenses.rows.length} expense(s) significantly above category average`,
        data: unusualExpenses.rows
      });
    }
    
    // Check for frequent voids/cancellations by same user
    const frequentCancellations = await query(`
      SELECT COALESCE(u.name, 'Unknown') as staff_name, pt.created_by, COUNT(*) as cancel_count
      FROM pos_transactions pt
      LEFT JOIN users u ON pt.created_by = u.id
      WHERE pt.status = 'cancelled'
      AND (pt.created_at AT TIME ZONE 'Africa/Lagos')::date >= (NOW() AT TIME ZONE 'Africa/Lagos')::date - INTERVAL '7 days'
      AND pt.created_by IS NOT NULL
      GROUP BY pt.created_by, u.name
      HAVING COUNT(*) > 3
      ORDER BY cancel_count DESC
    `);
    
    if (frequentCancellations.rows.length > 0) {
      alerts.push({
        type: 'frequent_cancellations',
        severity: 'high',
        message: `${frequentCancellations.rows.length} user(s) with frequent cancellations`,
        data: frequentCancellations.rows
      });
    }
    
    // Check for multiple refunds logged against the same transaction
    const doubleRefunds = await query(`
      SELECT entity_id as transaction_id, COUNT(*) as refund_count, MAX(created_at) as last_refund_at
      FROM audit_logs
      WHERE action = 'refund'
      AND entity_id IS NOT NULL
      AND (created_at AT TIME ZONE 'Africa/Lagos')::date >= (NOW() AT TIME ZONE 'Africa/Lagos')::date - INTERVAL '30 days'
      GROUP BY entity_id
      HAVING COUNT(*) > 1
    `);
    
    if (doubleRefunds.rows.length > 0) {
      alerts.push({
        type: 'potential_double_refund',
        severity: 'high',
        message: `${doubleRefunds.rows.length} transaction(s) with potential double refund`,
        data: doubleRefunds.rows
      });
    }
    
    res.json(successResponse({
      alerts,
      totalAlerts: alerts.length,
      highSeverity: alerts.filter(a => a.severity === 'high').length,
      mediumSeverity: alerts.filter(a => a.severity === 'medium').length
    }, 'Fraud alerts retrieved successfully'));
  } catch (error) {
    console.error('Fraud alerts error:', error);
    res.status(400).json(errorResponse(error.message, 'FRAUD_ALERTS_ERROR', 400));
  }
});

export default router;
