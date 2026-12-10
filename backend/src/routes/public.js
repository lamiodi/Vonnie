import express from 'express';
import { query } from '../config/db.js';
import { sendEmail, sendContactFormResponse } from '../services/email.js';
import axios from 'axios';
import crypto from 'crypto';
import { createBooking, getBookingByNumber } from '../services/bookingService.js';
import { successResponse, errorResponse, notFoundResponse } from '../utils/apiResponse.js';
import { ensureMediaTypeColumn } from '../utils/serviceMedia.js';
import { ensureVoucherSchema, normalizeVoucherCode, validateVoucherRecord } from '../utils/voucherSchema.js';
import { getAdminSettingsCached } from '../utils/adminSettings.js';
import { ensureServiceOptionsSchema, servicesTimeNeeded, SERVICE_OPTIONS_JSON, BOOKING_OPTION_JOIN, BOOKING_SERVICE_LABEL } from '../utils/serviceOptions.js';
import { verifyPaymentWithFallbacks, logPaymentVerification, storeWebhookData } from '../services/paymentService.js';

const router = express.Router();

let showOnPublicColumnEnsured = false;
async function ensureShowOnPublicColumn() {
  if (showOnPublicColumnEnsured) return;
  try {
    await query('ALTER TABLE services ADD COLUMN IF NOT EXISTS show_on_public BOOLEAN DEFAULT true');
    showOnPublicColumnEnsured = true;
  } catch (err) {
    console.warn('Notice ensuring show_on_public column in public route:', err.message);
  }
}

// Get all services (public)
router.get('/services', async (req, res) => {
  try {
    await ensureShowOnPublicColumn();
    await ensureMediaTypeColumn();
    await ensureServiceOptionsSchema();
    const includeHidden = req.query.include_hidden === 'true';
    const result = await query(`
      SELECT s.id, s.name, s.description, s.price, s.duration, s.max_duration, s.category, s.image_url,
             COALESCE(s.show_on_public, true) AS show_on_public,
             ${SERVICE_OPTIONS_JSON} AS options,
             COALESCE(
               (
                 SELECT json_agg(
                   json_build_object(
                     'id', si.id,
                     'image_url', si.image_url,
                     'ranking', si.ranking,
                     'caption', si.caption,
                     'alt_text', si.alt_text,
                     'is_primary', si.is_primary,
                     'media_type', COALESCE(si.media_type, 'image')
                   ) ORDER BY si.ranking ASC, si.created_at ASC
                 )
                 FROM service_images si
                 WHERE si.service_id = s.id
               ),
               '[]'::json
             ) AS images
      FROM services s 
      WHERE s.is_active = true
        AND ($1::boolean = true OR COALESCE(s.show_on_public, true) = true)
      ORDER BY s.name
    `, [includeHidden]);
    // Customers see what an option is called, costs and takes; the stock behind it stays internal
    const services = result.rows.map((service) => ({
      ...service,
      options: (service.options || []).map(({ id, name, price, duration, max_duration, ranking }) => ({
        id, name, price, duration, max_duration, ranking
      }))
    }));
    res.json(services);
  } catch (error) {
    console.error('Error fetching services:', error);
    res.status(500).json(errorResponse('Failed to fetch services', 'SERVICE_FETCH_ERROR', 500));
  }
});


// Get all workers (public) — no emails; contact details stay internal
router.get('/workers', async (req, res) => {
  try {
    const result = await query(
      `SELECT id, name, specialty, current_status 
       FROM users 
       WHERE role IN ('staff', 'manager') AND is_active = true 
       ORDER BY name`
    );
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching workers:', error);
    res.status(500).json(errorResponse('Failed to fetch workers', 'WORKER_FETCH_ERROR', 500));
  }
});

