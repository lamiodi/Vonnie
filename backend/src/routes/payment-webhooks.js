import express from 'express';
import crypto from 'crypto';
import { query, getClient } from '../config/db.js';
import { successResponse, errorResponse } from '../utils/apiResponse.js';
import { sendWebhookAlert } from '../services/email.js';

const router = express.Router();

const verifyPaystackSignature = (req, secret) => {
  // When using express.raw({ type: 'application/json' }), req.body should be a Buffer.
  // However, if other middleware (like express.json()) runs before this, req.body might already be an object.
  // We need to handle both cases or ensure correct middleware order.
  
  let body = req.body;
  
  if (typeof body !== 'string' && !Buffer.isBuffer(body)) {
    // If body is already parsed (object), we cannot reliably verify the signature
    // because the order of keys might have changed.
    // In a properly configured Express app for webhooks, this route should handle the raw body.
    // If we are here, it means some middleware parsed it. 
    // We'll attempt to stringify it, but this is prone to failure if keys were reordered.
    console.warn('Warning: req.body is not a Buffer/string. Signature verification might fail.');
    body = JSON.stringify(body);
  }

  const signature = req.headers['x-paystack-signature'];
  if (!signature || !secret) return false;
  const hash = crypto
    .createHmac('sha512', secret)
    .update(body)
    .digest('hex');
  const hashBuf = Buffer.from(hash, 'utf8');
  const sigBuf = Buffer.from(String(signature), 'utf8');
  return hashBuf.length === sigBuf.length && crypto.timingSafeEqual(hashBuf, sigBuf);
};

// Use a specific middleware stack for this route to avoid global body parsers interfering
router.post('/paystack-webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  let event = null;
  try {
    const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY;
    
    // Verify the webhook signature
    if (!verifyPaystackSignature(req, PAYSTACK_SECRET_KEY)) {
      console.error('Invalid Paystack signature');
      return res.status(401).json(errorResponse('Invalid signature', 'INVALID_SIGNATURE', 401));
    }

    if (Buffer.isBuffer(req.body)) {
      event = JSON.parse(req.body.toString('utf8'));
    } else if (typeof req.body === 'string') {
      event = JSON.parse(req.body);
    } else {
      // It's already an object (parsed by some upstream middleware)
      event = req.body;
    }

    console.log('Paystack webhook received:', event.event, event.data?.reference);

    // Persist webhook to database for audit and fallback verification
    try {
      await query(
        'INSERT INTO payment_webhooks (event, reference, data) VALUES ($1, $2, $3)',
        [event.event, event.data?.reference, event.data]
      );
    } catch (dbError) {
      console.error('Failed to log webhook to database:', dbError);
    }

    const io = req.app.get('io');

    // Handle different event types
    switch (event.event) {
      case 'charge.success':
        await handleSuccessfulCharge(event.data, io);
        break;
      
      case 'charge.failed':
        await handleFailedCharge(event.data, io);
        break;
      
      case 'transfer.success':
        await handleTransferSuccess(event.data);
        break;
      
      case 'transfer.failed':
        await handleTransferFailure(event.data);
        break;
      
      default:
        console.log('Unhandled Paystack event:', event.event);
    }

    res.json(successResponse({ received: true }, 'Webhook processed successfully'));
  } catch (error) {
    console.error('Paystack webhook error:', error);
    // Add webhook alert here
    await sendWebhookAlert('Webhook Processing Failure', {
      error: error.message,
      stack: error.stack,
      route: '/api/webhooks/paystack-webhook'
    }, event);
    res.status(500).json(errorResponse('Webhook processing failed', 'WEBHOOK_ERROR', 500));
  }
});

