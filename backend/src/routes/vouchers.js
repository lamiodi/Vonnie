import express from 'express';
import { query, getClient } from '../config/db.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { successResponse, errorResponse, notFoundResponse } from '../utils/apiResponse.js';
import {
  ensureVoucherSchema,
  generateVoucherCode,
  normalizeVoucherCode,
  validateVoucherRecord
} from '../utils/voucherSchema.js';
import {
  ensurePhysicalVoucherStock,
  createPhysicalVoucherBatch
} from '../utils/physicalVouchers.js';
import { sendVoucherEmail } from '../services/email.js';
import { ensureServiceOptionsSchema, resolveServiceWithOption, bookingLineLabel } from '../utils/serviceOptions.js';

const router = express.Router();

const VOUCHER_TYPES = ['value', 'service', 'comp'];
const UUID_REGEX = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/**
 * List vouchers with optional search, format (physical/digital), denomination & status filter plus aggregate summary.
 */
router.get('/', authenticate, authorize(['staff', 'manager', 'admin']), async (req, res) => {
  try {
    await ensureVoucherSchema();
    await ensureServiceOptionsSchema();
    await ensurePhysicalVoucherStock();

    const search = req.query.search ? String(req.query.search).trim() : '';
    const status = req.query.status ? String(req.query.status).trim().toLowerCase() : '';
    const format = req.query.format ? String(req.query.format).trim().toLowerCase() : 'all';
    const denominationRaw = req.query.denomination ? String(req.query.denomination).trim() : '';

    const conditions = [];
    const params = [];

    if (format === 'physical') {
      conditions.push('v.is_physical = TRUE');
    } else if (format === 'digital') {
      conditions.push('COALESCE(v.is_physical, FALSE) = FALSE');
    }

    if (denominationRaw && denominationRaw !== 'all') {
      const denom = Number(denominationRaw);
      if (Number.isFinite(denom) && denom > 0) {
        params.push(denom);
        conditions.push(`v.initial_balance = $${params.length}`);
      }
    }

    if (status && status !== 'all') {
      if (status === 'active') {
        conditions.push("v.status = 'active' AND (v.expires_at IS NULL OR v.expires_at > NOW())");
      } else if (status === 'expired') {
        conditions.push("v.status = 'active' AND v.expires_at IS NOT NULL AND v.expires_at <= NOW()");
      } else {
        params.push(status);
        conditions.push(`v.status = $${params.length}`);
      }
    }

    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      conditions.push(`(
        v.code ILIKE $${idx}
        OR COALESCE(v.serial_number, '') ILIKE $${idx}
        OR COALESCE(v.recipient_name, '') ILIKE $${idx}
        OR COALESCE(v.recipient_email, '') ILIKE $${idx}
        OR COALESCE(v.recipient_phone, '') ILIKE $${idx}
      )`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const orderClause =
      format === 'physical'
        ? 'ORDER BY v.initial_balance ASC, v.serial_number ASC NULLS LAST, v.created_at ASC'
        : 'ORDER BY v.created_at DESC, v.initial_balance ASC, v.serial_number ASC NULLS LAST';

    const listResult = await query(
      `SELECT v.*,
              s.name || COALESCE(' – ' || so.name, '') AS service_name,
              u.name AS issued_by_name
       FROM vouchers v
       LEFT JOIN services s ON v.service_id = s.id
       LEFT JOIN service_options so ON so.id = v.service_option_id
       LEFT JOIN users u ON v.issued_by = u.id
       ${whereClause}
       ${orderClause}`,
      params
    );

    const summaryResult = await query(`
      SELECT
        COUNT(*)::int AS total_count,
        COUNT(*) FILTER (WHERE status = 'active' AND remaining_balance > 0 AND (expires_at IS NULL OR expires_at > NOW()))::int AS active_count,
        COALESCE(SUM(remaining_balance) FILTER (WHERE status = 'active' AND (expires_at IS NULL OR expires_at > NOW())), 0) AS outstanding_balance,
        COALESCE((SELECT SUM(amount) FROM voucher_transactions WHERE action = 'redeemed'), 0) AS total_redeemed,
        COUNT(*) FILTER (WHERE is_physical = TRUE)::int AS physical_count,
        COUNT(*) FILTER (WHERE is_physical = TRUE AND status = 'active' AND remaining_balance > 0 AND (expires_at IS NULL OR expires_at > NOW()))::int AS physical_active_count,
        COALESCE(SUM(remaining_balance) FILTER (WHERE is_physical = TRUE AND status = 'active' AND (expires_at IS NULL OR expires_at > NOW())), 0) AS physical_outstanding_balance,
        COUNT(*) FILTER (WHERE COALESCE(is_physical, FALSE) = FALSE)::int AS digital_count,
        COUNT(*) FILTER (WHERE COALESCE(is_physical, FALSE) = FALSE AND status = 'active' AND remaining_balance > 0 AND (expires_at IS NULL OR expires_at > NOW()))::int AS digital_active_count
      FROM vouchers
    `);

    const breakdownResult = await query(`
      SELECT
        initial_balance::numeric AS amount,
        COUNT(*)::int AS total_count,
        COUNT(*) FILTER (WHERE status = 'active' AND remaining_balance > 0 AND (expires_at IS NULL OR expires_at > NOW()))::int AS active_count,
        COUNT(*) FILTER (WHERE status = 'redeemed' OR remaining_balance <= 0)::int AS redeemed_count,
        COALESCE(SUM(remaining_balance) FILTER (WHERE status = 'active' AND (expires_at IS NULL OR expires_at > NOW())), 0) AS remaining_balance
      FROM vouchers
      WHERE is_physical = TRUE
      GROUP BY initial_balance
      ORDER BY initial_balance ASC
    `);

    res.json(
      successResponse(
        {
          vouchers: listResult.rows,
          summary: summaryResult.rows[0],
          physical_breakdown: breakdownResult.rows.map((r) => ({
            amount: Number(r.amount),
            total_count: r.total_count,
            active_count: r.active_count,
            redeemed_count: r.redeemed_count,
            remaining_balance: Number(r.remaining_balance)
          }))
        },
        'Vouchers retrieved successfully'
      )
    );
  } catch (error) {
    console.error('Error fetching vouchers:', error);
    res.status(500).json(errorResponse('Failed to fetch vouchers', 'VOUCHER_FETCH_ERROR', 500));
  }
});

/**
 * Create a batch of unnamed physical bearer vouchers (admin/manager only).
 */
router.post('/physical/batch', authenticate, authorize(['manager', 'admin']), async (req, res) => {
  const { initial_balance, quantity = 1, expires_at = null } = req.body;
  const amount = Number(initial_balance);
  const qty = parseInt(quantity, 10);

  if (!Number.isFinite(amount) || amount <= 0) {
    return res
      .status(400)
      .json(errorResponse('initial_balance must be a positive number', 'INVALID_BALANCE', 400));
  }
  if (!Number.isInteger(qty) || qty < 1 || qty > 100) {
    return res
      .status(400)
      .json(errorResponse('quantity must be an integer between 1 and 100', 'INVALID_QUANTITY', 400));
  }

  let parsedExpiry = null;
  if (expires_at) {
    const d = new Date(expires_at);
    if (Number.isNaN(d.getTime())) {
      return res.status(400).json(errorResponse('Invalid expires_at date', 'INVALID_EXPIRY_DATE', 400));
    }
    parsedExpiry = d.toISOString();
  }

  let client;
  try {
    await ensureVoucherSchema();
    client = await getClient();
    await client.query('BEGIN');
    const created = await createPhysicalVoucherBatch(client, {
      amount,
      quantity: qty,
      expiresAt: parsedExpiry,
      issuedBy: req.user.id
    });
    await client.query('COMMIT');

    res.status(201).json(
      successResponse(
        {
          vouchers: created,
          count: created.length
        },
        `Created ${created.length} physical voucher${created.length === 1 ? '' : 's'}`,
        201
      )
    );
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Error creating physical voucher batch:', error);
    res
      .status(500)
      .json(errorResponse('Failed to create physical vouchers', 'PHYSICAL_VOUCHER_BATCH_ERROR', 500));
  } finally {
    if (client) client.release();
  }
});

/**
 * Get a single voucher and its ledger history.
 */
router.get('/:id', authenticate, authorize(['staff', 'manager', 'admin']), async (req, res) => {
  if (!UUID_REGEX.test(req.params.id)) {
    return res.status(400).json(errorResponse('Invalid voucher ID format', 'INVALID_VOUCHER_ID', 400));
  }
  try {
    await ensureVoucherSchema();

    const voucherResult = await query(
      `SELECT v.*,
              s.name || COALESCE(' – ' || so.name, '') AS service_name,
              u.name AS issued_by_name
       FROM vouchers v
       LEFT JOIN services s ON v.service_id = s.id
       LEFT JOIN service_options so ON so.id = v.service_option_id
       LEFT JOIN users u ON v.issued_by = u.id
       WHERE v.id = $1`,
      [req.params.id]
    );

    if (voucherResult.rows.length === 0) {
      return res.status(404).json(notFoundResponse('Voucher', req.params.id));
    }

    const txResult = await query(
      `SELECT vt.*,
              pt.transaction_number,
              b.booking_number,
              u.name AS performed_by_name
       FROM voucher_transactions vt
       LEFT JOIN pos_transactions pt ON vt.transaction_id = pt.id
       LEFT JOIN bookings b ON vt.booking_id = b.id
       LEFT JOIN users u ON vt.performed_by = u.id
       WHERE vt.voucher_id = $1
       ORDER BY vt.created_at DESC`,
      [req.params.id]
    );

    res.json(
      successResponse(
        {
          voucher: voucherResult.rows[0],
          transactions: txResult.rows
        },
        'Voucher details retrieved successfully'
      )
    );
  } catch (error) {
    console.error('Error fetching voucher details:', error);
    res.status(500).json(errorResponse('Failed to fetch voucher details', 'VOUCHER_DETAIL_ERROR', 500));
  }
});

/**
 * Issue a new digital voucher card (optionally emailing the recipient).
 */
router.post('/', authenticate, authorize(['manager', 'admin']), async (req, res) => {
  const {
    voucher_type = 'value',
    initial_balance,
    service_id = null,
    option_id = null,
    purchase_amount,
    payment_method,
    payment_reference = null,
    recipient_name = null,
    recipient_email = null,
    recipient_phone = null,
    sender_name = null,
    personal_message = null,
    expires_at = null,
    send_email = true,
    is_physical = false,
    serial_number = null,
    code: customCode = null
  } = req.body;

  if (!VOUCHER_TYPES.includes(voucher_type)) {
    return res
      .status(400)
      .json(errorResponse('voucher_type must be value, service, or comp', 'INVALID_VOUCHER_TYPE', 400));
  }

  const trimmedEmail = recipient_email ? String(recipient_email).trim().toLowerCase() : null;
  if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
    return res.status(400).json(errorResponse('Invalid recipient email format', 'INVALID_EMAIL', 400));
  }

  let parsedExpiry = null;
  if (expires_at) {
    const d = new Date(expires_at);
    if (Number.isNaN(d.getTime())) {
      return res.status(400).json(errorResponse('Invalid expires_at date', 'INVALID_EXPIRY_DATE', 400));
    }
    parsedExpiry = d.toISOString();
  }

  let client;
  let createdVoucher = null;
  let serviceName = null;
  let serviceOptionId = null;

  try {
    await ensureVoucherSchema();
    await ensureServiceOptionsSchema();
    client = await getClient();
    await client.query('BEGIN');

    let resolvedBalance =
      initial_balance !== undefined && initial_balance !== null && initial_balance !== ''
        ? Number(initial_balance)
        : null;

    if (voucher_type === 'service') {
      if (!service_id) {
        await client.query('ROLLBACK');
        return res
          .status(400)
          .json(errorResponse('service_id is required for service vouchers', 'MISSING_SERVICE_ID', 400));
      }
      // A voucher for a style with options is for one of its options
      let choice;
      try {
        choice = await resolveServiceWithOption(client, service_id, option_id);
      } catch (error) {
        await client.query('ROLLBACK');
        return res
          .status(error.status || 400)
          .json(errorResponse(error.message, error.code || 'INVALID_SERVICE_OPTION', error.status || 400));
      }
      if (!choice) {
        await client.query('ROLLBACK');
        return res.status(404).json(notFoundResponse('Service', service_id));
      }
      const { service, option } = choice;
      serviceName = bookingLineLabel({ name: service.name, optionName: option ? option.name : null });
      serviceOptionId = option ? option.id : null;
      if (resolvedBalance === null) {
        resolvedBalance = Number((option ? option.price : service.price) || 0);
      }
    } else if (service_id) {
      const svcRes = await client.query('SELECT name FROM services WHERE id = $1', [service_id]);
      serviceName = svcRes.rows[0]?.name || null;
    }

    if (!Number.isFinite(resolvedBalance) || resolvedBalance <= 0) {
      await client.query('ROLLBACK');
      return res
        .status(400)
        .json(errorResponse('initial_balance must be a positive number', 'INVALID_BALANCE', 400));
    }

    const effectivePurchaseAmount =
      voucher_type === 'comp'
        ? 0
        : purchase_amount !== undefined && purchase_amount !== null && purchase_amount !== ''
        ? Number(purchase_amount)
        : resolvedBalance;

    if (!Number.isFinite(effectivePurchaseAmount) || effectivePurchaseAmount < 0) {
      await client.query('ROLLBACK');
      return res
        .status(400)
        .json(errorResponse('purchase_amount must be non-negative', 'INVALID_PURCHASE_AMOUNT', 400));
    }

    const effectivePaymentMethod =
      voucher_type === 'comp' ? 'comp' : payment_method || 'cash';

    const hasCustomCode = Boolean(customCode && String(customCode).trim());
    const maxAttempts = hasCustomCode ? 1 : 5;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const candidateCode = hasCustomCode ? normalizeVoucherCode(customCode) : generateVoucherCode();
      try {
        const insertRes = await client.query(
          `INSERT INTO vouchers (
             code, voucher_type, service_id, initial_balance, remaining_balance,
             purchase_amount, payment_method, payment_reference, status,
             recipient_name, recipient_email, recipient_phone, sender_name,
             personal_message, expires_at, issued_by, service_option_id,
             is_physical, serial_number
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active', $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
           RETURNING *`,
          [
            candidateCode,
            voucher_type,
            service_id || null,
            resolvedBalance,
            resolvedBalance,
            effectivePurchaseAmount,
            effectivePaymentMethod,
            payment_reference || null,
            recipient_name ? String(recipient_name).trim() : null,
            trimmedEmail,
            recipient_phone ? String(recipient_phone).trim() : null,
            sender_name ? String(sender_name).trim() : null,
            personal_message ? String(personal_message).trim() : null,
            parsedExpiry,
            req.user.id,
            serviceOptionId,
            Boolean(is_physical),
            serial_number ? String(serial_number).trim() : null
          ]
        );
        createdVoucher = insertRes.rows[0];
        break;
      } catch (err) {
        if (err.code === '23505') {
          if (hasCustomCode || attempt === maxAttempts - 1) {
            await client.query('ROLLBACK');
            return res
              .status(409)
              .json(errorResponse('A voucher with this code already exists', 'DUPLICATE_VOUCHER_CODE', 409));
          }
          continue;
        }
        throw err;
      }
    }

    await client.query(
      `INSERT INTO voucher_transactions (voucher_id, action, amount, balance_after, note, performed_by)
       VALUES ($1, 'issued', $2, $3, $4, $5)`,
      [
        createdVoucher.id,
        resolvedBalance,
        resolvedBalance,
        `Issued (${voucher_type})${effectivePaymentMethod ? ` via ${effectivePaymentMethod}` : ''}`,
        req.user.id
      ]
    );

    await client.query('COMMIT');
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Error creating voucher:', error);
    return res.status(500).json(errorResponse('Failed to create voucher', 'VOUCHER_CREATE_ERROR', 500));
  } finally {
    if (client) client.release();
  }

  let emailSent = false;
  if (!is_physical && send_email !== false && createdVoucher.recipient_email) {
    try {
      const emailResult = await sendVoucherEmail(createdVoucher.recipient_email, {
        code: createdVoucher.code,
        voucherType: createdVoucher.voucher_type,
        initialBalance: createdVoucher.initial_balance,
        remainingBalance: createdVoucher.remaining_balance,
        serviceName,
        recipientName: createdVoucher.recipient_name,
        senderName: createdVoucher.sender_name,
        personalMessage: createdVoucher.personal_message,
        expiresAt: createdVoucher.expires_at
      });
      if (emailResult?.success) {
        emailSent = true;
        await query('UPDATE vouchers SET email_sent_at = CURRENT_TIMESTAMP WHERE id = $1', [createdVoucher.id]);
        createdVoucher.email_sent_at = new Date().toISOString();
      }
    } catch (emailErr) {
      console.error('Error sending voucher email:', emailErr);
    }
  }

  res.status(201).json(
    successResponse(
      {
        voucher: { ...createdVoucher, service_name: serviceName },
        email_sent: emailSent
      },
      'Voucher created successfully',
      201
    )
  );
});