// Get busy workers for today (public)
router.get('/workers/busy-today', async (req, res) => {
  try {
    const { date } = req.query;

    if (!date) {
      return res.status(400).json(errorResponse('Date is required', 'MISSING_DATE', 400));
    }

    // Get workers who have bookings scheduled for today
    const result = await query(
      `SELECT DISTINCT bw.worker_id, u.name as worker_name, COUNT(b.id) as booking_count
       FROM booking_workers bw
       JOIN bookings b ON bw.booking_id = b.id
       JOIN users u ON bw.worker_id = u.id
       WHERE DATE(b.scheduled_time) = $1 
         AND b.status IN ('scheduled', 'in-progress')
         AND bw.status = 'active'
       GROUP BY bw.worker_id, u.name
       ORDER BY u.name`,
      [date]
    );

    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching busy workers:', error);
    res.status(500).json(errorResponse('Failed to fetch busy workers', 'BUSY_WORKERS_FETCH_ERROR', 500));
  }
});

// Get available time slots (public)
router.get('/bookings/available-slots', async (req, res) => {
  try {
    const { worker_id, date, service_id, service_ids, service_options } = req.query;

    if (!date) {
      return res.status(400).json(errorResponse('date is required', 'MISSING_REQUIRED_FIELDS', 400));
    }

    // Determine service IDs to use
    let serviceIds = [];
    let totalDuration = 60; // Default duration in minutes

    if (service_ids) {
      serviceIds = service_ids.split(',').map(id => id.trim()).filter(id => id !== '');
    } else if (service_id) {
      serviceIds = [service_id.trim()];
    }

    if (serviceIds.length > 0) {
      // Total time for all services at the option chosen for each. Each one's
      // longest time is used, so the slot is big enough for however long it runs.
      await ensureServiceOptionsSchema();
      const totalNeeded = await servicesTimeNeeded({ query }, serviceIds, service_options, { longest: true });

      if (totalNeeded > 0) {
        totalDuration = totalNeeded;
      }
    }

    // Get existing bookings for the worker on the specified date
    // If worker_id is empty, get bookings for all workers to find slots where at least one worker is free
    let bookingsResult;
    let workerIds = [];
    if (worker_id && worker_id !== '') {
      bookingsResult = await query(
        `SELECT b.scheduled_time, b.duration, bw.worker_id 
         FROM bookings b
         JOIN booking_workers bw ON b.id = bw.booking_id
         WHERE bw.worker_id = $1 
         AND DATE(b.scheduled_time) = $2 
         AND b.status IN ('scheduled', 'in-progress', 'confirmed')`,
        [worker_id, date]
      );
      workerIds = [worker_id];
    } else {
      // Get all workers to check availability across all of them
      const workersResult = await query(
        `SELECT id FROM users 
         WHERE role IN ('staff', 'manager') AND is_active = true`
      );
      workerIds = workersResult.rows.map(row => row.id);

      if (workerIds.length === 0) {
        return res.status(404).json(errorResponse('No available workers found', 'NO_AVAILABLE_WORKERS', 404));
      }

      bookingsResult = await query(
        `SELECT b.scheduled_time, b.duration, bw.worker_id 
         FROM bookings b
         JOIN booking_workers bw ON b.id = bw.booking_id
         WHERE bw.worker_id = ANY($1) 
         AND DATE(b.scheduled_time) = $2 
         AND b.status IN ('scheduled', 'in-progress', 'confirmed')`,
        [workerIds, date]
      );
    }

    const bookingsByWorker = {};
    bookingsResult.rows.forEach(row => {
      const wid = row.worker_id;
      const dur = parseInt(row.duration || 60);
      if (!bookingsByWorker[wid]) bookingsByWorker[wid] = [];
      bookingsByWorker[wid].push({
        start: new Date(row.scheduled_time),
        duration: dur
      });
    });

    // Generate available slots based on day of week
    const availableSlots = [];
    const slotInterval = 30; // minutes

    // Day boundary and business hours for the requested date are computed
    // below from the date string itself (Date.UTC), so the server timezone
    // cannot shift which day is being evaluated
    let startHour, startMinute = 0, endHour;

    const now = new Date();
    const lagosOptions = {
      timeZone: 'Africa/Lagos',
      hour12: false,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric'
    };
    const formatter = new Intl.DateTimeFormat('en-US', lagosOptions);
    const parts = formatter.formatToParts(now);

    const getPart = (type) => parseInt(parts.find(p => p.type === type).value);
    const lYear = getPart('year');
    const lMonth = getPart('month');
    const lDay = getPart('day');
    const lHour = getPart('hour');
    const lMinute = getPart('minute');

    // Parse selected date string (YYYY-MM-DD) directly to avoid timezone shifts
    const [selYear, selMonth, selDay] = date.split('-').map(Number);

    // Create a UTC date to strictly determine the day of the week for the given date string
    const utcDate = new Date(Date.UTC(selYear, selMonth - 1, selDay));
    const dayOfWeek = utcDate.getUTCDay(); // 0 = Sunday, 1 = Monday, ..., 6 = Saturday

    const isToday = (selYear === lYear && selMonth === lMonth && selDay === lDay);

    const pad = (n) => String(n).padStart(2, '0');

    // Helper to format time as 12-hour am/pm string (lowercase, no space)
    // Example: 7:00pm, 12:30pm
    const formatTimeSlot = (h, m) => {
      const ampm = h >= 12 ? 'pm' : 'am';
      const hours = h % 12 || 12; // the hour '0' should be '12'
      return {
        time: `${pad(h)}:${pad(m)}`,
        label: `${hours}:${pad(m)}${ampm}`
      };
    };

    // Check if Tuesday (Day 2) - Closed
    if (dayOfWeek === 2) {
      return res.json([]); // Return empty array for Tuesdays
    }

    // Shop schedule (Lagos): resumption 8:30 AM Mon–Sat, 12:30 PM Sunday;
    // closing 8:30 PM Mon–Sat, 7:00 PM Sunday
    if (dayOfWeek === 0) {
      // Sunday: 12:30 PM to 7 PM
      startHour = 12; // 12 PM (loop limit)
      startMinute = 30;
      endHour = 19;   // 7 PM
    } else {
      // Mon, Wed-Sat: 8:30 AM to 8:30 PM
      startHour = 8;  // 8 AM (loop limit)
      startMinute = 30;
      endHour = 20;   // 8 PM (for loop limit)
    }

    const overlaps = (slotStart, slotDuration, bookedStart, bookedDuration) => {
      const slotEnd = new Date(slotStart.getTime() + slotDuration * 60000);
      const bookedEnd = new Date(bookedStart.getTime() + bookedDuration * 60000);
      return (slotStart < bookedEnd && slotEnd > bookedStart);
    };

    for (let hour = startHour; hour <= endHour; hour++) {
      for (let minute = 0; minute < 60; minute += slotInterval) {
        // Skip if before resumption time for the specific day
        if (hour === startHour && minute < startMinute) continue;
        // Special closing logic for regular days (close at 8:30 PM)
        if (dayOfWeek !== 0 && hour === 20 && minute >= 30) continue;

        // Special closing logic for Sundays (close at 7:00 PM)
        if (dayOfWeek === 0 && hour === 19 && minute > 0) continue;

        // Skip past times if it is today in Lagos
        if (isToday) {
          // Compare "Face Value" of hours/minutes
          if (hour < lHour || (hour === lHour && minute < lMinute)) {
            continue;
          }
        }

        // Construct slotTime as a UTC Date object that corresponds to the Lagos time
        // Lagos is UTC+1. So 8:00 AM Lagos = 7:00 AM UTC.
        // We subtract 1 hour from the loop 'hour' to get the UTC equivalent.
        const utcHour = hour - 1;
        const slotTime = new Date(Date.UTC(selYear, selMonth - 1, selDay, utcHour, minute));

        // Construct Closing Time for this specific day in UTC
        // This ensures comparison is apples-to-apples (UTC Date vs UTC Date)
        let closingHourLagos, closingMinuteLagos;
        if (dayOfWeek === 0) { // Sunday 7:00 PM
          closingHourLagos = 19; closingMinuteLagos = 0;
        } else { // Others 8:30 PM
          closingHourLagos = 20; closingMinuteLagos = 30;
        }

        const closingTime = new Date(Date.UTC(selYear, selMonth - 1, selDay, closingHourLagos - 1, closingMinuteLagos));

        // Check if the service finishes before closing time
        const slotEndForBusinessHours = new Date(slotTime.getTime() + totalDuration * 60000);

        if (slotEndForBusinessHours > closingTime) {
          continue;
        }

        let isAvailable = false;
        if (worker_id && worker_id !== '') {
          const bookings = bookingsByWorker[worker_id] || [];
          isAvailable = !bookings.some(b => overlaps(slotTime, totalDuration, b.start, b.duration));
        } else {
          isAvailable = workerIds.some(wid => {
            const bookings = bookingsByWorker[wid] || [];
            return !bookings.some(b => overlaps(slotTime, totalDuration, b.start, b.duration));
          });
        }

        if (isAvailable) {
          // Return formatted string for display (e.g. "7:00pm")
          // Use the original Lagos 'hour' and 'minute' for display
          availableSlots.push(formatTimeSlot(hour, minute));
        }
      }
    }

    res.json(availableSlots);
  } catch (error) {
    console.error('Error fetching available slots:', error);
    res.status(500).json(errorResponse('Failed to fetch available slots', 'SLOTS_FETCH_ERROR', 500));
  }
});

