// Fixed backend pos.js (fixed allowedStatusesForPOS, standardized customer_type, added items handling in /transaction for backward compatibility)
import express from 'express';
import { authenticate, authorize } from '../middleware/auth.js';
import { sendEmail, sendPOSTransactionEmail, sendPaymentConfirmation, sendVoucherRedemptionEmail } from '../services/email.js';
import { ensureVoucherSchema, normalizeVoucherCode, validateVoucherRecord } from '../utils/voucherSchema.js';
import { getClient } from '../config/db.js';
import { query } from '../config/database.js';
import { successResponse, errorResponse, notFoundResponse, validationErrorResponse } from '../utils/apiResponse.js';
import { validateRequiredFields } from '../utils/validation.js';
import axios from 'axios';
import { BOOKING_OPTION_JOIN, BOOKING_SERVICE_LABEL, ensureServiceOptionsSchema, resolveServiceWithOption } from '../utils/serviceOptions.js';
const router = express.Router();

let miscChargesSchemaPromise = null;

async function ensurePosMiscChargesSchema() {
  if (miscChargesSchemaPromise) return miscChargesSchemaPromise;

  miscChargesSchemaPromise = (async () => {
    const state = await query(`
      SELECT to_regclass('pos_misc_charges') IS NOT NULL
         AND to_regclass('booking_misc_charges') IS NOT NULL AS ready
    `);
    if (state?.rows?.[0]?.ready) return;

    await query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');
    await query(`
      CREATE TABLE IF NOT EXISTS pos_misc_charges (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        transaction_id UUID NOT NULL REFERENCES pos_transactions(id) ON DELETE CASCADE,
        name VARCHAR NOT NULL,
        amount NUMERIC NOT NULL,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await query('CREATE INDEX IF NOT EXISTS idx_pos_misc_charges_transaction_id ON pos_misc_charges(transaction_id)');
    await query(`
      CREATE TABLE IF NOT EXISTS booking_misc_charges (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
        name VARCHAR NOT NULL,
        amount NUMERIC NOT NULL,
        created_by UUID REFERENCES users(id),
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      )
    `);
  })().catch((err) => {
    miscChargesSchemaPromise = null;
    throw err;
  });

  return miscChargesSchemaPromise;
}

async function releaseBookingWorkersOnComplete(client, bookingId, primaryWorkerId) {
  const assignedWorkersRes = await client.query(
    `UPDATE booking_workers
     SET status = 'completed'
     WHERE booking_id = $1 AND status = 'active'
     RETURNING worker_id`,
    [bookingId]
  );
  const workerIdsToCheck = new Set(assignedWorkersRes.rows.map((r) => r.worker_id).filter(Boolean));
  if (primaryWorkerId) workerIdsToCheck.add(primaryWorkerId);

  for (const workerId of workerIdsToCheck) {
    const activeOther = await client.query(
      `SELECT 1
       FROM booking_workers bw
       JOIN bookings b ON b.id = bw.booking_id
       WHERE bw.worker_id = $1
         AND bw.status = 'active'
         AND b.id != $2
         AND b.status = 'in-progress'
       LIMIT 1`,
      [workerId, bookingId]
    );
    if (activeOther.rows.length === 0) {
      await client.query(
        `UPDATE users SET current_status = 'available', updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND current_status = 'busy'`,
        [workerId]
      );
    }
  }
}

// Create POS transaction
// Unified POS checkout endpoint to match frontend API_ENDPOINTS.POS_CHECKOUT
// Accepts mixed items (products/services), optional booking_number, coupon_code, and payment details
router.post('/checkout', authenticate, authorize(['staff', 'manager', 'admin']), async (req, res) => {
  console.log('POS Checkout Request Body:', JSON.stringify(req.body, null, 2));
  let client;
  try {
    await ensureVoucherSchema();
    await ensureServiceOptionsSchema();
    await ensurePosMiscChargesSchema();
    client = await getClient();
    await client.query('BEGIN');
    const {
      booking_number,
      items = [],
      products = [], // legacy support
      coupon_code,
      voucher_code,
      customer_info = {},
      staff_id, // Optional: can be overridden by authenticated user
      payment_method = 'cash',
      payment_status, // e.g., 'completed' | 'pending'
      payment_reference,
      misc_charges = [] // Added for miscellaneous charges in POS
    } = req.body;

    // Use authenticated user ID if staff_id not provided
    const processed_by = staff_id || req.user.id;
    console.log('Processing checkout by:', processed_by);

    // Validate required fields
    if (!processed_by) {
      console.error('Missing staff_id');
      await client.query('ROLLBACK');
      return res.status(400).json(errorResponse('Staff ID is required', 'MISSING_STAFF_ID', 400));
    }

    // Validate payment method
    const validPaymentMethods = ['cash', 'card', 'transfer', 'paystack', 'physical_pos', 'bank_transfer_pos', 'voucher'];
    if (!validPaymentMethods.includes(payment_method)) {
      console.error('Invalid payment method:', payment_method);
      await client.query('ROLLBACK');
      return res.status(400).json(errorResponse('Invalid payment method. Must be one of: cash, card, transfer, paystack, physical_pos, bank_transfer_pos, voucher', 'INVALID_PAYMENT_METHOD', 400));
    }

    // Validate payment status if provided
    if (payment_status && !['completed', 'pending'].includes(payment_status)) {
      console.error('Invalid payment status:', payment_status);
      await client.query('ROLLBACK');
      return res.status(400).json(errorResponse('Invalid payment status. Must be "completed" or "pending"', 'INVALID_PAYMENT_STATUS', 400));
    }

    // Validate items format if provided
    if (items && items.length > 0) {
      for (const item of items) {
        if (!item.type || !['product', 'service'].includes(item.type)) {
          console.error('Invalid item type:', item);
          await client.query('ROLLBACK');
          return res.status(400).json(errorResponse('Invalid item type. Must be "product" or "service"', 'INVALID_ITEM_TYPE', 400));
        }
        if (!item.quantity || item.quantity <= 0) {
          console.error('Invalid item quantity:', item);
          await client.query('ROLLBACK');
          return res.status(400).json(errorResponse('Item quantity must be greater than 0', 'INVALID_ITEM_QUANTITY', 400));
        }
        if (item.type === 'product' && !item.product_id) {
          console.error('Missing product_id:', item);
          await client.query('ROLLBACK');
          return res.status(400).json(errorResponse('Product items must have product_id', 'MISSING_PRODUCT_ID', 400));
        }
        if (item.type === 'service' && !item.service_id) {
          console.error('Missing service_id:', item);
          await client.query('ROLLBACK');
          return res.status(400).json(errorResponse('Service items must have service_id', 'MISSING_SERVICE_ID', 400));
        }
      }
    }

    // Validate legacy products format if provided
    if (products && products.length > 0) {
      for (const product of products) {
        if (!product.product_id) {
          await client.query('ROLLBACK');
          return res.status(400).json(errorResponse('Product must have product_id', 'MISSING_PRODUCT_ID', 400));
        }
        if (!product.quantity || product.quantity <= 0) {
          await client.query('ROLLBACK');
          return res.status(400).json(errorResponse('Product quantity must be greater than 0', 'INVALID_PRODUCT_QUANTITY', 400));
        }
      }
    }

    // Validate and normalize miscellaneous charges
    if (misc_charges !== undefined && !Array.isArray(misc_charges)) {
      await client.query('ROLLBACK');
      return res.status(400).json(errorResponse('misc_charges must be an array', 'INVALID_MISC_CHARGES', 400));
    }

    const sanitizedMiscCharges = [];
    for (const charge of (misc_charges || [])) {
      const name = String(charge?.name || '').trim().slice(0, 150);
      const amount = Number(charge?.amount);
      if (!name || !Number.isFinite(amount) || amount <= 0) {
        await client.query('ROLLBACK');
        return res.status(400).json(errorResponse('Each miscellaneous charge must have a non-empty name and a positive amount', 'INVALID_MISC_CHARGE', 400));
      }
      sanitizedMiscCharges.push({
        id: charge?.id || null,
        name,
        amount
      });
    }

    // Reject completely empty checkouts
    if (
      !booking_number &&
      (!items || items.length === 0) &&
      (!products || products.length === 0) &&
      sanitizedMiscCharges.length === 0
    ) {
      await client.query('ROLLBACK');
      return res.status(400).json(errorResponse('At least one item, booking, or miscellaneous charge is required', 'EMPTY_CHECKOUT', 400));
    }

    // Validate and sanitize customer info if provided
    if (customer_info.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer_info.email)) {
      await client.query('ROLLBACK');
      return res.status(400).json(errorResponse('Invalid customer email format', 'INVALID_CUSTOMER_EMAIL', 400));
    }

    // Sanitize customer info to prevent excessively long inputs
    if (customer_info.name) customer_info.name = String(customer_info.name).trim().slice(0, 100);
    if (customer_info.email) customer_info.email = String(customer_info.email).trim().slice(0, 255).toLowerCase();
    if (customer_info.phone) customer_info.phone = String(customer_info.phone).trim().slice(0, 20);

    // Idempotency guard: for Paystack retries, return the existing transaction;
    // for manual POS/transfer receipts, reject duplicate references so a new customer isn't skipped.
    if (payment_reference && String(payment_reference).trim()) {
      const existingRefRes = await client.query(
        'SELECT * FROM pos_transactions WHERE payment_reference = $1 FOR UPDATE',
        [String(payment_reference).trim()]
      );
      if (existingRefRes.rows.length > 0) {
        const existingTxn = existingRefRes.rows[0];
        // If webhook created a bare fallback row (created_by IS NULL), let checkout enrich it instead of duplicating
        if (existingTxn.created_by !== null) {
          if (payment_method === 'paystack') {
            await client.query('COMMIT');
            return res.status(200).json(
              successResponse(
                {
                  ...existingTxn,
                  voucher_amount: Number(existingTxn.voucher_amount || 0),
                  net_payable: Number(existingTxn.total_amount || 0),
                  duplicate_reference: true
                },
                'Transaction already processed for this payment reference'
              )
            );
          }
          await client.query('ROLLBACK');
          return res.status(409).json(
            errorResponse(
              'This payment reference has already been used for another transaction. Please verify the receipt number.',
              'DUPLICATE_PAYMENT_REFERENCE',
              409
            )
          );
        }
        // Remove bare webhook fallback row so this full checkout transaction replaces it cleanly
        await client.query('DELETE FROM pos_transactions WHERE id = $1', [existingTxn.id]);
      }
    }

    let booking = null;
    let service_amount = 0;
    // Get booking if provided
    if (booking_number) {
      const bookingResult = await client.query(
        `SELECT b.*, 
                (SELECT string_agg(${BOOKING_SERVICE_LABEL}, ', ') FROM booking_services bs JOIN services s ON bs.service_id = s.id ${BOOKING_OPTION_JOIN} WHERE bs.booking_id = b.id) as service_name,
                (SELECT SUM(bs.total_price) FROM booking_services bs WHERE bs.booking_id = b.id) as service_price
         FROM bookings b
         WHERE b.booking_number = $1`,
        [booking_number]
      );
      if (bookingResult.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json(notFoundResponse('Booking', booking_number));
      }
      booking = bookingResult.rows[0];
      // Align allowed statuses with frontend POS processing
      // Allow 'completed' status to enable payment for completed services (Awaiting Payment)
      const allowedStatusesForPOS = ['scheduled', 'in-progress', 'completed'];
      if (!allowedStatusesForPOS.includes(booking.status)) {
        console.error(`Invalid booking status for POS: ${booking.status}`);
        await client.query('ROLLBACK');
        return res.status(400).json(errorResponse(
          `Booking cannot be processed. Current status: ${booking.status}. Only bookings with status 'scheduled', 'in-progress', or 'completed' can be processed through POS.`,
          'INVALID_BOOKING_STATUS',
          400
        ));
      }
      if (booking.payment_status === 'completed') {
        await client.query('ROLLBACK');
        return res.status(409).json(errorResponse(
          'This booking has already been paid. Process additional items as a separate walk-in sale.',
          'BOOKING_ALREADY_PAID',
          409
        ));
      }
      service_amount = Number(booking.service_price || 0);
    }
    let booking_misc_amount = 0;
    if (booking) {
      if (Array.isArray(req.body.misc_charges)) {
        const keptIds = sanitizedMiscCharges.map(c => c.id).filter(Boolean);
        if (keptIds.length > 0) {
          await client.query(
            'DELETE FROM booking_misc_charges WHERE booking_id = $1 AND NOT (id = ANY($2::uuid[]))',
            [booking.id, keptIds]
          );
        } else {
          await client.query('DELETE FROM booking_misc_charges WHERE booking_id = $1', [booking.id]);
        }

        for (const charge of sanitizedMiscCharges) {
          if (!charge.id) {
            await client.query(
              'INSERT INTO booking_misc_charges (booking_id, name, amount, created_by) VALUES ($1, $2, $3, $4)',
              [booking.id, charge.name, charge.amount, processed_by]
            );
          }
        }

        const miscSumRes = await client.query(
          'SELECT COALESCE(SUM(amount), 0) AS total FROM booking_misc_charges WHERE booking_id = $1',
          [booking.id]
        );
        booking_misc_amount = Number(miscSumRes.rows[0]?.total || 0);

        await client.query(
          'UPDATE bookings SET misc_charges_amount = $1 WHERE id = $2',
          [booking_misc_amount, booking.id]
        );
      } else {
        booking_misc_amount = Number(booking.misc_charges_amount || 0);
      }
    } else if (sanitizedMiscCharges.length > 0) {
      // If there is no booking (walk-in), still track the misc charges for the transaction
      for (const charge of sanitizedMiscCharges) {
        booking_misc_amount += Number(charge.amount);
      }
    }

    // Calculate product total and update stock
    let product_amount = 0;
    // Handle new items array format (products and services)
    if (items && items.length > 0) {
      for (const item of items) {
        if (item.type === 'product' && item.product_id) {
          const productResult = await client.query(
            'SELECT name, price, stock_level, stock_by_size FROM products WHERE id = $1 FOR UPDATE',
            [item.product_id]
          );
          if (productResult.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json(notFoundResponse('Product', item.product_id));
          }
          const product = productResult.rows[0];

          if (item.size) {
            const stockBySize = product.stock_by_size || {};
            const sizeStock = Number(stockBySize[item.size]) || 0;

            if (sizeStock < item.quantity) {
              await client.query('ROLLBACK');
              return res.status(400).json(errorResponse(
                `Insufficient stock for product ${item.product_id} size ${item.size}`,
                'INSUFFICIENT_STOCK',
                400
              ));
            }

            // Deduct from size stock
            stockBySize[item.size] = sizeStock - item.quantity;

            // Update product with new size stock and total stock
            await client.query(
              'UPDATE products SET stock_by_size = $1, stock_level = stock_level - $2 WHERE id = $3',
              [stockBySize, item.quantity, item.product_id]
            );
          } else {
            // Fallback to general stock level if no size specified
            if (product.stock_level < item.quantity) {
              await client.query('ROLLBACK');
              return res.status(400).json(errorResponse(
                `Insufficient stock for product ${item.product_id}`,
                'INSUFFICIENT_STOCK',
                400
              ));
            }

            // Update stock
            await client.query(
              'UPDATE products SET stock_level = stock_level - $1 WHERE id = $2',
              [item.quantity, item.product_id]
            );
          }

          product_amount += Number(product.price) * Number(item.quantity);
        } else if (item.type === 'service' && item.service_id) {
          let resolved;
          try {
            resolved = await resolveServiceWithOption(client, item.service_id, item.option_id);
          } catch (error) {
            await client.query('ROLLBACK');
            return res.status(error.status || 400).json(errorResponse(error.message, error.code || 'INVALID_SERVICE_OPTION', error.status || 400));
          }

          if (!resolved) {
            await client.query('ROLLBACK');
            return res.status(404).json(notFoundResponse('Service', item.service_id));
          }

          // Use item.price if provided (manual override), otherwise the price of
          // the option chosen, or of the service when it has no options
          const unitPrice = item.price !== undefined
            ? Number(item.price)
            : Number(resolved.option ? resolved.option.price : resolved.service.price);

          if (unitPrice < 0) {
            await client.query('ROLLBACK');
            return res.status(400).json(errorResponse('Price cannot be negative', 'INVALID_PRICE', 400));
          }

          service_amount += unitPrice * Number(item.quantity);
        }
      }
    } else if (products && products.length > 0) {
      // Legacy products array format for backward compatibility
      for (const item of products) {
        const productResult = await client.query(
          'SELECT name, price, stock_level FROM products WHERE id = $1 FOR UPDATE',
          [item.product_id]
        );

        if (productResult.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json(notFoundResponse('Product', item.product_id));
        }

        const product = productResult.rows[0];

        if (product.stock_level < item.quantity) {
          await client.query('ROLLBACK');
          return res.status(400).json(errorResponse(
            `Insufficient stock for product ${item.product_id}`,
            'INSUFFICIENT_STOCK',
            400
          ));
        }

        product_amount += Number(product.price) * Number(item.quantity);

        await client.query(
          'UPDATE products SET stock_level = stock_level - $1 WHERE id = $2',
          [item.quantity, item.product_id]
        );
      }
    }
    // Compute amounts server-side
    let subtotal_amount = service_amount + product_amount + booking_misc_amount;
    let discount_amount = 0;
    let coupon_id = null;
    // Apply coupon if provided
    if (coupon_code && String(coupon_code).trim()) {
      const couponResult = await client.query(
        'SELECT * FROM coupons WHERE code = $1 AND is_active = true FOR UPDATE',
        [String(coupon_code).trim().toUpperCase()]
      );

      if (couponResult.rows.length > 0) {
        const coupon = couponResult.rows[0];
        const now = new Date();
        const withinFrom = !coupon.valid_from || new Date(coupon.valid_from) <= now;
        const withinUntil = !coupon.valid_until || new Date(coupon.valid_until) >= now;
        const underLimit = !coupon.usage_limit || Number(coupon.used_count || 0) < Number(coupon.usage_limit);
        const meetsMinOrder = !coupon.min_order_amount || subtotal_amount >= Number(coupon.min_order_amount);

        if (withinFrom && withinUntil && underLimit && meetsMinOrder) {
          coupon_id = coupon.id;
          if (coupon.discount_type === 'percentage') {
            discount_amount = subtotal_amount * (Number(coupon.discount_value || 0) / 100);
            if (coupon.max_discount_amount && discount_amount > Number(coupon.max_discount_amount)) {
              discount_amount = Number(coupon.max_discount_amount);
            }
          } else {
            discount_amount = Math.min(Number(coupon.discount_value || 0), subtotal_amount);
          }

          // Atomic coupon usage update to prevent race conditions
          const updateResult = await client.query(
            'UPDATE coupons SET used_count = used_count + 1 WHERE id = $1 AND (usage_limit IS NULL OR used_count < usage_limit) RETURNING *',
            [coupon.id]
          );
          if (updateResult.rows.length === 0) {
            discount_amount = 0;
            coupon_id = null;
          }
        }
      }
    }
    // VAT removed â€” totals are subtotal minus discount only
    const computed_total = Math.max(0, subtotal_amount - discount_amount);

    // Apply digital voucher if provided (supports partial & split payments)
    let appliedVoucher = null;
    let voucher_amount = 0;
    let new_voucher_balance = null;
    let net_payable = Number(computed_total.toFixed(2));

    if (voucher_code && String(voucher_code).trim()) {
      const normalizedVoucher = normalizeVoucherCode(voucher_code);
      const voucherRes = await client.query(
        'SELECT * FROM vouchers WHERE code = $1 FOR UPDATE',
        [normalizedVoucher]
      );
      const voucherRecord = voucherRes.rows[0];
      const vCheck = validateVoucherRecord(voucherRecord);
      if (!vCheck.valid) {
        await client.query('ROLLBACK');
        return res.status(400).json(errorResponse(vCheck.reason, 'INVALID_VOUCHER', 400));
      }

      appliedVoucher = voucherRecord;
      voucher_amount = Number(Math.min(Number(voucherRecord.remaining_balance), computed_total).toFixed(2));
      new_voucher_balance = Number((Number(voucherRecord.remaining_balance) - voucher_amount).toFixed(2));
      net_payable = Number(Math.max(0, computed_total - voucher_amount).toFixed(2));

      if (payment_method === 'voucher' && net_payable > 0) {
        await client.query('ROLLBACK');
        return res.status(400).json(errorResponse(
          `Voucher covers ₦${voucher_amount.toLocaleString()}. Remaining ₦${net_payable.toLocaleString()} must be paid with another method.`,
          'VOUCHER_INSUFFICIENT_BALANCE',
          400
        ));
      }

      await client.query(
        `UPDATE vouchers
         SET remaining_balance = $1,
             status = CASE WHEN $1 <= 0 THEN 'redeemed' ELSE status END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
        [new_voucher_balance, voucherRecord.id]
      );
    }

    // Determine payment status and transaction status BEFORE insertion
    let effectivePaymentStatus = payment_status;

    if (!effectivePaymentStatus) {
      if (payment_method === 'bank_transfer') {
        effectivePaymentStatus = 'pending';
      } else if (payment_method === 'paystack') {
        effectivePaymentStatus = 'pending'; // Paystack starts as pending until webhook confirms
      } else {
        effectivePaymentStatus = 'completed'; // Cash/Card/POS/Voucher defaults to completed
      }
    }

    const effectiveTransactionStatus = effectivePaymentStatus === 'completed' ? 'completed' : 'pending';

    // Create transaction
    const transactionNumber = `TXN-${Date.now()}`;
    const transactionResult = await client.query(
      `INSERT INTO pos_transactions
       (transaction_number, customer_name, customer_email, customer_phone, subtotal, discount_amount, total_amount, payment_method, payment_status, status, coupon_id, voucher_id, voucher_amount, created_by, booking_id, payment_reference)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
       RETURNING *`,
      [
        transactionNumber,
        booking?.customer_name || customer_info.name || null,
        booking?.customer_email || customer_info.email || null,
        booking?.customer_phone || customer_info.phone || null,
        subtotal_amount,
        discount_amount,
        net_payable,
        payment_method,
        effectivePaymentStatus,
        effectiveTransactionStatus,
        coupon_id,
        appliedVoucher?.id || null,
        voucher_amount,
        processed_by,
        booking?.id || null,
        payment_reference || null
      ]
    );

    const transaction = transactionResult.rows[0];

    // Log voucher redemption in ledger
    if (appliedVoucher && voucher_amount > 0) {
      await client.query(
        `INSERT INTO voucher_transactions (voucher_id, transaction_id, booking_id, action, amount, balance_after, note, performed_by)
         VALUES ($1, $2, $3, 'redeemed', $4, $5, $6, $7)`,
        [
          appliedVoucher.id,
          transaction.id,
          booking?.id || null,
          voucher_amount,
          new_voucher_balance,
          `POS checkout ${transactionNumber}`,
          processed_by
        ]
      );
    }

    // Log coupon usage if coupon was applied
    if (coupon_id && (booking?.customer_email || customer_info.email)) {
      const customerEmail = booking?.customer_email || customer_info.email;
      await client.query(
        'INSERT INTO coupon_usage (coupon_id, customer_email, used_at, transaction_id, discount_amount) VALUES ($1, $2, CURRENT_TIMESTAMP, $3, $4)',
        [coupon_id, customerEmail, transaction.id, discount_amount]
      );
    }

    // If there are misc charges and no booking (or even with booking), we should save them
    // For bookings, they are already inserted into misc_charges (booking_misc_charges) above.
    // For walk-ins (no booking), insert them into pos_misc_charges
    const savedMiscCharges = [];
    if (!booking && sanitizedMiscCharges.length > 0) {
      for (const charge of sanitizedMiscCharges) {
        const miscInsertRes = await client.query(
          'INSERT INTO pos_misc_charges (transaction_id, name, amount) VALUES ($1, $2, $3) RETURNING *',
          [transaction.id, charge.name, charge.amount]
        );
        savedMiscCharges.push(miscInsertRes.rows[0] || { transaction_id: transaction.id, name: charge.name, amount: charge.amount });
      }
    } else if (booking && sanitizedMiscCharges.length > 0) {
      savedMiscCharges.push(...sanitizedMiscCharges);
    }

    // Insert transaction items
    if (items && items.length > 0) {
      for (const item of items) {
        if (item.type === 'product' && item.product_id) {
          const productResult = await client.query(
            'SELECT name, price FROM products WHERE id = $1',
            [item.product_id]
          );
          const product = productResult.rows[0];

          await client.query(
            'INSERT INTO pos_transaction_items (transaction_id, product_id, product_name, quantity, unit_price, total_price, size) VALUES ($1, $2, $3, $4, $5, $6, $7)',
            [transaction.id, item.product_id, product.name, item.quantity, product.price, Number(item.quantity) * Number(product.price), item.size || null]
          );
        } else if (item.type === 'service' && item.service_id) {
          // Already checked and priced above
          const { service, option } = await resolveServiceWithOption(client, item.service_id, item.option_id);

          // Use item.price if provided (manual override), otherwise the price of
          // the option chosen, or of the service when it has no options
          const unitPrice = item.price !== undefined
            ? Number(item.price)
            : Number(option ? option.price : service.price);

          await client.query(
            `INSERT INTO pos_transaction_items (transaction_id, service_id, service_name, quantity, unit_price, total_price, service_duration, service_option_id, service_option_name)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              transaction.id, item.service_id, service.name, item.quantity, unitPrice,
              Number(item.quantity) * unitPrice,
              option ? option.duration : service.duration,
              option ? option.id : null,
              option ? option.name : null
            ]
          );
        }
      }
    } else if (products && products.length > 0) {
      for (const item of products) {
        const productResult = await client.query(
          'SELECT name, price FROM products WHERE id = $1',
          [item.product_id]
        );
        const product = productResult.rows[0];

        await client.query(
          'INSERT INTO pos_transaction_items (transaction_id, product_id, product_name, quantity, unit_price, total_price) VALUES ($1, $2, $3, $4, $5, $6)',
          [transaction.id, item.product_id, product.name, item.quantity, product.price, Number(item.quantity) * Number(product.price)]
        );
      }
    }

    // If booking exists, always update the total_amount (which includes products/services/misc charges)
    // If payment is completed, also update the payment status and completion flags
    if (booking) {
      if (effectivePaymentStatus === 'completed') {
        await client.query(
          `UPDATE bookings
           SET status = $1, payment_status = $2, payment_method = $3, payment_reference = $4,
               total_amount = $5, payment_date = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
           WHERE id = $6`,
          ['completed', 'completed', payment_method, payment_reference || null, computed_total, booking.id]
        );

        // Release assigned workers from this booking once completed so they don't remain stuck as 'busy'
        await releaseBookingWorkersOnComplete(client, booking.id, booking.worker_id);
      } else {
        // Pending payments (e.g. Paystack) will later be finalized by webhooks, but we record the accurate total now
        await client.query(
          `UPDATE bookings
           SET total_amount = $1, updated_at = CURRENT_TIMESTAMP
           WHERE id = $2`,
          [computed_total, booking.id]
        );
      }
    }

    await client.query('COMMIT');

    // Fire-and-forget digital voucher balance update email
    if (voucher_amount > 0 && appliedVoucher?.recipient_email) {
      sendVoucherRedemptionEmail(appliedVoucher.recipient_email, {
        code: appliedVoucher.code,
        amountUsed: voucher_amount,
        balanceAfter: new_voucher_balance,
        transactionNumber: transaction.transaction_number,
        recipientName: appliedVoucher.recipient_name
      }).catch((err) => console.warn('Could not send voucher redemption email:', err.message));
    }

    // Send receipt email if payment is completed and customer email is available
    if (effectivePaymentStatus === 'completed') {
      const recipientEmail = booking?.customer_email || customer_info?.email || transaction.customer_email;
      const recipientName = booking?.customer_name || customer_info?.name || transaction.customer_name || 'Valued Customer';

      let receiptItems = [];
      if (booking && service_amount > 0) {
        receiptItems.push({
          name: booking.service_name || 'Salon Service',
          quantity: 1,
          price: Number(service_amount)
        });
      }
      if (items && items.length > 0) {
        receiptItems.push(
          ...items.map((i) => ({
            name: i.name || i.product_name || i.service_name || (i.type === 'service' ? 'Salon Service' : 'Product'),
            quantity: Number(i.quantity || 1),
            price: Number(i.price || i.unit_price || 0)
          }))
        );
      } else if (products && products.length > 0) {
        receiptItems.push(
          ...products.map((p) => ({
            name: p.name || 'Product',
            quantity: Number(p.quantity || 1),
            price: Number(p.price || 0)
          }))
        );
      }
      if (!booking && sanitizedMiscCharges.length > 0) {
        for (const charge of sanitizedMiscCharges) {
          receiptItems.push({
            name: charge.name,
            quantity: 1,
            price: Number(charge.amount)
          });
        }
      } else if (booking_misc_amount > 0) {
        receiptItems.push({
          name: 'Additional / Misc Charges',
          quantity: 1,
          price: Number(booking_misc_amount)
        });
      }

      if (recipientEmail) {
        sendPOSTransactionEmail(
          recipientEmail,
          {
            customerName: recipientName,
            transactionId: transaction.id,
            items: receiptItems,
            totalAmount: net_payable,
            paymentMethod: payment_method || 'POS',
            bookingNumber: booking?.booking_number,
            includeReceipt: true
          }
        ).catch((emailErr) => {
          console.warn('Could not send POS checkout receipt email:', emailErr.message);
        });
      }
    }

    res.status(201).json(successResponse({
      ...transaction,
      misc_charges: savedMiscCharges,
      voucher_amount,
      net_payable,
      voucher_balance_after: new_voucher_balance,
      booking_updated: !!booking,
      new_booking_status: booking ? (effectivePaymentStatus === 'completed' ? 'completed' : booking.status) : null
    }, 'POS checkout completed successfully', 201));
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('POS checkout error:', error);
    res.status(400).json(errorResponse(error.message, 'POS_CHECKOUT_ERROR', 400));
  } finally {
    if (client) client.release();
  }
});
// Initialize Paystack payment
router.post('/payment/initialize', authenticate, async (req, res) => {
  const { email, amount, booking_number } = req.body;

  try {
    let metadata = {};
    if (booking_number) {
      const bookingResult = await query('SELECT id FROM bookings WHERE booking_number = $1', [booking_number]);
      if (bookingResult.rows.length > 0) {
        metadata.booking_id = bookingResult.rows[0].id;
        metadata.booking_number = booking_number;
      }
    }

    const response = await axios.post(
      'https://api.paystack.co/transaction/initialize',
      {
        email,
        amount: amount * 100, // Convert to kobo
        reference: `${booking_number}_${Date.now()}`,
        callback_url: `${process.env.FRONTEND_URL || 'https://www.vonnex2x.store'}/payment/callback`,
        metadata
      },
      {
        headers: {
          Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
          'Content-Type': 'application/json'
        }
      }
    );

    res.json(response.data);
  } catch (error) {
    console.error('POS payment initialization error:', error);
    res.status(400).json({
      success: false,
      error: 'Payment initialization failed',
      message: error.message,
      details: {
        reference: req.body.reference || 'N/A',
        error_type: error.name,
        stack_trace: process.env.NODE_ENV === 'development' ? error.stack : undefined
      }
    });
  }
});
// Verify Paystack payment
router.post('/payment/verify', authenticate, async (req, res) => {
  const { reference } = req.body;

  try {
    const response = await axios.get(
      `https://api.paystack.co/transaction/verify/${reference}`,
      {
        headers: {
          Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`
        }
      }
    );

    // Note: Database updates are handled by the dedicated webhook service (payment-webhooks.js)
    // to prevent race conditions. This endpoint only verifies the status with Paystack.

    res.json(response.data);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Get all POS transactions
router.get('/transactions', authenticate, authorize(['staff', 'manager', 'admin']), async (req, res) => {
  try {
    await ensurePosMiscChargesSchema();
    const { page = 1, limit = 20, start_date, end_date, staff_id, payment_status, search } = req.query;
    const offset = (page - 1) * limit;

    let queryString = `
      SELECT pt.*, u.name as staff_name, u.name as created_by_name, u.email as staff_email,
             v.name as verified_by_name,
             c.code as coupon_code, c.name as coupon_name, c.discount_type, c.discount_value,
             COALESCE(
               CASE
                 WHEN pt.booking_id IS NOT NULL THEN (
                   SELECT json_agg(json_build_object('id', bmc.id, 'name', bmc.name, 'amount', bmc.amount))
                   FROM booking_misc_charges bmc
                   WHERE bmc.booking_id = pt.booking_id
                 )
                 ELSE (
                   SELECT json_agg(json_build_object('id', pmc.id, 'name', pmc.name, 'amount', pmc.amount))
                   FROM pos_misc_charges pmc
                   WHERE pmc.transaction_id = pt.id
                 )
               END,
               '[]'::json
             ) as misc_charges
      FROM pos_transactions pt
      LEFT JOIN users u ON pt.created_by = u.id
      LEFT JOIN users v ON pt.verified_by = v.id
      LEFT JOIN coupons c ON pt.coupon_id = c.id
      WHERE 1=1
    `;

    const params = [];
    let paramIndex = 1;

    if (start_date) {
      queryString += ` AND (pt.created_at AT TIME ZONE 'Africa/Lagos')::date >= $${paramIndex}::date`;
      params.push(start_date);
      paramIndex++;
    }

    if (end_date) {
      queryString += ` AND (pt.created_at AT TIME ZONE 'Africa/Lagos')::date <= $${paramIndex}::date`;
      params.push(end_date);
      paramIndex++;
    }

    if (staff_id) {
      queryString += ` AND pt.created_by = $${paramIndex}`;
      params.push(staff_id);
      paramIndex++;
    }

    if (payment_status) {
      queryString += ` AND pt.payment_status = $${paramIndex}`;
      params.push(payment_status);
      paramIndex++;
    }

    if (search && String(search).trim()) {
      queryString += ` AND (
        COALESCE(pt.transaction_number, '') ILIKE $${paramIndex}
        OR COALESCE(pt.customer_name, '') ILIKE $${paramIndex}
        OR COALESCE(pt.customer_email, '') ILIKE $${paramIndex}
        OR COALESCE(pt.payment_reference, '') ILIKE $${paramIndex}
        OR CAST(pt.id AS TEXT) ILIKE $${paramIndex}
      )`;
      params.push(`%${String(search).trim()}%`);
      paramIndex++;
    }

    queryString += ` ORDER BY pt.created_at DESC LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`;
    params.push(limit, offset);

    const result = await query(queryString, params);

    // Get total count for pagination
    let countQueryString = `SELECT COUNT(*) FROM pos_transactions pt WHERE 1=1`;
    const countParams = [];
    let countParamIndex = 1;

    if (start_date) {
      countQueryString += ` AND (pt.created_at AT TIME ZONE 'Africa/Lagos')::date >= $${countParamIndex}::date`;
      countParams.push(start_date);
      countParamIndex++;
    }

    if (end_date) {
      countQueryString += ` AND (pt.created_at AT TIME ZONE 'Africa/Lagos')::date <= $${countParamIndex}::date`;
      countParams.push(end_date);
      countParamIndex++;
    }

    if (staff_id) {
      countQueryString += ` AND pt.created_by = $${countParamIndex}`;
      countParams.push(staff_id);
      countParamIndex++;
    }

    if (payment_status) {
      countQueryString += ` AND pt.payment_status = $${countParamIndex}`;
      countParams.push(payment_status);
      countParamIndex++;
    }

    if (search && String(search).trim()) {
      countQueryString += ` AND (
        COALESCE(pt.transaction_number, '') ILIKE $${countParamIndex}
        OR COALESCE(pt.customer_name, '') ILIKE $${countParamIndex}
        OR COALESCE(pt.customer_email, '') ILIKE $${countParamIndex}
        OR COALESCE(pt.payment_reference, '') ILIKE $${countParamIndex}
        OR CAST(pt.id AS TEXT) ILIKE $${countParamIndex}
      )`;
      countParams.push(`%${String(search).trim()}%`);
    }

    const countResult = await query(countQueryString, countParams);
    const total = parseInt(countResult.rows[0].count);

    res.json({
      transactions: result.rows,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / limit)
      }
    });
  } catch (error) {
    console.error('Get transactions error:', error);
    res.status(500).json({ error: error.message });
  }
});
// Get transactions pending payment verification
router.get('/transactions/pending-verification', authenticate, authorize(['manager', 'admin']), async (req, res) => {
  try {
    const { page = 1, limit = 20 } = req.query;
    const offset = (page - 1) * limit;
    const result = await query(`
      SELECT pt.*, u.name as staff_name, u.name as created_by_name, u.email as staff_email,
             v.name as verified_by_name,
             c.code as coupon_code,
             b.booking_number,
             COALESCE(pt.customer_name, b.customer_name) as customer_name,
             COALESCE(pt.customer_email, b.customer_email) as customer_email
      FROM pos_transactions pt
      LEFT JOIN users u ON pt.created_by = u.id
      LEFT JOIN users v ON pt.verified_by = v.id
      LEFT JOIN coupons c ON pt.coupon_id = c.id
      LEFT JOIN bookings b ON pt.booking_id = b.id
      WHERE pt.status != 'cancelled'
        AND (pt.payment_status = 'pending' OR (pt.status = 'pending' AND pt.payment_status IS NULL))
      ORDER BY pt.created_at DESC
      LIMIT $1 OFFSET $2
    `, [limit, offset]);
    // Get total count
    const countResult = await query(`
      SELECT COUNT(*)
      FROM pos_transactions pt
      WHERE pt.status != 'cancelled'
        AND (pt.payment_status = 'pending' OR (pt.status = 'pending' AND pt.payment_status IS NULL))
    `);
    const total = parseInt(countResult.rows[0].count);
    res.json({
      transactions: result.rows,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / limit)
      }
    });
  } catch (error) {
    console.error('Get pending verification transactions error:', error);
    res.status(500).json({ error: error.message });
  }
});
// Get single POS transaction with items
router.get('/transactions/:id', authenticate, authorize(['staff', 'manager', 'admin']), async (req, res) => {
  try {
    await ensurePosMiscChargesSchema();
    const { id } = req.params;
    // Validate UUID format to prevent accidental matches like 'pending-verification'
    if (!id || typeof id !== 'string' || !/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(id)) {
      return res.status(400).json({ error: 'Invalid transaction id format' });
    }

    // Get transaction details
    const transactionResult = await query(`
      SELECT pt.*, u.name as staff_name, u.email as staff_email,
             v.name as verified_by_name,
             c.code as coupon_code, c.name as coupon_name, c.discount_type, c.discount_value
      FROM pos_transactions pt
      LEFT JOIN users u ON pt.created_by = u.id
      LEFT JOIN users v ON pt.verified_by = v.id
      LEFT JOIN coupons c ON pt.coupon_id = c.id
      WHERE pt.id = $1
    `, [id]);

    if (transactionResult.rows.length === 0) {
      return res.status(404).json({ error: 'Transaction not found' });
    }

    const transaction = transactionResult.rows[0];

    // Get transaction items (both products and services)
    // FIX: Using alias for ambiguous columns like id, name, created_at
    const itemsResult = await query(`
      SELECT 
        pti.id,
        pti.transaction_id,
        pti.product_id,
        pti.service_id,
        pti.product_name,
        COALESCE(pti.service_name, s.name) as service_name,
        pti.service_option_id,
        pti.service_option_name,
        pti.quantity,
        pti.size,
        pti.unit_price,
        pti.total_price,
        pti.created_at,
        p.sku, 
        p.category, 
        COALESCE(pti.service_duration, s.duration) as service_duration
      FROM pos_transaction_items pti
      LEFT JOIN products p ON pti.product_id = p.id
      LEFT JOIN services s ON pti.service_id = s.id
      WHERE pti.transaction_id = $1
    `, [id]);

    transaction.items = itemsResult.rows;

    // Get miscellaneous charges (from booking_misc_charges or pos_misc_charges)
    if (transaction.booking_id) {
      const miscChargesResult = await query(`
        SELECT * FROM booking_misc_charges
        WHERE booking_id = $1
      `, [transaction.booking_id]);
      transaction.misc_charges = miscChargesResult.rows;
    } else {
      const posMiscChargesResult = await query(`
        SELECT * FROM pos_misc_charges
        WHERE transaction_id = $1
      `, [id]);
      transaction.misc_charges = posMiscChargesResult.rows;
    }

    res.json(transaction);
  } catch (error) {
    console.error('Get transaction error:', error);
    res.status(500).json({ error: error.message });
  }
});
// Manual payment verification by manager/admin
router.post('/transactions/:id/verify-payment', authenticate, authorize(['manager', 'admin']), async (req, res) => {
  const { id } = req.params;
  const { payment_reference, payment_method, notes } = req.body;
  const verified_by = req.user.id;
  const trimmedRef = typeof payment_reference === 'string' ? payment_reference.trim() : '';

  if (!id || typeof id !== 'string' || !/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(id)) {
    return res.status(400).json({ error: 'Invalid transaction id format' });
  }
  if (!trimmedRef) {
    return res.status(400).json({ error: 'Payment reference is required' });
  }

  let client;
  try {
    client = await getClient();
    await client.query('BEGIN');

    // Lock the transaction row
    const transactionResult = await client.query(`
      SELECT pt.*, u.name as staff_name
      FROM pos_transactions pt
      LEFT JOIN users u ON pt.created_by = u.id
      WHERE pt.id = $1
      FOR UPDATE OF pt
    `, [id]);
    if (transactionResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Transaction not found' });
    }
    const transaction = transactionResult.rows[0];
    if (transaction.status === 'cancelled') {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Cannot verify a cancelled transaction' });
    }
    if (transaction.status === 'completed' && transaction.payment_status === 'completed') {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Transaction payment already verified' });
    }

    const dupRef = await client.query(
      `SELECT id FROM pos_transactions
       WHERE LOWER(TRIM(payment_reference)) = LOWER($1)
         AND id != $2
         AND status != 'cancelled'
       LIMIT 1`,
      [trimmedRef, id]
    );
    if (dupRef.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Payment reference is already used by another transaction', code: 'DUPLICATE_PAYMENT_REFERENCE' });
    }

    const resolvedMethod = payment_method || transaction.payment_method || 'card';

    // Update transaction with manual verification
    const updateResult = await client.query(`
      UPDATE pos_transactions
      SET
        payment_status = 'completed',
        payment_method = $1,
        payment_reference = $2,
        status = 'completed',
        verified_by = $3,
        verification_notes = $4,
        verified_at = CURRENT_TIMESTAMP,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = $5
      RETURNING *
    `, [resolvedMethod, trimmedRef, verified_by, notes || null, id]);
    const updatedTransaction = updateResult.rows[0];

    // If attached to a booking, mark booking completed and release busy workers
    if (transaction.booking_id) {
      const bookingRes = await client.query(
        `UPDATE bookings
         SET
           status = 'completed',
           payment_status = 'completed',
           payment_method = $1,
           payment_reference = $2,
           payment_date = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
         WHERE id = $3
         RETURNING worker_id`,
        [resolvedMethod, trimmedRef, transaction.booking_id]
      );
      const primaryWorkerId = bookingRes.rows[0]?.worker_id || null;
      await releaseBookingWorkersOnComplete(client, transaction.booking_id, primaryWorkerId);
    }

    const verifierResult = await client.query('SELECT name FROM users WHERE id = $1', [verified_by]);
    const verifier_name = verifierResult.rows[0]?.name || 'Unknown';
    await client.query('COMMIT');

    console.log(`Transaction ${id} payment verified manually by ${verifier_name}`);
    res.json({
      message: 'Payment verified successfully',
      transaction: {
        ...updatedTransaction,
        verified_by_name: verifier_name
      }
    });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Manual payment verification error:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Manual payment verification failed',
      message: error.message,
      details: {
        transaction_id: id,
        error_type: error.name,
        stack_trace: process.env.NODE_ENV === 'development' ? error.stack : undefined
      }
    });
  } finally {
    if (client) client.release();
  }
});
// (Route moved above the dynamic :id route to prevent shadowing)

// Refunds are disabled per salon policy (no refunds)
router.post('/transactions/:id/refund', authenticate, authorize(['manager', 'admin']), async (req, res) => {
  return res.status(403).json(
    errorResponse('Refunds are disabled per Vonne X2X salon policy.', 'REFUNDS_DISABLED', 403)
  );
});

// Legacy refund block removed per no-refunds salon policy.
/*
router.post('/transactions/:id/refund-disabled', authenticate, authorize(['manager', 'admin']), async (req, res) => {
  const { id } = req.params;
  const { reason, refund_type = 'full' } = req.body;
  const processed_by = req.user.id;

  // Validate UUID before starting a transaction
  if (!id || typeof id !== 'string' || !/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(id)) {
    return res.status(400).json({ error: 'Invalid transaction id format' });
  }

  const client = await getClient();
  try {
    await client.query('BEGIN');

    // Get and lock the original transaction
    const txnResult = await client.query(
      'SELECT * FROM pos_transactions WHERE id = $1 FOR UPDATE',
      [id]
    );

    if (txnResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Transaction not found' });
    }

    const originalTxn = txnResult.rows[0];

    // Check if already refunded
    if (originalTxn.status === 'refunded' || originalTxn.payment_status === 'refunded') {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Transaction has already been refunded' });
    }

    // Check if transaction was completed
    if (originalTxn.payment_status !== 'completed') {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Only completed transactions can be refunded' });
    }

    // Get original transaction items to restore stock
    const itemsResult = await client.query(
      'SELECT * FROM pos_transaction_items WHERE transaction_id = $1',
      [id]
    );

    // Restore product stock
    for (const item of itemsResult.rows) {
      if (item.product_id) {
        if (item.size) {
          // Restore size-specific stock
          const productResult = await client.query(
            'SELECT stock_by_size FROM products WHERE id = $1 FOR UPDATE',
            [item.product_id]
          );
          if (productResult.rows.length > 0) {
            const stockBySize = productResult.rows[0].stock_by_size || {};
            stockBySize[item.size] = (Number(stockBySize[item.size]) || 0) + item.quantity;
            await client.query(
              'UPDATE products SET stock_by_size = $1, stock_level = stock_level + $2 WHERE id = $3',
              [stockBySize, item.quantity, item.product_id]
            );
          }
        } else {
          await client.query(
            'UPDATE products SET stock_level = stock_level + $1 WHERE id = $2',
            [item.quantity, item.product_id]
          );
        }
      }
    }

    // Mark original transaction as refunded
    await client.query(
      `UPDATE pos_transactions
       SET status = 'refunded',
           payment_status = 'refunded',
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1`,
      [id]
    );

    // Create refund transaction record
    const refundNumber = `REF-${Date.now()}`;
    const refundResult = await client.query(
      `INSERT INTO pos_transactions
       (transaction_number, customer_name, customer_email, customer_phone, subtotal, discount_amount, total_amount, payment_method, payment_status, status, created_by, booking_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING *`,
      [
        refundNumber,
        originalTxn.customer_name,
        originalTxn.customer_email,
        originalTxn.customer_phone,
        -originalTxn.subtotal,
        -originalTxn.discount_amount,
        -originalTxn.total_amount,
        originalTxn.payment_method,
        'refunded',
        'refunded',
        processed_by,
        originalTxn.booking_id
      ]
    );

    // Log the refund in audit log
    await client.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, created_at)
       VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP)`,
      [
        processed_by,
        'refund',
        'pos_transaction',
        id,
        JSON.stringify({
          original_transaction: originalTxn.transaction_number,
          refund_transaction: refundNumber,
          amount: originalTxn.total_amount,
          reason: reason || 'No reason provided',
          refund_type
        })
      ]
    );

    // If there was a linked booking, update its status
    if (originalTxn.booking_id) {
      await client.query(
        `UPDATE bookings
         SET payment_status = 'refunded',
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [originalTxn.booking_id]
      );
    }

    await client.query('COMMIT');

    res.json(successResponse({
      refund: refundResult.rows[0],
      original_transaction_id: id,
      stock_restored: true
    }, 'Refund processed successfully'));

  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Refund error:', error);
    res.status(400).json(errorResponse(error.message, 'REFUND_ERROR', 400));
  } finally {
    client.release();
  }
});
*/

// Cancel / Void a pending POS transaction and restore stock + any deducted voucher credit
router.post('/transactions/:id/cancel', authenticate, authorize(['staff', 'manager', 'admin']), async (req, res) => {
  const { id } = req.params;
  if (!id || typeof id !== 'string' || !/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(id)) {
    return res.status(400).json(errorResponse('Invalid transaction id format', 'INVALID_TRANSACTION_ID', 400));
  }

  let client;
  try {
    client = await getClient();
    await client.query('BEGIN');
    const { reason = 'Cancelled by cashier' } = req.body;

    const txnResult = await client.query('SELECT * FROM pos_transactions WHERE id = $1 FOR UPDATE', [id]);
    if (txnResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json(errorResponse('Transaction not found', 'NOT_FOUND', 404));
    }

    const txn = txnResult.rows[0];
    if (txn.status === 'cancelled') {
      await client.query('ROLLBACK');
      return res.status(400).json(errorResponse('Transaction is already cancelled', 'ALREADY_CANCELLED', 400));
    }
    if (txn.payment_status === 'completed') {
      await client.query('ROLLBACK');
      return res.status(400).json(errorResponse('Completed transactions cannot be cancelled (no-refund policy)', 'CANNOT_CANCEL_COMPLETED', 400));
    }

    // Restore stock for any items
    const itemsResult = await client.query('SELECT * FROM pos_transaction_items WHERE transaction_id = $1', [id]);
    for (const item of itemsResult.rows) {
      if (item.product_id) {
        if (item.size) {
          const prodResult = await client.query('SELECT stock_by_size FROM products WHERE id = $1 FOR UPDATE', [item.product_id]);
          if (prodResult.rows.length > 0) {
            const stockBySize = prodResult.rows[0].stock_by_size || {};
            stockBySize[item.size] = (Number(stockBySize[item.size]) || 0) + item.quantity;
            await client.query(
              'UPDATE products SET stock_by_size = $1, stock_level = stock_level + $2 WHERE id = $3',
              [stockBySize, item.quantity, item.product_id]
            );
          }
        } else {
          await client.query(
            'UPDATE products SET stock_level = stock_level + $1 WHERE id = $2',
            [item.quantity, item.product_id]
          );
        }
      }
    }

    // Restore any voucher credit deducted on this unpaid pending transaction
    let voucherRestored = false;
    const deductedVoucherAmount = Number(txn.voucher_amount || 0);
    if (txn.voucher_id && deductedVoucherAmount > 0) {
      const vRes = await client.query('SELECT * FROM vouchers WHERE id = $1 FOR UPDATE', [txn.voucher_id]);
      if (vRes.rows.length > 0) {
        const voucher = vRes.rows[0];
        const restoredBalance = Number(
          Math.min(Number(voucher.initial_balance), Number(voucher.remaining_balance) + deductedVoucherAmount).toFixed(2)
        );
        const restoredStatus = voucher.status === 'redeemed' && restoredBalance > 0 ? 'active' : voucher.status;
        await client.query(
          `UPDATE vouchers SET remaining_balance = $1, status = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
          [restoredBalance, restoredStatus, voucher.id]
        );
        await client.query(
          `INSERT INTO voucher_transactions (voucher_id, transaction_id, booking_id, action, amount, balance_after, note, performed_by)
           VALUES ($1, $2, $3, 'reversed', $4, $5, $6, $7)`,
          [
            voucher.id,
            txn.id,
            txn.booking_id || null,
            deductedVoucherAmount,
            restoredBalance,
            `Pending transaction ${txn.transaction_number} cancelled: ${reason}`,
            req.user.id
          ]
        );
        voucherRestored = true;
      }
    }

    // Restore coupon usage if applied
    if (txn.coupon_id) {
      await client.query(
        'UPDATE coupons SET used_count = GREATEST(0, used_count - 1), updated_at = CURRENT_TIMESTAMP WHERE id = $1',
        [txn.coupon_id]
      );
      await client.query(
        `DELETE FROM coupon_usage
         WHERE id = (
           SELECT id FROM coupon_usage
           WHERE coupon_id = $1 AND transaction_id = $2
           LIMIT 1
         )`,
        [txn.coupon_id, txn.id]
      );
    }

    // Mark cancelled
    await client.query(
      `UPDATE pos_transactions 
       SET status = 'cancelled', 
           payment_status = 'failed', 
           notes = COALESCE(notes, '') || $1, 
           updated_at = NOW() 
       WHERE id = $2`,
      [` [Cancelled: ${reason}]`, id]
    );

    // Log void audit trail inside a SAVEPOINT so audit logging can never abort the transaction
    await client.query('SAVEPOINT audit_log_sp');
    try {
      await client.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip_address)
         VALUES ($1, 'void', 'pos_transaction', $2, $3, $4)`,
        [
          req.user.id,
          txn.id,
          JSON.stringify({
            previous_status: txn.status,
            previous_payment_status: txn.payment_status,
            voucher_amount: deductedVoucherAmount,
            status: 'cancelled',
            reason,
            voucher_restored: voucherRestored
          }),
          req.ip || null
        ]
      );
      await client.query('RELEASE SAVEPOINT audit_log_sp');
    } catch (auditErr) {
      await client.query('ROLLBACK TO SAVEPOINT audit_log_sp').catch(() => {});
      console.warn('POS cancel audit log skipped:', auditErr.message);
    }

    // If attached to a booking that is still pending payment, reset booking
    if (txn.booking_id) {
      await client.query(
        `UPDATE bookings SET payment_status = 'pending', updated_at = NOW() WHERE id = $1 AND payment_status != 'completed'`,
        [txn.booking_id]
      );
    }

    await client.query('COMMIT');
    res.json(
      successResponse(
        { transaction_id: id, status: 'cancelled', stock_restored: true, voucher_restored: voucherRestored },
        voucherRestored
          ? 'Transaction cancelled, inventory and voucher balance restored'
          : 'Transaction cancelled and inventory restored'
      )
    );
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Cancel transaction error:', err);
    res.status(500).json(errorResponse(err.message, 'CANCEL_ERROR', 500));
  } finally {
    if (client) client.release();
  }
});

export default router;