/**
 * Validate a voucher code for staff / POS checkout.
 */
router.post('/validate', authenticate, authorize(['staff', 'manager', 'admin']), async (req, res) => {
  try {
    await ensureVoucherSchema();
    const { code, order_amount } = req.body;
    const normalized = normalizeVoucherCode(code);

    if (!normalized) {
      return res.status(400).json(errorResponse('Voucher code is required', 'MISSING_VOUCHER_CODE', 400));
    }

    const result = await query(
      `SELECT v.*, s.name || COALESCE(' – ' || so.name, '') AS service_name
       FROM vouchers v
       LEFT JOIN services s ON v.service_id = s.id
       LEFT JOIN service_options so ON so.id = v.service_option_id
       WHERE v.code = $1`,
      [normalized]
    );

    const voucher = result.rows[0];
    const check = validateVoucherRecord(voucher);

    if (!check.valid) {
      return res.status(400).json(errorResponse(check.reason, 'INVALID_VOUCHER', 400));
    }

    const remaining = Number(voucher.remaining_balance);
    const parsedOrderAmount = Number(order_amount);
    const applicableAmount =
      Number.isFinite(parsedOrderAmount) && parsedOrderAmount >= 0
        ? Math.min(remaining, parsedOrderAmount)
        : remaining;

    res.json(
      successResponse(
        {
          valid: true,
          voucher,
          applicable_amount: applicableAmount
        },
        'Voucher is valid'
      )
    );
  } catch (error) {
    console.error('Error validating voucher:', error);
    res.status(500).json(errorResponse('Failed to validate voucher', 'VOUCHER_VALIDATE_ERROR', 500));
  }
});