// Create public booking (no authentication required)
router.post('/bookings', async (req, res) => {
  try {
    const settings = await getAdminSettingsCached();
    if (settings.enable_maintenance_mode) {
      return res.status(503).json(
        errorResponse('Online booking is temporarily paused for maintenance. Please contact the salon.', 'MAINTENANCE_MODE', 503)
      );
    }
    if (!settings.enable_online_booking) {
      return res.status(403).json(
        errorResponse('Online bookings are currently disabled. Please call or visit the salon directly.', 'ONLINE_BOOKING_DISABLED', 403)
      );
    }
    const booking = await createBooking(req.body, false);
    res.status(201).json(successResponse(booking, 'Booking created successfully', 201));
  } catch (error) {
    console.error('Public booking creation error:', error);

    // Handle standardized error responses
    if (error.success === false) {
      return res.status(error.status || 400).json(error);
    }

    res.status(400).json(errorResponse(error.message, 'BOOKING_CREATION_ERROR', 400));
  }
});

// Create walk-in booking with optional service and worker assignment
router.post('/walk-in', async (req, res) => {
  try {
    const {
      customer_email,
      customer_name,
      customer_phone,
      notes,
      service_ids,
      service_options,
      worker_id,
      worker_ids,
      voucher_code
    } = req.body;

    if (!customer_name || !customer_phone) {
      return res.status(400).json(errorResponse('Customer name and phone are required', 'MISSING_CUSTOMER_INFO', 400));
    }

    await ensureServiceOptionsSchema();

    // Validate services if provided and calculate total amount
    let finalServiceIds = [];
    let totalAmount = 0;
    let totalDuration = 0;

    if (service_ids && service_ids.length > 0) {
      const servicesResult = await query(
        'SELECT id, price, duration FROM services WHERE id = ANY($1) AND is_active = true',
        [service_ids]
      );

      if (servicesResult.rows.length !== service_ids.length) {
        return res.status(400).json(errorResponse('One or more services not found or inactive', 'INVALID_SERVICES', 400));
      }
      finalServiceIds = service_ids;

      // Calculate total amount and duration
      servicesResult.rows.forEach(service => {
        totalAmount += parseFloat(service.price);
        totalDuration += parseInt(service.duration);
      });
    } else {
      // Get default service if none provided. A style with options is skipped:
      // it can only be booked with a chosen option.
      const defaultServiceResult = await query(
        `SELECT s.id, s.price, s.duration FROM services s
         WHERE s.is_active = true
           AND NOT EXISTS (SELECT 1 FROM service_options so WHERE so.service_id = s.id AND so.is_active = true)
         ORDER BY s.name
         LIMIT 1`
      );

      if (defaultServiceResult.rows.length === 0) {
        return res.status(400).json(errorResponse('No services available', 'NO_SERVICES_AVAILABLE', 400));
      }
      finalServiceIds = [defaultServiceResult.rows[0].id];
      totalAmount = parseFloat(defaultServiceResult.rows[0].price);
      totalDuration = parseInt(defaultServiceResult.rows[0].duration);
    }

    const bookingPayload = {
      customer_name,
      customer_email,
      customer_phone,
      customer_type: 'walk_in',
      scheduled_time: new Date().toISOString(),
      worker_id: worker_id || null,
      service_ids: finalServiceIds,
      service_options,
      notes,
      voucher_code: voucher_code || null,
      payment_status: 'pending',
      total_amount: totalAmount,
      duration: totalDuration
    };

    const booking = await createBooking(bookingPayload, false);

    // Handle worker assignment if worker_ids are provided
    let assignedWorkers = [];
    if (worker_ids && worker_ids.length > 0 && booking.id) {
      try {
        // Validate workers exist and are active
        const workersResult = await query(
          'SELECT id FROM users WHERE id = ANY($1) AND role IN ($2, $3, $4) AND is_active = true',
          [worker_ids, 'staff', 'manager', 'admin']
        );

        if (workersResult.rows.length !== worker_ids.length) {
          console.warn('Some workers not found or inactive, skipping assignment');
        } else {
          // Assign each worker to the booking
          for (const workerId of worker_ids) {
            await query(
              `INSERT INTO booking_workers (booking_id, worker_id, assigned_by, role, status)
               VALUES ($1, $2, $3, $4, $5)`,
              [booking.id, workerId, null, 'primary', 'active']
            );
            assignedWorkers.push(workerId);
          }

          // Update main booking with first worker as primary
          if (worker_ids.length > 0) {
            await query(
              'UPDATE bookings SET worker_id = $1 WHERE id = $2',
              [worker_ids[0], booking.id]
            );
          }
        }
      } catch (workerError) {
        console.error('Error assigning workers to walk-in booking:', workerError);
        // Don't fail the booking creation, just log the error
      }
    }

    const response = {
      ...booking,
      assigned_workers: assignedWorkers
    };

    res.status(201).json(successResponse(response, 'Walk-in booking created successfully', 201));
  } catch (error) {
    console.error('Walk-in booking creation error:', error);
    if (error.success === false) {
      return res.status(error.status || 400).json(error);
    }
    res.status(400).json(errorResponse(error.message || 'Failed to create walk-in booking', 'WALK_IN_BOOKING_ERROR', 400));
  }
});