// Handle successful payment
async function handleSuccessfulCharge(data, io) {
  const { reference, amount, customer, metadata } = data;
  
  console.log('Processing successful charge:', { reference, amount, customer, metadata });
  
  try {
    let posTransactionUpdated = false;
    let existingTxnBookingId = null;

    // 1. Always attempt to update pos_transactions first (works for both Bookings and Walk-ins)
    try {
      const existingRefCheck = await query(
        'SELECT id, payment_status, booking_id FROM pos_transactions WHERE payment_reference = $1 LIMIT 1',
        [reference]
      );
      if (existingRefCheck.rows.length > 0) {
        posTransactionUpdated = true;
        existingTxnBookingId = existingRefCheck.rows[0].booking_id || null;
        if (existingRefCheck.rows[0].payment_status !== 'completed') {
          await query(
            `UPDATE pos_transactions 
             SET payment_status = 'completed', 
                 status = 'completed',
                 payment_method = 'paystack',
                 updated_at = NOW()
             WHERE id = $1`,
            [existingRefCheck.rows[0].id]
          );
          console.log(`Updated pos_transaction ${existingRefCheck.rows[0].id} by reference: ${reference}`);
        }
      }
    } catch (err) {
      console.error('Error updating pos_transactions:', err);
    }

    // 2. Check for booking_id (from metadata or linked POS transaction) and update booking if present
    const targetBookingId = metadata?.booking_id || existingTxnBookingId;
    if (targetBookingId) {
      console.log('Found booking_id for payment:', targetBookingId);

      // Update booking payment status
      console.log('Attempting to update booking payment status...');
      const result = await query(
        `UPDATE bookings 
         SET payment_status = 'completed', 
             payment_method = 'paystack',
             payment_reference = $1,
             payment_date = NOW(),
             updated_at = NOW()
         WHERE id = $2 AND payment_status != 'completed'
         RETURNING id, status, customer_type, scheduled_time, worker_id`,
        [reference, targetBookingId]
      );

      console.log('Update result:', { rowCount: result.rowCount, rows: result.rows });

      if (result.rows.length > 0) {
        console.log('Payment confirmed for booking:', targetBookingId);
        
        // Auto-complete walk-in service since payment is completed (Nigeria salon workflow)
        const updatedBooking = result.rows[0];
        if (updatedBooking.customer_type === 'walk_in') {
          await query(
            'UPDATE bookings SET status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
            ['completed', targetBookingId]
          );
          const releasedWorkers = await query(
            `UPDATE booking_workers SET status = 'completed' WHERE booking_id = $1 AND status = 'active' RETURNING worker_id`,
            [targetBookingId]
          );
          const workerIds = new Set(releasedWorkers.rows.map((r) => r.worker_id).filter(Boolean));
          if (updatedBooking.worker_id) workerIds.add(updatedBooking.worker_id);
          for (const workerId of workerIds) {
            const busyOther = await query(
              `SELECT 1 FROM booking_workers bw JOIN bookings b ON b.id = bw.booking_id
               WHERE bw.worker_id = $1 AND bw.status = 'active' AND b.id != $2 AND b.status = 'in-progress' LIMIT 1`,
              [workerId, targetBookingId]
            );
            if (busyOther.rows.length === 0) {
              await query(
                `UPDATE users SET current_status = 'available', updated_at = CURRENT_TIMESTAMP
                 WHERE id = $1 AND current_status = 'busy'`,
                [workerId]
              );
            }
          }
          console.log(`Auto-completed walk-in booking ${targetBookingId} after payment confirmation`);
        } else if (updatedBooking.customer_type === 'pre_booked') {
          console.log(`Pre-booked customer payment confirmed for booking ${targetBookingId} - no auto-completion`);
        }
        
        // Emit socket event for real-time update
        if (io) {
          console.log(`🔌 Emitting payment-verified event for booking ${targetBookingId}`);
          io.emit('payment-verified', {
            success: true,
            booking_id: targetBookingId,
            reference: reference,
            amount: amount,
            status: 'completed'
          });
        }
      } else {
        console.log('No booking updated. Possible reasons: Booking ID not found, already completed, or does not exist');
      }
    } else {
      // No booking_id
      if (posTransactionUpdated) {
        console.log('✅ Payment processed for standalone POS transaction (no booking_id)');
      } else {
        // Try to find if this reference belongs to a transaction created via other means (e.g. pending POS)
        // If not found, CREATE IT
        
        console.warn('⚠️ Missing booking_id AND no POS transaction found for reference:', reference);
        console.log('Available metadata keys:', metadata ? Object.keys(metadata) : 'No metadata');
        
        // Check if we can extract ANY useful info to create a transaction
        // Usually metadata might have 'custom_fields' or similar if passed from frontend
        
        // Create a fallback transaction to ensure record exists
        const transactionNumber = `TXN-${Date.now()}`;
        const email = customer?.email || 'unknown@customer.com';
        
        try {
          await query(
            `INSERT INTO pos_transactions
             (transaction_number, customer_name, customer_email, subtotal, discount_amount, total_amount, payment_method, payment_status, status, payment_reference, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
            [
              transactionNumber,
              'Walk-in Customer', // Default since we don't have name
              email,
              amount / 100, // Convert kobo to naira
              0,
              amount / 100,
              'paystack',
              'completed',
              'completed',
              reference,
              null // System created
            ]
          );
          console.log('✅ Created new POS transaction for unmatched payment reference:', reference);
        } catch (createError) {
          console.error('Failed to create fallback transaction:', createError);
          // Only alert if we couldn't create the fallback
          await sendWebhookAlert('Unmatched Payment in Webhook', {
            error: 'Payment could not be linked to Booking or POS Transaction, and fallback creation failed',
            reference: reference,
            metadata: metadata,
            dbError: createError.message
          });
        }
      }
    }
  } catch (error) {
    console.error('Error processing successful charge:', error);
    await sendWebhookAlert('Successful Charge Processing Failure', {
      error: error.message,
      stack: error.stack,
      reference: reference,
      booking_id: metadata?.booking_id
    });
  }
}

// Handle failed payment (atomically cancels pending POS txn, restores stock & any deducted voucher credit)
async function handleFailedCharge(data, io) {
  const { reference, metadata } = data;
  const client = await getClient();

  try {
    await client.query('BEGIN');

    // Lock pending POS transactions for this reference
    const posTxnResult = await client.query(
      `SELECT id, transaction_number, booking_id, status, payment_status, voucher_id, voucher_amount
       FROM pos_transactions
       WHERE payment_reference = $1 AND payment_status = 'pending'
       FOR UPDATE`,
      [reference]
    );

    if (posTxnResult.rows.length > 0) {
      for (const txn of posTxnResult.rows) {
        await client.query(
          `UPDATE pos_transactions
           SET payment_status = 'failed', status = 'cancelled', updated_at = NOW()
           WHERE id = $1`,
          [txn.id]
        );

        // Restore deducted product stock
        const itemsResult = await client.query(
          `SELECT product_id, quantity, size FROM pos_transaction_items WHERE transaction_id = $1`,
          [txn.id]
        );

        for (const item of itemsResult.rows) {
          if (item.product_id) {
            if (item.size) {
              const prodResult = await client.query(
                'SELECT stock_by_size FROM products WHERE id = $1 FOR UPDATE',
                [item.product_id]
              );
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

        // Restore any voucher balance deducted on this failed pending split-payment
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
              `INSERT INTO voucher_transactions (voucher_id, transaction_id, booking_id, action, amount, balance_after, note)
               VALUES ($1, $2, $3, 'reversed', $4, $5, $6)`,
              [
                voucher.id,
                txn.id,
                txn.booking_id || null,
                deductedVoucherAmount,
                restoredBalance,
                `Paystack charge failed (${reference})`
              ]
            );
          }
        }

        console.log(`✅ Restored stock/voucher and cancelled POS transaction ${txn.id} due to failed charge.`);
      }
    }

    // Update booking status (using updated_at, not non-existent payment_updated_at)
    if (metadata && metadata.booking_id) {
      await client.query(
        `UPDATE bookings
         SET payment_status = 'failed',
             updated_at = NOW()
         WHERE id = $1 AND payment_status != 'completed'`,
        [metadata.booking_id]
      );
      console.log('Payment failed recorded for booking:', metadata.booking_id);

      if (io) {
        console.log(`🔌 Emitting payment-failed event for booking ${metadata.booking_id}`);
        io.emit('payment-failed', {
          success: false,
          booking_id: metadata.booking_id,
          reference: reference,
          status: 'failed'
        });
      }
    } else {
      await client.query(
        `UPDATE bookings
         SET payment_status = 'failed',
             updated_at = NOW()
         WHERE payment_reference = $1 AND payment_status != 'completed'`,
        [reference]
      );
      console.log('Payment failed recorded by reference:', reference);
    }

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Error processing failed charge:', error);
    await sendWebhookAlert('Failed Charge Processing Failure', {
      error: error.message,
      stack: error.stack,
      reference: reference
    });
  } finally {
    client.release();
  }
}

// Handle transfer success
async function handleTransferSuccess(data) {
  console.log('Transfer successful:', data.reference);
  // Implement transfer success logic if needed
}

// Handle transfer failure  
async function handleTransferFailure(data) {
  console.log('Transfer failed:', data.reference);
  // Implement transfer failure logic if needed
}

export default router;
