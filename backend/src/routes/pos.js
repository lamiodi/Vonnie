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
const router = express.Router();
// Create POS transaction
router.post('/transaction', authenticate, authorize(['staff', 'manager', 'admin']), async (req, res) => {
  const client = await getClient();

  try {
    await client.query('BEGIN');

    const {
      booking_number,
      products = [],
      items = [],
      coupon_code,
      staff_id,
      payment_method = 'cash',
      payment_status = 'completed',
      payment_reference
    } = req.body;

    // Validate required fields
    if (staff_id) {
      const staffValidation = validateRequiredFields({ staff_id }, ['staff_id']);
      if (!staffValidation.isValid) {
        console.error('Invalid staff_id format');
        await client.query('ROLLBACK');
        return res.status(400).json(validationErrorResponse(staffValidation.missingFields, 'Missing required fields'));
      }
    }

    // Validate items format if provided
    if (items && items.length > 0) {
      for (const item of items) {
        if (!item.type || !['product', 'service'].includes(item.type)) {
          console.error('Invalid item type in transaction:', item);
          await client.query('ROLLBACK');
          return res.status(400).json(errorResponse('Invalid item type. Must be "product" or "service"', 'INVALID_ITEM_TYPE', 400));
        }
        if (!item.quantity || item.quantity <= 0) {
          await client.query('ROLLBACK');
          return res.status(400).json(errorResponse('Item quantity must be greater than 0', 'INVALID_ITEM_QUANTITY', 400));
        }
        if (item.type === 'product' && !item.product_id) {
          await client.query('ROLLBACK');
          return res.status(400).json(errorResponse('Product items must have product_id', 'MISSING_PRODUCT_ID', 400));
        }
        if (item.type === 'service' && !item.service_id) {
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

    let booking = null;
    let service_amount = 0;

    // Get booking if provided
    if (booking_number) {
      const bookingResult = await client.query(
        `SELECT b.*, s.name as service_name, s.price as service_price
         FROM bookings b
         LEFT JOIN services s ON b.service_id = s.id
         WHERE b.booking_number = $1`,
        [booking_number]
      );

      if (bookingResult.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json(notFoundResponse('Booking', booking_number));
      }

      booking = bookingResult.rows[0];

      // Validate booking status for POS transactions
      const allowedStatusesForPOS = ['scheduled', 'in-progress', 'completed'];
      if (!allowedStatusesForPOS.includes(booking.status)) {
        console.error(`Invalid booking status for POS transaction: ${booking.status}`);
        await client.query('ROLLBACK');
        return res.status(400).json(errorResponse(
          `Booking cannot be processed. Current status: ${booking.status}. Only bookings with status 'scheduled', 'in-progress', or 'completed' can be processed through POS.`,
          'INVALID_BOOKING_STATUS',
          400
        ));
      }

      service_amount = Number(booking.service_price || 0) + Number(booking.misc_charges_amount || 0);
    }

    // Calculate product total and update stock
    let product_amount = 0;

    // Handle new items array format (products and services)
    if (items && items.length > 0) {
      for (const item of items) {
        if (item.type === 'product' && item.product_id) {
          const productResult = await client.query(
            'SELECT price, stock_level, stock_by_size FROM products WHERE id = $1 FOR UPDATE',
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
            // Fallback to general stock level if no size specified (legacy behavior or non-sized products)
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

          product_amount += product.price * item.quantity;
        } else if (item.type === 'service' && item.service_id) {
          const serviceResult = await client.query(
            'SELECT name, price, duration FROM services WHERE id = $1',
            [item.service_id]
          );

          if (serviceResult.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json(notFoundResponse('Service', item.service_id));
          }

          const service = serviceResult.rows[0];
          // Use item.price if provided (manual override), otherwise use service price
          const unitPrice = item.price !== undefined ? Number(item.price) : Number(service.price);

          if (unitPrice < 0) {
            await client.query('ROLLBACK');
            return res.status(400).json(errorResponse('Price cannot be negative', 'INVALID_PRICE', 400));
          }

          service_amount += unitPrice * item.quantity;
        }
      }
    } else {
      // Handle legacy products array format for backward compatibility
      for (const item of products) {
        const productResult = await client.query(
          'SELECT price, stock_level FROM products WHERE id = $1 FOR UPDATE',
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

        product_amount += product.price * item.quantity;

        // Update stock
        await client.query(
          'UPDATE products SET stock_level = stock_level - $1 WHERE id = $2',
          [item.quantity, item.product_id]
        );
      }
    }

    let total_amount = service_amount + product_amount;
    let discount_amount = 0;
    let coupon_id = null;

    // Apply coupon if provided
    if (coupon_code) {
      const couponResult = await client.query(
        'SELECT * FROM coupons WHERE code = $1 AND is_active = true FOR UPDATE',
        [coupon_code]
      );

      if (couponResult.rows.length > 0) {
        const coupon = couponResult.rows[0];
        coupon_id = coupon.id;

        if (coupon.expiry_date > new Date() && coupon.used_count < coupon.usage_limit) {
          if (coupon.discount_percentage) {
            discount_amount = total_amount * (coupon.discount_percentage / 100);
          } else if (coupon.fixed_amount) {
            discount_amount = coupon.fixed_amount;
          }

          total_amount -= discount_amount;

          // Atomic coupon usage update to prevent race conditions
          const updateResult = await client.query(
            'UPDATE coupons SET used_count = used_count + 1 WHERE id = $1 AND used_count < usage_limit RETURNING *',
            [coupon.id]
          );
          if (updateResult.rows.length === 0) {
            discount_amount = 0;
            coupon_id = null;
          }
        }
      }
    }

    // Create transaction
    const transactionNumber = `TXN-${Date.now()}`;
    const transactionResult = await client.query(
      `INSERT INTO pos_transactions
       (transaction_number, customer_name, customer_email, customer_phone, subtotal, discount_amount, total_amount, payment_method, payment_status, payment_reference, coupon_id, created_by, booking_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING *`,
      [
        transactionNumber,
        booking?.customer_name,
        booking?.customer_email,
        booking?.customer_phone,
        total_amount,
        discount_amount,
        total_amount,
        payment_method,
        payment_status,
        payment_reference || null,
        coupon_id,
        staff_id,
        booking?.id || null
      ]
    );

    const transaction = transactionResult.rows[0];

    // Log coupon usage if coupon was applied
    if (coupon_id && booking?.customer_email) {
      await client.query(
        'INSERT INTO coupon_usage (coupon_id, customer_email, used_at, transaction_id, discount_amount) VALUES ($1, $2, CURRENT_TIMESTAMP, $3, $4)',
        [coupon_id, booking.customer_email, transaction.id, discount_amount]
      );
    }

    // Insert transaction items (products and services)
    if (items && items.length > 0) {
      for (const item of items) {
        if (item.type === 'product' && item.product_id) {
          // Get product details
          const productResult = await client.query(
            'SELECT name, price FROM products WHERE id = $1',
            [item.product_id]
          );
          const product = productResult.rows[0];

          await client.query(
            'INSERT INTO pos_transaction_items (transaction_id, product_id, product_name, quantity, unit_price, total_price, size) VALUES ($1, $2, $3, $4, $5, $6, $7)',
            [transaction.id, item.product_id, product.name, item.quantity, product.price, item.quantity * product.price, item.size || null]
          );
        } else if (item.type === 'service' && item.service_id) {
          // Get service details
          const serviceResult = await client.query(
            'SELECT name, price, duration FROM services WHERE id = $1',
            [item.service_id]
          );
          const service = serviceResult.rows[0];

          await client.query(
            'INSERT INTO pos_transaction_items (transaction_id, service_id, service_name, quantity, unit_price, total_price, service_duration) VALUES ($1, $2, $3, $4, $5, $6, $7)',
            [transaction.id, item.service_id, service.name, item.quantity, service.price, item.quantity * service.price, service.duration]
          );
        }
      }
    } else if (products.length > 0) {
      // Handle legacy products array format for backward compatibility
      for (const item of products) {
        // Get product details for name
        const productResult = await client.query(
          'SELECT name, price FROM products WHERE id = $1',
          [item.product_id]
        );
        const product = productResult.rows[0];

        await client.query(
          'INSERT INTO pos_transaction_items (transaction_id, product_id, product_name, quantity, unit_price, total_price) VALUES ($1, $2, $3, $4, $5, $6)',
          [transaction.id, item.product_id, product.name, item.quantity, product.price, item.quantity * product.price]
        );
      }
    }

    await client.query('COMMIT');

    // Convert total_amount to number for formatting
    const formattedTotalAmount = Number(transaction.total_amount);

    // Update booking status to completed if this was a booking transaction
    if (booking) {
      await client.query(
        'UPDATE bookings SET status = $1, payment_status = $2, total_amount = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $4',
        ['completed', 'completed', total_amount, booking.id]
      );

      // Send completion notification using unified payment confirmation
      if (booking) {
        await sendPaymentConfirmation(
          booking.customer_email,
          {
            bookingNumber: booking.booking_number,
            customerName: booking.customer_name,
            amount: formattedTotalAmount,
            paymentMethod: 'POS transaction',
            source: 'pos'
          }
        );
      }
    }

    // Build receipt items list (supports both items and products formats)
    let receiptItems = [];
    if (items && items.length > 0) {
      receiptItems = items.map(i => ({
        name: i.name || i.product_name || i.service_name || (i.type === 'service' ? 'Salon Service' : 'Product'),
        amount: Number(i.price || i.unit_price || 0) * Number(i.quantity || 1)
      }));
    } else if (products && products.length > 0) {
      receiptItems = products.map(p => ({
        name: p.name || 'Product',
        amount: Number(p.price || 0) * Number(p.quantity || 1)
      }));
    }

    const receiptEmail = booking?.customer_email || transaction.customer_email;
    const recipientName = booking?.customer_name || transaction.customer_name || 'Valued Customer';

    // Send receipt email using unified POS transaction function
    if (receiptEmail) {
      try {
        await sendPOSTransactionEmail(
          receiptEmail,
          {
            customerName: recipientName,
            transactionId: transaction.id,
            items: receiptItems,
            totalAmount: formattedTotalAmount,
            paymentMethod: payment_method || 'POS',
            bookingNumber: booking?.booking_number,
            includeReceipt: true
          }
        );
      } catch (emailErr) {
        console.warn('Could not send POS receipt email:', emailErr.message);
      }
    }

    res.status(201).json(successResponse({
      ...transaction,
      booking_updated: !!booking,
      new_booking_status: booking ? 'completed' : null
    }, 'POS transaction created successfully', 201));

  } catch (error) {
    await client.query('ROLLBACK');
    console.error('POS transaction error:', error);
    res.status(400).json(errorResponse(error.message, 'POS_TRANSACTION_ERROR', 400));
  } finally {
    client.release();
  }
});
// Unified POS checkout endpoint to match frontend API_ENDPOINTS.POS_CHECKOUT
// Accepts mixed items (products/services), optional booking_number, coupon_code, and payment details
router.post('/checkout', authenticate, authorize(['staff', 'manager', 'admin']), async (req, res) => {
  console.log('POS Checkout Request Body:', JSON.stringify(req.body, null, 2));
  await ensureVoucherSchema();
  const client = await getClient();
  try {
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

    // Validate and sanitize customer info if provided
    if (customer_info.email && !/^[\w\.-]+@[\w\.-]+\.\w+$/.test(customer_info.email)) {
      await client.query('ROLLBACK');
      return res.status(400).json(errorResponse('Invalid customer email format', 'INVALID_CUSTOMER_EMAIL', 400));
    }

    // Sanitize customer info to prevent excessively long inputs
    if (customer_info.name) customer_info.name = String(customer_info.name).trim().slice(0, 100);
    if (customer_info.email) customer_info.email = String(customer_info.email).trim().slice(0, 255).toLowerCase();
    if (customer_info.phone) customer_info.phone = String(customer_info.phone).trim().slice(0, 20);

    let booking = null;
    let service_amount = 0;
    // Get booking if provided
    if (booking_number) {
      const bookingResult = await client.query(
        `SELECT b.*, 
                (SELECT string_agg(s.name, ', ') FROM booking_services bs JOIN services s ON bs.service_id = s.id WHERE bs.booking_id = b.id) as service_name,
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
      service_amount = Number(booking.service_price || 0);
    }
    let booking_misc_amount = 0;
    if (booking) {
      booking_misc_amount = Number(booking.misc_charges_amount || 0);

      // Handle NEW misc charges being added at POS (manager/admin only)
      if (misc_charges && misc_charges.length > 0) {
        for (const charge of misc_charges) {
          // If the charge is newly added (e.g. from POS), we save it to the database
          if (!charge.id) {
            await client.query(
              'INSERT INTO booking_misc_charges (booking_id, name, amount, created_by) VALUES ($1, $2, $3, $4)',
              [booking.id, charge.name, charge.amount, processed_by]
            );
            booking_misc_amount += Number(charge.amount);
          }
        }

        // Update the booking's total misc charges amount
        await client.query(
          'UPDATE bookings SET misc_charges_amount = $1 WHERE id = $2',
          [booking_misc_amount, booking.id]
        );
      }
    } else if (misc_charges && misc_charges.length > 0) {
      // If there is no booking (walk-in), still track the misc charges for the transaction
      for (const charge of misc_charges) {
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
          const serviceResult = await client.query(
            'SELECT name, price, duration FROM services WHERE id = $1',
            [item.service_id]
          );

          if (serviceResult.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json(notFoundResponse('Service', item.service_id));
          }

          const service = serviceResult.rows[0];
          // Use item.price if provided (manual override), otherwise use service price
          const unitPrice = item.price !== undefined ? Number(item.price) : Number(service.price);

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
    if (coupon_code) {
      const couponResult = await client.query(
        'SELECT * FROM coupons WHERE code = $1 AND is_active = true FOR UPDATE',
        [coupon_code]
      );

      if (couponResult.rows.length > 0) {
        const coupon = couponResult.rows[0];
        coupon_id = coupon.id;

        const now = new Date();
        if (coupon.expiry_date > now && coupon.used_count < coupon.usage_limit) {
          if (coupon.discount_percentage) {
            discount_amount = subtotal_amount * (coupon.discount_percentage / 100);
          } else if (coupon.fixed_amount) {
            discount_amount = Number(coupon.fixed_amount);
          }

          // Atomic coupon usage update to prevent race conditions
          const updateResult = await client.query(
            'UPDATE coupons SET used_count = used_count + 1 WHERE id = $1 AND used_count < usage_limit RETURNING *',
            [coupon.id]
          );
          if (updateResult.rows.length === 0) {
            discount_amount = 0;
            coupon_id = null;
          }
        }
      }
    }
    // VAT removed — totals are subtotal minus discount only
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
    if (!booking && misc_charges && misc_charges.length > 0) {
      for (const charge of misc_charges) {
        await client.query(
          'INSERT INTO pos_misc_charges (transaction_id, name, amount) VALUES ($1, $2, $3)',
          [transaction.id, charge.name, charge.amount]
        );
      }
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
          const serviceResult = await client.query(
            'SELECT name, price, duration FROM services WHERE id = $1',
            [item.service_id]
          );
          const service = serviceResult.rows[0];

          // Use item.price if provided (manual override), otherwise use service price
          const unitPrice = item.price !== undefined ? Number(item.price) : Number(service.price);

          await client.query(
            'INSERT INTO pos_transaction_items (transaction_id, service_id, service_name, quantity, unit_price, total_price, service_duration) VALUES ($1, $2, $3, $4, $5, $6, $7)',
            [transaction.id, item.service_id, service.name, item.quantity, unitPrice, Number(item.quantity) * unitPrice, service.duration]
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
      if (items && items.length > 0) {
        receiptItems = items.map(i => ({
          name: i.name || i.product_name || i.service_name || (i.type === 'service' ? 'Salon Service' : 'Product'),
          amount: Number(i.price || i.unit_price || 0) * Number(i.quantity || 1)
        }));
      } else if (products && products.length > 0) {
        receiptItems = products.map(p => ({
          name: p.name || 'Product',
          amount: Number(p.price || 0) * Number(p.quantity || 1)
        }));
      }

      if (recipientEmail) {
        try {
          await sendPOSTransactionEmail(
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
          );
        } catch (emailErr) {
          console.warn('Could not send POS checkout receipt email:', emailErr.message);
        }
      }
    }

    res.status(201).json(successResponse({
      ...transaction,
      voucher_amount,
      net_payable,
      voucher_balance_after: new_voucher_balance,
      booking_updated: !!booking,
      new_booking_status: booking ? (effectivePaymentStatus === 'completed' ? 'completed' : booking.status) : null
    }, 'POS checkout completed successfully', 201));
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('POS checkout error:', error);
    res.status(400).json(errorResponse(error.message, 'POS_CHECKOUT_ERROR', 400));
  } finally {
    client.release();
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
        callback_url: `${process.env.FRONTEND_URL}/payment/callback`,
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
    const { page = 1, limit = 20, start_date, end_date, staff_id } = req.query;
    const offset = (page - 1) * limit;

    let queryString = `
      SELECT pt.*, u.name as staff_name, u.name as created_by_name, u.email as staff_email,
             v.name as verified_by_name,
             c.code as coupon_code, c.name as coupon_name, c.discount_type, c.discount_value
      FROM pos_transactions pt
      LEFT JOIN users u ON pt.created_by = u.id
      LEFT JOIN users v ON pt.verified_by = v.id
      LEFT JOIN coupons c ON pt.coupon_id = c.id
      WHERE 1=1
    `;

    const params = [];
    let paramIndex = 1;

    if (start_date) {
      queryString += ` AND pt.created_at >= $${paramIndex}`;
      params.push(start_date);
      paramIndex++;
    }

    if (end_date) {
      queryString += ` AND pt.created_at <= $${paramIndex}`;
      params.push(end_date);
      paramIndex++;
    }

    if (staff_id) {
      queryString += ` AND pt.created_by = $${paramIndex}`;
      params.push(staff_id);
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
      countQueryString += ` AND pt.created_at >= $${countParamIndex}`;
      countParams.push(start_date);
      countParamIndex++;
    }

    if (end_date) {
      countQueryString += ` AND pt.created_at <= $${countParamIndex}`;
      countParams.push(end_date);
      countParamIndex++;
    }

    if (staff_id) {
      countQueryString += ` AND pt.created_by = $${countParamIndex}`;
      countParams.push(staff_id);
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
      SELECT pt.*, u.name as staff_name, u.email as staff_email,
             v.name as verified_by_name,
             b.booking_number, b.customer_name, b.customer_email
      FROM pos_transactions pt
      LEFT JOIN users u ON pt.created_by = u.id
      LEFT JOIN users v ON pt.verified_by = v.id
      LEFT JOIN bookings b ON pt.booking_id = b.id
      WHERE pt.payment_status = 'pending' OR (pt.status = 'pending' AND pt.payment_status IS NULL)
      ORDER BY pt.created_at DESC
      LIMIT $1 OFFSET $2
    `, [limit, offset]);
    // Get total count
    const countResult = await query(`
      SELECT COUNT(*)
      FROM pos_transactions pt
      WHERE pt.payment_status = 'pending' OR (pt.status = 'pending' AND pt.payment_status IS NULL)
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
        pti.quantity,
        pti.unit_price,
        pti.total_price,
        pti.created_at,
        p.sku, 
        p.category, 
        s.duration as service_duration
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
  try {
    const { id } = req.params;
    const { payment_reference, payment_method = 'card', notes } = req.body;
    const verified_by = req.user.id;
    // Validate UUID format to prevent accidental matches
    if (!id || typeof id !== 'string' || !/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(id)) {
      return res.status(400).json({ error: 'Invalid transaction id format' });
    }
    // Get the transaction first
    const transactionResult = await query(`
      SELECT pt.*, u.name as staff_name
      FROM pos_transactions pt
      LEFT JOIN users u ON pt.created_by = u.id
      WHERE pt.id = $1
    `, [id]);
    if (transactionResult.rows.length === 0) {
      return res.status(404).json({ error: 'Transaction not found' });
    }
    const transaction = transactionResult.rows[0];
    // Check if already verified
    if (transaction.status === 'completed' && transaction.payment_status === 'completed') {
      return res.status(400).json({ error: 'Transaction payment already verified' });
    }
    // Update transaction with manual verification
    const updateResult = await query(`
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
    `, [payment_method, payment_reference, verified_by, notes, id]);
    const updatedTransaction = updateResult.rows[0];
    // If this transaction has a booking, update the booking payment status too
    if (transaction.booking_id) {
      await query(
        `UPDATE bookings
         SET
           payment_status = 'completed',
           payment_method = $1,
           payment_reference = $2,
           payment_date = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
         WHERE id = $3`,
        [payment_method, payment_reference, transaction.booking_id]
      );
    }
    // Get the verifier's name for response
    const verifierResult = await query('SELECT name FROM users WHERE id = $1', [verified_by]);
    const verifier_name = verifierResult.rows[0]?.name || 'Unknown';
    // Log the verification action
    console.log(`Transaction ${id} payment verified manually by ${verifier_name}`);
    res.json({
      message: 'Payment verified successfully',
      transaction: {
        ...updatedTransaction,
        verified_by_name: verifier_name
      }
    });
  } catch (error) {
    console.error('Manual payment verification error:', error);
    res.status(500).json({
      success: false,
      error: 'Manual payment verification failed',
      message: error.message,
      details: {
        transaction_id: id,
        error_type: error.name,
        stack_trace: process.env.NODE_ENV === 'development' ? error.stack : undefined
      }
    });
  }
});
// (Route moved above the dynamic :id route to prevent shadowing)

// Process refund for a POS transaction
router.post('/transactions/:id/refund', authenticate, authorize(['manager', 'admin']), async (req, res) => {
  const client = await getClient();
  try {
    await client.query('BEGIN');

    const { id } = req.params;
    const { reason, refund_type = 'full' } = req.body;
    const processed_by = req.user.id;

    // Validate UUID
    if (!id || typeof id !== 'string' || !/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(id)) {
      return res.status(400).json({ error: 'Invalid transaction id format' });
    }

    // Get the original transaction
    const txnResult = await client.query(
      'SELECT * FROM pos_transactions WHERE id = $1',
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

// Cancel / Void a pending POS transaction and restore stock
router.post('/transactions/:id/cancel', authenticate, authorize(['staff', 'manager', 'admin']), async (req, res) => {
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const { id } = req.params;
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
      return res.status(400).json(errorResponse('Completed transactions must be refunded, not cancelled', 'CANNOT_CANCEL_COMPLETED', 400));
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

    // If attached to a booking that is still pending payment, reset booking
    if (txn.booking_id) {
      await client.query(
        `UPDATE bookings SET payment_status = 'pending', updated_at = NOW() WHERE id = $1 AND payment_status != 'completed'`,
        [txn.booking_id]
      );
    }

    await client.query('COMMIT');
    res.json(successResponse({ transaction_id: id, status: 'cancelled', stock_restored: true }, 'Transaction cancelled and inventory restored'));
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Cancel transaction error:', err);
    res.status(500).json(errorResponse(err.message, 'CANCEL_ERROR', 500));
  } finally {
    client.release();
  }
});

export default router;