// Public payment verification endpoint (no authentication required)
router.post('/payment/verify', async (req, res) => {
  const { reference } = req.body;

  if (!reference) {
    return res.status(400).json(errorResponse('Reference is required', 'MISSING_REFERENCE', 400));
  }

  try {
    // Use enhanced payment verification with fallback methods
    const verificationResult = await verifyPaymentWithFallbacks(reference);

    // Log the verification attempt
    await logPaymentVerification(reference, verificationResult);

    if (verificationResult.success) {
      // Extract booking number from reference (format: BOOKINGNUMBER_timestamp)
      // Handle multiple underscore formats and edge cases
      let booking_number = reference;

      // Try to extract booking number from reference format: BOOKINGNUMBER_timestamp
      if (reference.includes('_')) {
        booking_number = reference.split('_')[0];
      }

      // If booking number is too long (likely contains timestamp), try alternative extraction
      if (booking_number.length > 20) {
        // Look for the booking number in metadata if available
        if (verificationResult.data.metadata && verificationResult.data.metadata.booking_number) {
          booking_number = verificationResult.data.metadata.booking_number;
        }
      }

      console.log('Payment verification successful - Reference:', reference, 'Method:', verificationResult.method, 'Extracted booking number:', booking_number);

      // Update booking payment status
      // NOTE: bookings has no service_id column; services live in booking_services
      const bookingResult = await query(
        `UPDATE bookings 
         SET payment_status = $1, 
             payment_method = $2, 
             payment_reference = $3,
             payment_date = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE booking_number = $4 
         RETURNING id, customer_email, customer_name, total_amount, booking_number`,
        ['completed', 'card', reference, booking_number]
      );

      if (bookingResult.rows.length > 0) {
        const booking = bookingResult.rows[0];

        // Get service names from booking_services junction, as "Style – Option"
        const serviceResult = await query(
          `SELECT ${BOOKING_SERVICE_LABEL} AS name
           FROM services s
           JOIN booking_services bs ON s.id = bs.service_id
           ${BOOKING_OPTION_JOIN}
           WHERE bs.booking_id = $1`,
          [booking.id]
        );
        const serviceNames = serviceResult.rows.map(row => row.name);
        const serviceNamesList = serviceNames.length > 0 ? serviceNames.join(', ') : 'Service';

        // Send payment confirmation email
        try {
          await sendEmail(
            booking.customer_email,
            'Payment Confirmed - Your Booking is Confirmed!',
            `Dear ${booking.customer_name},

Great news! Your payment has been successfully processed and your booking is now confirmed.

Booking Number: ${booking.booking_number}
Services: ${serviceNamesList}
Payment Amount: ₦${Number(booking.total_amount || 0).toFixed(2)}
Payment Method: Card
Payment Reference: ${reference}

Thank you for choosing Vonne X2X! We look forward to serving you.

Best regards,
Vonne X2X Team`
          );
        } catch (emailError) {
          console.error('Error sending confirmation email:', emailError);
          // Continue even if email fails
        }

        console.log(`Payment verified successfully for booking ${booking_number}`);

        res.json({
          success: true,
          message: 'Payment verified and booking updated',
          data: verificationResult.data
        });
      } else {
        // Booking not found with the extracted booking number
        console.error(`Booking not found for booking number: ${booking_number}, reference: ${reference}`);

        // Try to find booking by payment reference as fallback
        const fallbackBookingResult = await query(
          `SELECT id, booking_number, customer_email, customer_name, total_amount 
           FROM bookings 
           WHERE payment_reference = $1 
           LIMIT 1`,
          [reference]
        );

        if (fallbackBookingResult.rows.length > 0) {
          // Booking found by reference, payment already processed
          console.log(`Payment already processed for reference: ${reference}`);
          res.json({
            success: true,
            message: 'Payment already processed',
            data: verificationResult.data
          });
        } else {
          // No booking found at all
          console.error(`No booking found for reference: ${reference}`);
          res.status(404).json({
            success: false,
            error: 'Booking not found',
            message: 'Could not find booking associated with this payment reference'
          });
        }
      }
    } else {
      res.status(400).json({
        success: false,
        error: 'Payment verification failed',
        message: 'All verification methods failed',
        details: {
          reference: reference,
          attempts: verificationResult.attempts || [],
          failed_methods: verificationResult.attempts?.map(attempt => attempt.method) || []
        },
        data: verificationResult.data
      });
    }

  } catch (error) {
    console.error('Public payment verification error:', error);
    res.status(500).json({
      success: false,
      error: 'Payment verification failed',
      message: error.message,
      details: {
        reference: reference,
        error_type: error.name,
        stack_trace: process.env.NODE_ENV === 'development' ? error.stack : undefined
      }
    });
  }
});