/**
 * Resend the digital voucher email to the stored recipient_email.
 */
router.post('/:id/resend-email', authenticate, authorize(['manager', 'admin']), async (req, res) => {
  if (!UUID_REGEX.test(req.params.id)) {
    return res.status(400).json(errorResponse('Invalid voucher ID format', 'INVALID_VOUCHER_ID', 400));
  }
  try {
    await ensureVoucherSchema();

    const result = await query(
      `SELECT v.*, s.name || COALESCE(' – ' || so.name, '') AS service_name
       FROM vouchers v
       LEFT JOIN services s ON v.service_id = s.id
       LEFT JOIN service_options so ON so.id = v.service_option_id
       WHERE v.id = $1`,
      [req.params.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json(notFoundResponse('Voucher', req.params.id));
    }

    const voucher = result.rows[0];
    if (!voucher.recipient_email) {
      return res
        .status(400)
        .json(errorResponse('This voucher has no recipient email on file', 'MISSING_RECIPIENT_EMAIL', 400));
    }

    const emailResult = await sendVoucherEmail(voucher.recipient_email, {
      code: voucher.code,
      voucherType: voucher.voucher_type,
      initialBalance: voucher.initial_balance,
      remainingBalance: voucher.remaining_balance,
      serviceName: voucher.service_name,
      recipientName: voucher.recipient_name,
      senderName: voucher.sender_name,
      personalMessage: voucher.personal_message,
      expiresAt: voucher.expires_at
    });

    if (!emailResult?.success) {
      return res
        .status(502)
        .json(errorResponse(emailResult?.error || 'Failed to send voucher email', 'EMAIL_SEND_FAILED', 502));
    }

    const updated = await query(
      'UPDATE vouchers SET email_sent_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = $1 RETURNING *',
      [voucher.id]
    );

    res.json(successResponse({ voucher: updated.rows[0] }, 'Voucher email sent successfully'));
  } catch (error) {
    console.error('Error resending voucher email:', error);
    res.status(500).json(errorResponse('Failed to resend voucher email', 'VOUCHER_RESEND_ERROR', 500));
  }
});

/**
 * Update voucher status (active, frozen, voided).
 */
router.patch('/:id/status', authenticate, authorize(['manager', 'admin']), async (req, res) => {
  if (!UUID_REGEX.test(req.params.id)) {
    return res.status(400).json(errorResponse('Invalid voucher ID format', 'INVALID_VOUCHER_ID', 400));
  }

  const { status, note = null } = req.body;
  if (!['active', 'frozen', 'voided'].includes(status)) {
    return res
      .status(400)
      .json(errorResponse('status must be active, frozen, or voided', 'INVALID_VOUCHER_STATUS', 400));
  }

  let client;
  try {
    await ensureVoucherSchema();
    client = await getClient();
    await client.query('BEGIN');

    const currentRes = await client.query('SELECT * FROM vouchers WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (currentRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json(notFoundResponse('Voucher', req.params.id));
    }

    const current = currentRes.rows[0];
    if (current.status === 'redeemed' || current.status === 'voided') {
      await client.query('ROLLBACK');
      return res
        .status(400)
        .json(errorResponse(`Cannot change status of a ${current.status} voucher`, 'VOUCHER_STATUS_LOCKED', 400));
    }

    if (current.status === status) {
      await client.query('COMMIT');
      return res.json(successResponse({ voucher: current }, `Voucher is already ${status}`));
    }

    const updatedRes = await client.query(
      'UPDATE vouchers SET status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 RETURNING *',
      [status, current.id]
    );

    const action = status === 'frozen' ? 'frozen' : status === 'voided' ? 'voided' : 'unfrozen';
    await client.query(
      `INSERT INTO voucher_transactions (voucher_id, action, amount, balance_after, note, performed_by)
       VALUES ($1, $2, 0, $3, $4, $5)`,
      [
        current.id,
        action,
        current.remaining_balance,
        note ? String(note).trim() : `Status changed from ${current.status} to ${status}`,
        req.user.id
      ]
    );

    await client.query('COMMIT');
    res.json(successResponse({ voucher: updatedRes.rows[0] }, `Voucher marked as ${status}`));
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Error updating voucher status:', error);
    res.status(500).json(errorResponse('Failed to update voucher status', 'VOUCHER_STATUS_ERROR', 500));
  } finally {
    if (client) client.release();
  }
});

export default router;