// Get booking by booking number (public)
router.get('/bookings/by-number/:booking_number', async (req, res) => {
  try {
    const { booking_number } = req.params;
    if (!booking_number) {
      return res.status(400).json(errorResponse('Booking number is required', 'MISSING_BOOKING_NUMBER', 400));
    }
    const booking = await getBookingByNumber(booking_number);
    if (!booking) {
      return res.status(404).json(notFoundResponse('Booking', booking_number));
    }
    return res.status(200).json(successResponse(booking, 'Booking fetched successfully', 200));
  } catch (error) {
    console.error('Error fetching booking by number:', error);
    return res.status(500).json(errorResponse('Failed to fetch booking', 'BOOKING_FETCH_ERROR', 500));
  }
});

// Health check endpoint for UptimeRobot monitoring
router.get('/health', async (req, res) => {
  try {
    // Basic health check - verify database connection
    await query('SELECT 1');

    // Return simple 'healthy' response
    res.status(200).send('healthy');
  } catch (error) {
    console.error('Health check failed:', error);
    res.status(503).send('unhealthy');
  }
});

// Check signup status (public)
router.get('/signup-status', async (req, res) => {
  try {
    const statusResult = await query('SELECT * FROM signup_status ORDER BY id DESC LIMIT 1');

    if (statusResult.rows.length === 0) {
      return res.json({
        is_enabled: true,
        message: 'Signups are currently enabled.'
      });
    }

    // Return only necessary public info
    const { is_enabled, message } = statusResult.rows[0];
    res.json({ is_enabled, message });
  } catch (error) {
    // If table doesn't exist or other error, fail open (allow signups)
    console.log('Error checking signup status (public), defaulting to enabled:', error.message);
    res.json({
      is_enabled: true,
      message: 'Signups are currently enabled.'
    });
  }
});

// Contact form submission (public)
router.post('/contact', async (req, res) => {
  try {
    const { name, email, subject, message } = req.body;

    if (!name || !email || !message) {
      return res.status(400).json(errorResponse('Name, email, and message are required', 'MISSING_FIELDS', 400));
    }

    // Escape before embedding in HTML — this form is public-facing
    const safe = (v) => String(v ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    // Send notification to admin
    const adminSubject = `New Contact Form Submission from ${name}`;
    const adminHtml = `
      <div style="font-family: Arial, sans-serif; padding: 20px;">
        <h2>New Contact Form Submission</h2>
        <p><strong>Name:</strong> ${safe(name)}</p>
        <p><strong>Email:</strong> ${safe(email)}</p>
        <p><strong>Subject:</strong> ${safe(subject || 'No Subject')}</p>
        <p><strong>Message:</strong></p>
        <div style="background-color: #f5f5f5; padding: 15px; border-radius: 5px;">
          ${safe(message)}
        </div>
      </div>
    `;

    const adminEmail = process.env.ADMIN_EMAIL || 'support@vonnex2x.store';
    await sendEmail(adminEmail, adminSubject, `New message from ${name}: ${message}`, adminHtml);

    // Auto-reply to user
    try {
      await sendContactFormResponse(email, name, message);
    } catch (e) {
      console.error('Failed to send auto-reply', e);
    }

    res.json(successResponse(null, 'Message sent successfully'));
  } catch (error) {
    console.error('Contact form error:', error);
    res.status(500).json(errorResponse('Failed to send message', 'CONTACT_ERROR', 500));
  }
});

// Public voucher validation (returns non-PII balance & service info only)
router.post('/vouchers/validate', async (req, res) => {
  try {
    await ensureVoucherSchema();
    await ensureServiceOptionsSchema();
    const normalized = normalizeVoucherCode(req.body?.code);
    if (!normalized) {
      return res.status(400).json(errorResponse('Please enter a voucher code', 'MISSING_VOUCHER_CODE', 400));
    }

    const result = await query(
      `SELECT v.code, v.voucher_type, v.remaining_balance, v.service_id, v.service_option_id, v.status, v.expires_at,
              v.is_physical, v.serial_number,
              s.name || COALESCE(' – ' || so.name, '') AS service_name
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

    res.json(
      successResponse(
        {
          valid: true,
          code: voucher.code,
          voucher_type: voucher.voucher_type,
          is_physical: Boolean(voucher.is_physical),
          serial_number: voucher.serial_number || null,
          remaining_balance: Number(voucher.remaining_balance),
          service_id: voucher.service_id || null,
          service_name: voucher.service_name || null,
          expires_at: voucher.expires_at || null
        },
        'Voucher is valid'
      )
    );
  } catch (error) {
    console.error('Public voucher validation error:', error);
    res.status(500).json(errorResponse('Failed to validate voucher', 'VOUCHER_VALIDATE_ERROR', 500));
  }
});

export default router;
