// Fixed backend bookings.js (standardized customer_type to 'walk-in' and 'pre-booked', fixed status transitions, added arrival_status handling)
import express from 'express';
import { query, getClient } from '../config/db.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { sendEmail, sendBookingConfirmation, sendPaymentConfirmation } from '../services/email.js';
import { createBooking } from '../services/bookingService.js';
import { successResponse, errorResponse, notFoundResponse } from '../utils/apiResponse.js';
import { validateBookingData, validateBookingTimeConflict, validateWorkerAvailability, validateWorkerAvailabilityWithLocking } from '../services/validationService.js';
import { BOOKING_OPTION_JOIN, BOOKING_SERVICE_LABEL, BOOKING_SERVICE_PRICE, BOOKING_SERVICE_DURATION, ensureServiceOptionsSchema, resolveBookingLines, servicesTimeNeeded } from '../utils/serviceOptions.js';
import {
  getLagosParts,
  parseLagosDateStr,
  parseHHMM,
  isShopClosedDay,
  getBusinessHours,
  lagosDayBoundsUTC,
  lagosTimeToUTC,
  formatSlotTime,
  formatLagosDateTime,
  validateBookingShopHours
} from '../utils/lagosTime.js';
const router = express.Router();

// ============================================
// IMPORTANT: Route ordering matters in Express!
// Static routes (like /available-slots, /queue) must be defined BEFORE parameterized routes (like /:id)
// Otherwise Express will match the parameterized route first
// ============================================

// Create booking (authenticated)
router.post('/', authenticate, async (req, res) => {
  try {
    // Validate booking data before creation
    const validationResult = await validateBookingData(req.body);
    if (!validationResult.isValid) {
      return res.status(400).json(errorResponse(
        validationResult.message,
        'BOOKING_VALIDATION_ERROR',
        400,
        validationResult.errors || []
      ));
    }

    const booking = await createBooking(req.body, false);
    res.status(201).json(successResponse(booking, 'Booking created successfully', 201));
  } catch (error) {
    console.error('Booking creation error:', error);
   
    // Handle standardized error responses
    if (error.success === false) {
      return res.status(error.status || 400).json(error);
    }
   
    res.status(400).json(errorResponse(error.message, 'BOOKING_CREATION_ERROR', 400));
  }
});

// Get available time slots for booking
// IMPORTANT: This must be defined BEFORE /:id to avoid route conflicts
router.get('/available-slots', async (req, res) => {
  try {
    const { date, worker_id, service_ids, service_options } = req.query;

    if (!date) {
      return res.status(400).json(errorResponse('Date is required', 'MISSING_REQUIRED_FIELDS', 400));
    }

    const parsedDate = parseLagosDateStr(String(date));
    if (!parsedDate) {
      return res.status(400).json(errorResponse('Invalid date format. Expected YYYY-MM-DD', 'INVALID_DATE', 400));
    }

    // Current Lagos wall-clock time; reject closed day (Tuesday) and past Lagos dates
    const { date: todayLagos, hour: lHour, minute: lMinute } = getLagosParts();
    if (isShopClosedDay(parsedDate.dayOfWeek) || parsedDate.dateStr < todayLagos) {
      return res.json([]);
    }

    const shopHours = getBusinessHours(parsedDate.dayOfWeek);
    if (!shopHours) {
      return res.json([]);
    }

    // Parse service IDs and calculate longest required duration
    let serviceDuration = 60; // Default 60 mins
    if (service_ids) {
      const ids = String(service_ids).split(',').map(id => id.trim()).filter(id => id !== '');
      if (ids.length > 0) {
        // A service with options takes the longest time of the option chosen for it
        await ensureServiceOptionsSchema();
        const duration = await servicesTimeNeeded({ query }, ids, service_options, { longest: true });
        if (duration > 0) serviceDuration = duration;
      }
    }

    // Determine target workers
    let targetWorkerIds = [];
    if (worker_id) {
      targetWorkerIds = String(worker_id).split(',').map(id => id.trim()).filter(id => id !== '');
    }

    // If no specific workers requested, get all active staff/managers
    if (targetWorkerIds.length === 0) {
      const workersResult = await query("SELECT id FROM users WHERE role IN ('staff', 'manager') AND is_active = true");
      targetWorkerIds = workersResult.rows.map(w => w.id);
    }

    if (targetWorkerIds.length === 0) {
      return res.json([]); // No workers available in system
    }

    // Fetch per-worker schedules for this day of week; workers without explicit rows
    // fall back to shop operating hours, and explicit rows are clamped within shop hours.
    const schedulesResult = await query(
      'SELECT worker_id, start_time, end_time, is_available FROM worker_schedules WHERE worker_id = ANY($1) AND day_of_week = $2',
      [targetWorkerIds, parsedDate.dayOfWeek]
    );

    const explicitSchedules = new Map();
    schedulesResult.rows.forEach(sch => {
      explicitSchedules.set(String(sch.worker_id), sch);
    });

    const effectiveShifts = new Map();
    for (const wid of targetWorkerIds) {
      const row = explicitSchedules.get(String(wid));
      if (row) {
        if (row.is_available === false) continue;
        const parsedStart = parseHHMM(row.start_time);
        const parsedEnd = parseHHMM(row.end_time);
        const startMin = Math.max(parsedStart ? parsedStart.minutes : shopHours.open.minutes, shopHours.open.minutes);
        const endMin = Math.min(parsedEnd ? parsedEnd.minutes : shopHours.close.minutes, shopHours.close.minutes);
        if (startMin < endMin) {
          effectiveShifts.set(String(wid), { startMin, endMin });
        }
      } else {
        effectiveShifts.set(String(wid), {
          startMin: shopHours.open.minutes,
          endMin: shopHours.close.minutes
        });
      }
    }

    if (effectiveShifts.size === 0) {
      return res.json([]); // No workers scheduled/available for this day
    }

    // Get existing active bookings for ALL target workers within this Lagos calendar day
    const { startUTC, endUTC } = lagosDayBoundsUTC(parsedDate.dateStr);
    const bookingsResult = await query(
      `SELECT
         COALESCE(bw.worker_id, b.worker_id) AS worker_id,
         b.scheduled_time,
         COALESCE(NULLIF(b.duration, 0), NULLIF(svc.total_duration, 0), 60) AS duration
       FROM bookings b
       LEFT JOIN booking_workers bw ON b.id = bw.booking_id AND bw.status = 'active'
       LEFT JOIN LATERAL (
         SELECT SUM(${BOOKING_SERVICE_DURATION} * COALESCE(bs.quantity, 1)) AS total_duration
         FROM booking_services bs
         JOIN services s ON s.id = bs.service_id
         ${BOOKING_OPTION_JOIN}
         WHERE bs.booking_id = b.id
       ) svc ON TRUE
       WHERE COALESCE(bw.worker_id, b.worker_id) = ANY($1)
         AND b.scheduled_time >= $2
         AND b.scheduled_time < $3
         AND b.status IN ('scheduled', 'in-progress', 'confirmed')`,
      [targetWorkerIds, startUTC.toISOString(), endUTC.toISOString()]
    );

    // Group bookings by worker
    const bookingsByWorker = {};
    bookingsResult.rows.forEach(booking => {
      const wid = String(booking.worker_id);
      if (!bookingsByWorker[wid]) {
        bookingsByWorker[wid] = [];
      }
      bookingsByWorker[wid].push({
        start: new Date(booking.scheduled_time),
        duration: parseInt(booking.duration, 10) || 60
      });
    });

    const isToday = parsedDate.dateStr === todayLagos;
    const nowMinutes = lHour * 60 + lMinute;
    const slotInterval = 30;
    const availableSlots = [];

    // Iterate 30-minute slots in Lagos wall-clock time within shop hours
    for (
      let slotMinutes = shopHours.open.minutes;
      slotMinutes + serviceDuration <= shopHours.close.minutes;
      slotMinutes += slotInterval
    ) {
      if (isToday && slotMinutes < nowMinutes) {
        continue;
      }

      const hour = Math.floor(slotMinutes / 60);
      const minute = slotMinutes % 60;
      const slotStart = lagosTimeToUTC(parsedDate.dateStr, hour, minute);
      const slotEnd = new Date(slotStart.getTime() + serviceDuration * 60000);

      let isAnyWorkerAvailable = false;
      for (const workerId of targetWorkerIds) {
        const shift = effectiveShifts.get(String(workerId));
        if (!shift) continue;

        if (slotMinutes >= shift.startMin && slotMinutes + serviceDuration <= shift.endMin) {
          const workerBookings = bookingsByWorker[String(workerId)] || [];
          const hasConflict = workerBookings.some(booking => {
            const bookingEnd = new Date(booking.start.getTime() + booking.duration * 60000);
            return (slotStart < bookingEnd && slotEnd > booking.start);
          });

          if (!hasConflict) {
            isAnyWorkerAvailable = true;
            break;
          }
        }
      }

      if (isAnyWorkerAvailable) {
        availableSlots.push(formatSlotTime(hour, minute));
      }
    }

    res.json(availableSlots);
  } catch (error) {
    console.error('Get available slots error:', error);
    res.status(400).json(errorResponse(error.message, 'AVAILABLE_SLOTS_ERROR', 400));
  }
});

// Get prioritized queue (new endpoint for queue management)
router.get('/queue', authenticate, async (req, res) => {
  try {
    const result = await query(`
      SELECT
        b.*,
        u.email as worker_email,
        u.name as worker_name,
        svc.service_names,
        svc.service_price,
        COALESCE(
          json_agg(
            json_build_object(
              'id', bw.id,
              'worker_id', bw.worker_id,
              'worker_name', w.name,
              'worker_email', w.email,
              'role', bw.role,
              'status', bw.status
            )
          ) FILTER (WHERE bw.id IS NOT NULL AND bw.status = 'active'),
          '[]'
        ) as workers,
        CASE
          WHEN b.customer_type = 'walk_in' THEN 1
          WHEN b.customer_type = 'pre_booked' THEN 2
          ELSE 1
        END as calculated_priority
      FROM bookings b
      LEFT JOIN users u ON b.worker_id = u.id
      LEFT JOIN LATERAL (
        SELECT
          array_agg(${BOOKING_SERVICE_LABEL} ORDER BY ${BOOKING_SERVICE_LABEL}) AS service_names,
          SUM(${BOOKING_SERVICE_PRICE} * COALESCE(bs.quantity, 1)) AS service_price
        FROM booking_services bs
        LEFT JOIN services s ON bs.service_id = s.id
        ${BOOKING_OPTION_JOIN}
        WHERE bs.booking_id = b.id
      ) svc ON TRUE
      LEFT JOIN booking_workers bw ON bw.booking_id = b.id AND bw.status = 'active'
      LEFT JOIN users w ON bw.worker_id = w.id
      WHERE b.status IN ('scheduled', 'in-progress')
      GROUP BY b.id, u.email, u.name, svc.service_names, svc.service_price
      ORDER BY
        calculated_priority ASC,
        b.scheduled_time ASC,
        b.created_at ASC
    `);
   
    res.json(successResponse(result.rows, 'Queue retrieved successfully'));
  } catch (error) {
    console.error('Get queue error:', error);
    res.status(400).json(errorResponse(error.message, 'QUEUE_RETRIEVAL_ERROR', 400));
  }
});

// Get all bookings (requires authentication)
router.get('/', authenticate, async (req, res) => {
  try {
    const { booking_number, worker_id, date, unassigned } = req.query;
    let sql = `
      SELECT
        b.*,
        u.email as worker_email,
        u.name as worker_name,
        svc.service_names,
        svc.service_price,
        (SELECT json_agg(json_build_object('id', bmc.id, 'name', bmc.name, 'amount', bmc.amount)) FROM booking_misc_charges bmc WHERE bmc.booking_id = b.id) as misc_charges,
        COALESCE(
          json_agg(
            json_build_object(
              'id', bw.id,
              'worker_id', bw.worker_id,
              'worker_name', w.name,
              'worker_email', w.email,
              'role', bw.role,
              'status', bw.status
            )
          ) FILTER (WHERE bw.id IS NOT NULL AND bw.status = 'active'),
          '[]'
        ) as workers
      FROM bookings b
      LEFT JOIN users u ON b.worker_id = u.id
      LEFT JOIN LATERAL (
        SELECT
          array_agg(${BOOKING_SERVICE_LABEL} ORDER BY ${BOOKING_SERVICE_LABEL}) AS service_names,
          SUM(${BOOKING_SERVICE_PRICE} * COALESCE(bs.quantity, 1)) AS service_price
        FROM booking_services bs
        LEFT JOIN services s ON bs.service_id = s.id
        ${BOOKING_OPTION_JOIN}
        WHERE bs.booking_id = b.id
      ) svc ON TRUE
      LEFT JOIN booking_workers bw ON bw.booking_id = b.id AND bw.status = 'active'
      LEFT JOIN users w ON bw.worker_id = w.id
      WHERE 1=1
    `;
    const params = [];
    let paramCount = 0;
    
    if (booking_number) {
      paramCount++;
      sql += ` AND b.booking_number = $${paramCount}`;
      params.push(booking_number);
    }
   
    if (worker_id) {
      paramCount++;
      sql += ` AND b.worker_id = $${paramCount}`;
      params.push(worker_id);
    }
   
    if (date) {
      const parsedFilterDate = parseLagosDateStr(String(date));
      if (parsedFilterDate) {
        const { startUTC, endUTC } = lagosDayBoundsUTC(parsedFilterDate.dateStr);
        paramCount++;
        sql += ` AND b.scheduled_time >= $${paramCount}`;
        params.push(startUTC.toISOString());

        paramCount++;
        sql += ` AND b.scheduled_time < $${paramCount}`;
        params.push(endUTC.toISOString());
      } else {
        paramCount++;
        sql += ` AND b.scheduled_time >= $${paramCount}`;
        params.push(`${date}T00:00:00+01:00`);

        paramCount++;
        sql += ` AND b.scheduled_time < $${paramCount}`;
        params.push(`${date}T23:59:59+01:00`);
      }
    }
   
    // Filter for unassigned bookings (for manager worker assignment)
    if (unassigned === 'true') {
      sql += ` AND b.worker_id IS NULL`;
    }
    
    sql += ' GROUP BY b.id, u.email, u.name, svc.service_names, svc.service_price';
    
    const result = await query(sql, params);
    res.json(successResponse(result.rows, 'Bookings retrieved successfully'));
  } catch (error) {
    console.error('Get bookings error:', error);
    res.status(400).json(errorResponse(error.message, 'BOOKINGS_RETRIEVAL_ERROR', 400));
  }
});

// Check for booking conflicts with workers
router.get('/conflicts', authenticate, async (req, res) => {
  try {
    const { workerIds, startTime, endTime, excludeBookingId } = req.query;
    
    if (!workerIds || !startTime || !endTime) {
      return res.status(400).json(errorResponse('Missing required parameters: workerIds, startTime, endTime', 'MISSING_PARAMETERS', 400));
    }
    
    // Parse worker IDs - they could be integers (frontend indices) or UUIDs (database)
    const inputWorkerIds = workerIds.split(',').map(id => id.trim()).filter(id => id.length > 0);
    
    console.log('Input worker IDs:', inputWorkerIds);
    
    if (inputWorkerIds.length === 0) {
      return res.status(400).json(errorResponse('Invalid worker IDs provided', 'INVALID_WORKER_IDS', 400));
    }
    
    // Get all workers to map indices to UUIDs
    const allWorkersResult = await query(`
      SELECT id, name, email 
      FROM users 
      WHERE role IN ('staff', 'manager') 
      ORDER BY name
    `);
    
    const allWorkers = allWorkersResult.rows;
    console.log('Available workers in database:', allWorkers.map(w => ({ id: w.id, name: w.name })));
    
    // Map input IDs to actual worker UUIDs
    let workerIdArray = [];
    
    for (const inputId of inputWorkerIds) {
      // Check if it's a UUID format
      if (inputId.match(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)) {
        // It's already a UUID, use it directly
        workerIdArray.push(inputId);
      } else {
        // It's likely an integer index, try to map it
        const index = parseInt(inputId);
        if (!isNaN(index) && index > 0 && index <= allWorkers.length) {
          // Map 1-based index to worker UUID
          const worker = allWorkers[index - 1];
          if (worker) {
            workerIdArray.push(worker.id);
            console.log(`Mapped index ${index} to worker UUID ${worker.id} (${worker.name})`);
          }
        } else {
          console.log(`Could not map input ID '${inputId}' to a worker`);
        }
      }
    }
    
    console.log('Mapped worker UUIDs:', workerIdArray);
    
    if (workerIdArray.length === 0) {
      return res.status(400).json(errorResponse('No valid worker IDs could be mapped', 'INVALID_WORKER_IDS', 400));
    }
    
    const startDateTime = new Date(startTime);
    const endDateTime = new Date(endTime);
    
    console.log('Date range:', startDateTime, 'to', endDateTime);
    
    // Check for overlapping bookings with these workers
    // We use dynamic duration calculation: (COALESCE(b.duration, 60) * interval '1 minute')
    const existingEndExpr = "b.scheduled_time + (COALESCE(b.duration, 60) * interval '1 minute')";

    let conflictQuery = `
      SELECT 
        b.id,
        b.booking_number,
        b.scheduled_time,
        b.duration,
        b.status,
        u.name as worker_name,
        u.id as worker_id,
        CASE 
          WHEN b.scheduled_time <= $1 AND ${existingEndExpr} > $1 THEN 'starts_during'
          WHEN b.scheduled_time < $2 AND ${existingEndExpr} >= $2 THEN 'ends_during'
          WHEN b.scheduled_time >= $1 AND ${existingEndExpr} <= $2 THEN 'completely_overlaps'
          ELSE 'overlap'
        END as conflict_type
      FROM bookings b
      JOIN booking_workers bw ON b.id = bw.booking_id AND bw.status = 'active'
      JOIN users u ON bw.worker_id = u.id
      WHERE b.status IN ('scheduled', 'in-progress', 'confirmed')
        AND bw.worker_id = ANY($3)
        AND (
          b.scheduled_time < $2 AND 
          ${existingEndExpr} > $1
        )
    `;
    
    const queryParams = [startDateTime, endDateTime, workerIdArray];
    
    // Exclude current booking if provided
    if (excludeBookingId) {
      conflictQuery += ` AND b.id != $${queryParams.length + 1}`;
      queryParams.push(excludeBookingId);
    }
    
    conflictQuery += ` ORDER BY b.scheduled_time`;
    
    console.log('Conflict query:', conflictQuery);
    console.log('Query params:', queryParams);
    
    const conflicts = await query(conflictQuery, queryParams);
    
    console.log('Found conflicts:', conflicts.rows);
    console.log('=== CONFLICT CHECK COMPLETED ===');
    
    res.json({
      conflicts: conflicts.rows,
      total_conflicts: conflicts.rows.length,
      message: conflicts.rows.length > 0 ? `${conflicts.rows.length} conflict(s) found` : 'No conflicts found'
    });
    
  } catch (error) {
    console.error('=== CONFLICT CHECK ERROR ===');
    console.error('Error message:', error.message);
    console.error('Error stack:', error.stack);
    console.error('Error details:', error);
    res.status(500).json(errorResponse('Failed to check for conflicts', 'CONFLICT_CHECK_ERROR', 500));
  }
});

// Get booking by booking number (authenticated staff/admin lookup)
// IMPORTANT: This must be defined BEFORE /:id to avoid route conflicts
router.get('/number/:bookingNumber', authenticate, async (req, res) => {
  try {
    const { bookingNumber } = req.params;
   
    const result = await query(`
      SELECT
        b.*,
        u.email as worker_email,
        u.name as worker_name,
        svc.service_names,
        svc.service_price,
        COALESCE(
          json_agg(
            json_build_object(
              'id', bw.id,
              'worker_id', bw.worker_id,
              'worker_name', w.name,
              'worker_email', w.email,
              'role', bw.role,
              'status', bw.status
            )
          ) FILTER (WHERE bw.id IS NOT NULL AND bw.status = 'active'),
          '[]'
        ) as workers
      FROM bookings b
      LEFT JOIN users u ON b.worker_id = u.id
      LEFT JOIN LATERAL (
        SELECT
          array_agg(${BOOKING_SERVICE_LABEL} ORDER BY ${BOOKING_SERVICE_LABEL}) AS service_names,
          SUM(${BOOKING_SERVICE_PRICE} * COALESCE(bs.quantity, 1)) AS service_price
        FROM booking_services bs
        LEFT JOIN services s ON bs.service_id = s.id
        ${BOOKING_OPTION_JOIN}
        WHERE bs.booking_id = b.id
      ) svc ON TRUE
      LEFT JOIN booking_workers bw ON bw.booking_id = b.id AND bw.status = 'active'
      LEFT JOIN users w ON bw.worker_id = w.id
      WHERE b.booking_number = $1
      GROUP BY b.id, u.email, u.name, svc.service_names, svc.service_price
      LIMIT 1
    `, [bookingNumber]);
    
    if (result.rows.length === 0) {
      return res.status(404).json(notFoundResponse('Booking not found'));
    }
    res.json(successResponse(result.rows[0], 'Booking retrieved successfully'));
  } catch (error) {
    console.error('Get booking by number error:', error);
    res.status(400).json(errorResponse(error.message, 'BOOKING_RETRIEVAL_ERROR', 400));
  }
});

// Get booking by ID (for POS and other systems)
// IMPORTANT: This parameterized route must be defined AFTER all static routes
router.get('/:id', authenticate, async (req, res) => {
  try {
    const { id } = req.params;
   
    const result = await query(`
      SELECT
        b.*,
        u.email as worker_email,
        u.name as worker_name,
        svc.service_names,
        svc.service_price,
        (SELECT json_agg(json_build_object('id', bmc.id, 'name', bmc.name, 'amount', bmc.amount)) FROM booking_misc_charges bmc WHERE bmc.booking_id = b.id) as misc_charges,
        COALESCE(
          json_agg(
            json_build_object(
              'id', bw.id,
              'worker_id', bw.worker_id,
              'worker_name', w.name,
              'worker_email', w.email,
              'role', bw.role,
              'status', bw.status
            )
          ) FILTER (WHERE bw.id IS NOT NULL AND bw.status = 'active'),
          '[]'
        ) as workers
      FROM bookings b
      LEFT JOIN users u ON b.worker_id = u.id
      LEFT JOIN LATERAL (
        SELECT
          array_agg(${BOOKING_SERVICE_LABEL} ORDER BY ${BOOKING_SERVICE_LABEL}) AS service_names,
          SUM(${BOOKING_SERVICE_PRICE} * COALESCE(bs.quantity, 1)) AS service_price
        FROM booking_services bs
        LEFT JOIN services s ON bs.service_id = s.id
        ${BOOKING_OPTION_JOIN}
        WHERE bs.booking_id = b.id
      ) svc ON TRUE
      LEFT JOIN booking_workers bw ON bw.booking_id = b.id AND bw.status = 'active'
      LEFT JOIN users w ON bw.worker_id = w.id
      WHERE b.id = $1
      GROUP BY b.id, u.email, u.name, svc.service_names, svc.service_price
      LIMIT 1
    `, [id]);
    
    if (result.rows.length === 0) {
      return res.status(404).json(notFoundResponse('Booking not found'));
    }
    res.json(successResponse(result.rows[0], 'Booking retrieved successfully'));
  } catch (error) {
    console.error('Get booking by ID error:', error);
    res.status(400).json(errorResponse(error.message, 'BOOKING_RETRIEVAL_ERROR', 400));
  }
});

// Update booking details completely (requires authentication)
router.put('/:id', authenticate, authorize(['staff', 'manager', 'admin']), async (req, res) => {
  const client = await getClient();
  try {
    const { id } = req.params;
    const { customer_name, customer_email, customer_phone, scheduled_time, service_ids, service_options, notes, misc_charges } = req.body;
    const userId = req.user.id;
    const userRole = req.user.role;

    await client.query('BEGIN');

    // Get current booking details
    const currentBookingRes = await client.query('SELECT * FROM bookings WHERE id = $1 FOR UPDATE', [id]);
    if (currentBookingRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json(notFoundResponse('Booking not found'));
    }
    const booking = currentBookingRes.rows[0];

    // Recalculate duration and price from services, at the option chosen for each.
    // Retired services and options are allowed here, so an older booking can
    // still be edited; nothing new can be booked with them.
    let totalDuration = 60;
    let totalPrice = 0;
    let services = [];

    if (service_ids && Array.isArray(service_ids) && service_ids.length > 0) {
      await ensureServiceOptionsSchema();
      const resolved = await resolveBookingLines(client, service_ids, service_options, { activeOnly: false });
      services = resolved.lines;
      totalPrice = resolved.totalPrice;
      totalDuration = resolved.totalDuration;
    }

    // Handle miscellaneous charges
    let totalMiscCharges = 0;
    if (misc_charges && Array.isArray(misc_charges)) {
      // First, delete existing misc charges for this booking
      await client.query('DELETE FROM booking_misc_charges WHERE booking_id = $1', [id]);
      
      // Insert new ones
      for (const charge of misc_charges) {
        const amount = parseFloat(charge.amount) || 0;
        if (amount > 0 && charge.name) {
          await client.query(
            'INSERT INTO booking_misc_charges (booking_id, name, amount, created_by) VALUES ($1, $2, $3, $4)',
            [id, charge.name, amount, userId]
          );
          totalMiscCharges += amount;
        }
      }
    } else {
      // If none provided, calculate existing ones to keep total_amount accurate
      const existingMiscRes = await client.query('SELECT SUM(amount) as sum FROM booking_misc_charges WHERE booking_id = $1', [id]);
      totalMiscCharges = parseFloat(existingMiscRes.rows[0].sum || 0);
    }

    // Update the booking details
    const finalTotalAmount = totalPrice + totalMiscCharges;
    
    // Calculate new scheduled time or keep existing
    let formattedScheduledTime = booking.scheduled_time;
    if (scheduled_time) {
      const dateObj = new Date(scheduled_time);
      if (Number.isNaN(dateObj.getTime())) {
        await client.query('ROLLBACK');
        return res.status(400).json(errorResponse('Invalid scheduled_time format', 'INVALID_SCHEDULED_TIME', 400));
      }
      const existingMs = booking.scheduled_time ? new Date(booking.scheduled_time).getTime() : NaN;
      if (dateObj.getTime() !== existingMs) {
        const hoursCheck = validateBookingShopHours(dateObj, totalDuration, {
          isWalkIn: booking.customer_type === 'walk_in'
        });
        if (!hoursCheck.isValid) {
          await client.query('ROLLBACK');
          return res.status(400).json(errorResponse(hoursCheck.message, hoursCheck.code, 400));
        }
      }
      formattedScheduledTime = dateObj.toISOString();
    }

    await client.query(
      `UPDATE bookings 
       SET customer_name = COALESCE($1, customer_name), 
           customer_email = COALESCE($2, customer_email), 
           customer_phone = COALESCE($3, customer_phone), 
           scheduled_time = COALESCE($4, scheduled_time), 
           duration = $5, 
           total_amount = $6, 
           misc_charges_amount = $7,
           notes = COALESCE($8, notes),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $9`,
      [
        customer_name, 
        customer_email, 
        customer_phone, 
        formattedScheduledTime, 
        totalDuration, 
        finalTotalAmount, 
        totalMiscCharges,
        notes, 
        id
      ]
    );

    // Update booking_services
    if (service_ids && Array.isArray(service_ids)) {
      await client.query('DELETE FROM booking_services WHERE booking_id = $1', [id]);
      for (const service of services) {
        await client.query(
          `INSERT INTO booking_services (booking_id, service_id, unit_price, total_price, service_option_id, service_option_name)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [id, service.serviceId, service.price, service.price, service.optionId, service.optionName]
        );
      }
    }

    await client.query('COMMIT');

    // Fetch the updated booking with services
    const result = await query(
      `SELECT b.*, 
        (SELECT json_agg(json_build_object('id', bmc.id, 'name', bmc.name, 'amount', bmc.amount)) FROM booking_misc_charges bmc WHERE bmc.booking_id = b.id) as misc_charges,
        array_agg(${BOOKING_SERVICE_LABEL} ORDER BY ${BOOKING_SERVICE_LABEL}) as service_names
       FROM bookings b
       LEFT JOIN booking_services bs ON bs.booking_id = b.id
       LEFT JOIN services s ON bs.service_id = s.id
       ${BOOKING_OPTION_JOIN}
       WHERE b.id = $1
       GROUP BY b.id`,
      [id]
    );

    res.json(successResponse(result.rows[0], 'Booking updated successfully'));
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Update booking details error:', error);
    res.status(400).json(errorResponse(error.message, 'BOOKING_UPDATE_ERROR', 400));
  } finally {
    client.release();
  }
});

// Update booking status (requires authentication)
router.patch('/:id', authenticate, async (req, res) => {
  try {
    const { id } = req.params;
    const { status, scheduled_time, worker_ids } = req.body;
    const userId = req.user.id;
    const userRole = req.user.role;
   
    // Get current booking details
    const currentBooking = await query(
      'SELECT status, customer_email, customer_name, customer_phone, booking_number, scheduled_time, duration, customer_type FROM bookings WHERE id = $1',
      [id]
    );
    if (currentBooking.rows.length === 0) {
      return res.status(404).json(notFoundResponse('Booking not found'));
    }
    const booking = currentBooking.rows[0];
    const currentStatus = booking.status;

    // Validate shop hours and time conflicts if scheduled_time is being updated
    if (scheduled_time) {
      const hoursCheck = validateBookingShopHours(
        scheduled_time,
        req.body.estimated_duration || booking.duration || 60,
        { isWalkIn: booking.customer_type === 'walk_in' }
      );
      if (!hoursCheck.isValid) {
        return res.status(400).json(errorResponse(hoursCheck.message, hoursCheck.code, 400));
      }

      const timeConflictValidation = await validateBookingTimeConflict(
        scheduled_time,
        req.body.estimated_duration || booking.duration || 60,
        worker_ids || [],
        id
      );
      
      if (!timeConflictValidation.isValid) {
        return res.status(400).json(errorResponse(
          timeConflictValidation.message,
          'TIME_CONFLICT_ERROR',
          400,
          timeConflictValidation.details || []
        ));
      }
    }

    // Calculate estimated duration from services if not provided
    let estimatedDuration = req.body.estimated_duration;
    if (!estimatedDuration && req.body.services && req.body.services.length > 0) {
      const serviceIds = req.body.services.map(s => s.id || s);
      // A service with options takes the time of the option chosen for it
      await ensureServiceOptionsSchema();
      estimatedDuration = await servicesTimeNeeded({ query }, serviceIds, req.body.service_options) || 60;
    } else if (!estimatedDuration) {
      estimatedDuration = 60; // Default fallback
    }

    // Validate worker availability if workers are being updated
    if (worker_ids && worker_ids.length > 0) {
      const workerAvailabilityValidation = await validateWorkerAvailability(
        worker_ids,
        scheduled_time || booking.scheduled_time,
        estimatedDuration
      );
      
      if (!workerAvailabilityValidation.isValid) {
        return res.status(400).json(errorResponse(
          workerAvailabilityValidation.message,
          'WORKER_AVAILABILITY_ERROR',
          400,
          workerAvailabilityValidation.unavailableWorkers || []
        ));
      }
    }
   
    // Define status transition rules for MVP workflow
    const allowedTransitions = {
      'pending_confirmation': {
        'scheduled': ['admin', 'manager', 'staff'], // Confirm booking
        'cancelled': ['admin', 'manager']
      },
      'scheduled': {
        'in-progress': ['admin', 'manager', 'staff'], // Start service
        'cancelled': ['admin', 'manager']
      },
      'in-progress': {
        'completed': ['admin', 'manager', 'staff'], // Complete service
        'cancelled': ['admin', 'manager']
      },
      'completed': {
        // No transitions allowed from completed
      },
      'cancelled': {
        'scheduled': ['admin', 'manager'] // Allow re-scheduling
      }
    };
   
    // Check if status transition is allowed
    const allowedRoles = allowedTransitions[currentStatus]?.[status];
    if (!allowedRoles) {
      return res.status(400).json(errorResponse(
        `Invalid status transition from ${currentStatus} to ${status}`,
        'INVALID_STATUS_TRANSITION',
        400
      ));
    }
   
    // Check if user has required role
    if (!allowedRoles.includes(userRole)) {
      return res.status(403).json(errorResponse(
        `Only ${allowedRoles.join(' or ')} can change status from ${currentStatus} to ${status}`,
        'INSUFFICIENT_PERMISSIONS',
        403
      ));
    }
   
    // Restore stock if transitioning to cancelled
    if (status === 'cancelled' && currentStatus !== 'cancelled') {
      const { restoreStockForBooking } = await import('../services/bookingService.js');
      await restoreStockForBooking(id);
    }

    // Update booking status with manager approval tracking
    const result = await query(
      `WITH updated AS (
         UPDATE bookings
         SET status = $1, updated_at = CURRENT_TIMESTAMP
         WHERE id = $2
         RETURNING *
       )
       SELECT
         updated.*,
         (svc.service_names)[1] AS service_name,
         (SELECT email FROM users WHERE id = updated.worker_id) as worker_email
       FROM updated
       LEFT JOIN LATERAL (
         SELECT
           array_agg(${BOOKING_SERVICE_LABEL} ORDER BY ${BOOKING_SERVICE_LABEL}) AS service_names
         FROM booking_services bs
         JOIN services s ON bs.service_id = s.id
         ${BOOKING_OPTION_JOIN}
         WHERE bs.booking_id = updated.id
       ) svc ON TRUE`,
      [status, id]
    );
    const updatedBooking = result.rows[0];
    // Send appropriate notifications based on status change
    let emailSubject = 'Booking Status Update';
    let emailMessage = `Your booking ${booking.booking_number} status has been updated to: ${status}`;
   
    if (status === 'scheduled' && currentStatus === 'pending_confirmation') {
      emailSubject = 'Booking Confirmed!';
      emailMessage = `Dear ${booking.customer_name},
Great news! Your booking has been confirmed and scheduled.
Booking Number: ${booking.booking_number}
Service: ${updatedBooking.service_name}
Date & Time: ${formatLagosDateTime(booking.scheduled_time)}
Status: Scheduled
We look forward to serving you. If you have any questions, please don't hesitate to contact us.
Thank you for choosing Vonne X2X!`;
    } else if (status === 'cancelled') {
      // For cancelled bookings, we'll still use the basic email since it's a different flow
      emailSubject = 'Booking Cancelled';
      emailMessage = `Dear ${booking.customer_name},
We regret to inform you that your booking has been cancelled.
Booking Number: ${booking.booking_number}
Service: ${updatedBooking.service_name}
Date & Time: ${formatLagosDateTime(booking.scheduled_time)}
If you have any questions or would like to reschedule, please contact us.
Thank you for your understanding.`;
    }
    
    // Send status update notification
    if (status === 'scheduled') {
      // Use unified booking confirmation for new confirmations
      await sendBookingConfirmation(
        booking.customer_email,
        {
          bookingNumber: booking.booking_number,
          customerName: booking.customer_name,
          serviceName: updatedBooking.service_name,
          bookingDate: booking.scheduled_time,
          bookingTime: new Date(booking.scheduled_time).toLocaleTimeString('en-US', { timeZone: 'Africa/Lagos', hour: '2-digit', minute: '2-digit' }),
          price: booking.service_price ?? updatedBooking.total_amount ?? booking.total_amount
        }
      );
    } else {
      // Use basic email for other status updates
      await sendEmail(
        booking.customer_email,
        emailSubject,
        emailMessage
      );
    }
    // Update worker status based on booking status changes
    if (status === 'completed' || status === 'cancelled') {
      // Get all workers assigned to this booking
      const assignedWorkers = await query(
        'SELECT worker_id FROM booking_workers WHERE booking_id = $1 AND status = $2',
        [id, 'active']
      );

      // Close out the active assignments so they stop counting toward
      // availability checks — stale 'active' rows used to make workers
      // permanently "busy" for new bookings
      await query(
        'UPDATE booking_workers SET status = $1 WHERE booking_id = $2 AND status = $3',
        [status, id, 'active']
      );
      
      // Update status for each assigned worker
      for (const worker of assignedWorkers.rows) {
        // Check if worker is still assigned to other active bookings before setting to available
        const activeBookings = await query(
          `SELECT COUNT(*) as active_count
           FROM booking_workers bw
           JOIN bookings b ON bw.booking_id = b.id
           WHERE bw.worker_id = $1 
             AND bw.status = 'active'
             AND b.status IN ('scheduled', 'in-progress')
             AND b.id != $2`,
          [worker.worker_id, id]
        );
        
        // Only set worker to available if they have no other active bookings
        if (activeBookings.rows[0].active_count === '0') {
          await query(
            'UPDATE users SET current_status = $1 WHERE id = $2',
            ['available', worker.worker_id]
          );
        }
      }
    } else if (status === 'in-progress') {
      // Set all assigned workers to busy when service starts
      const assignedWorkers = await query(
        'SELECT worker_id FROM booking_workers WHERE booking_id = $1 AND status = $2',
        [id, 'active']
      );
      
      for (const worker of assignedWorkers.rows) {
        await query(
          'UPDATE users SET current_status = $1 WHERE id = $2',
          ['busy', worker.worker_id]
        );
      }
    }
   
    res.json(successResponse(updatedBooking, 'Booking status updated successfully'));
  } catch (error) {
    console.error('Update booking error:', error);
    res.status(400).json(errorResponse(error.message, 'BOOKING_UPDATE_ERROR', 400));
  }
});

// Remove a worker from a booking
router.delete('/:bookingId/workers/:workerId', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  try {
    const { bookingId, workerId } = req.params;
    
    // Check if assignment exists
    const assignment = await query(
      'SELECT * FROM booking_workers WHERE booking_id = $1 AND worker_id = $2 AND status = $3',
      [bookingId, workerId, 'active']
    );
    
    if (assignment.rows.length === 0) {
      return res.status(404).json(notFoundResponse('Worker assignment not found'));
    }
    
    // Deactivate the assignment
    await query(
      'UPDATE booking_workers SET status = $1 WHERE booking_id = $2 AND worker_id = $3',
      ['cancelled', bookingId, workerId]
    );
    
    // If this was the primary worker, update bookings table
    const booking = await query('SELECT worker_id FROM bookings WHERE id = $1', [bookingId]);
    if (booking.rows[0].worker_id === workerId) {
      // Find another active worker or set to null
      const otherWorkers = await query(
        'SELECT worker_id FROM booking_workers WHERE booking_id = $1 AND status = $2 AND worker_id != $3 LIMIT 1',
        [bookingId, 'active', workerId]
      );
      
      const newPrimaryWorker = otherWorkers.rows.length > 0 ? otherWorkers.rows[0].worker_id : null;
      await query(
        'UPDATE bookings SET worker_id = $1 WHERE id = $2',
        [newPrimaryWorker, bookingId]
      );
    }
    
    // Check if worker is still assigned to other active bookings before setting to available
    const activeBookings = await query(
      `SELECT COUNT(*) as active_count
       FROM booking_workers bw
       JOIN bookings b ON bw.booking_id = b.id
       WHERE bw.worker_id = $1 
         AND bw.status = 'active'
         AND b.status IN ('scheduled', 'in-progress')`,
      [workerId]
    );
    
    // Only set worker to available if they have no other active bookings
    if (activeBookings.rows[0].active_count === '0') {
      await query(
        'UPDATE users SET current_status = $1 WHERE id = $2',
        ['available', workerId]
      );
    }
    
    res.json(successResponse(null, 'Worker removed successfully'));
  } catch (error) {
    console.error('Remove worker error:', error);
    res.status(400).json(errorResponse(error.message, 'WORKER_REMOVAL_ERROR', 400));
  }
});

// Enhanced worker assignment endpoint with database transactions
router.post('/:id/assign-workers', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  const client = await getClient();
  
  try {
    const { id } = req.params;
    const { workers } = req.body; // Array of {worker_id, role} objects
    const assignedBy = req.user.id;
    
    if (!workers || !Array.isArray(workers) || workers.length === 0) {
      return res.status(400).json(errorResponse('Workers array is required', 'MISSING_WORKERS', 400));
    }
    
    // Start database transaction
    await client.query('BEGIN');
    
    // Check if booking exists with row lock
    const bookingResult = await client.query('SELECT scheduled_time, duration, status, customer_type FROM bookings WHERE id = $1 FOR UPDATE', [id]);
    if (bookingResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json(notFoundResponse('Booking not found'));
    }
    
    const booking = bookingResult.rows[0];
    const workerIds = workers.map(w => w.worker_id);
    
    // Check if any workers are already assigned to this booking
    // RELAXED CONSTRAINT: If workers are already assigned, we will overwrite/update their role instead of failing
    // This allows for re-assigning the same worker (e.g., updating role) or recovering from partial states
    const existingAssignments = await client.query(
      `SELECT bw.worker_id, u.name as worker_name 
       FROM booking_workers bw
       JOIN users u ON bw.worker_id = u.id
       WHERE bw.booking_id = $1 
         AND bw.status = 'active'
         AND bw.worker_id = ANY($2)`,
      [id, workerIds]
    );
    
    // Instead of failing with 409, we'll log a warning and proceed (they will be deactivated and re-inserted below)
    if (existingAssignments.rows.length > 0) {
      console.warn(`Workers already assigned to booking ${id}. Overwriting assignments for: ${existingAssignments.rows.map(w => w.worker_name).join(', ')}`);
    }
    
    // Validate worker availability using enhanced validation service with row-level locking
    const workerAvailabilityValidation = await validateWorkerAvailabilityWithLocking(
      workerIds,
      booking.scheduled_time,
      booking.duration || 60,
      id, // Exclude current booking from conflict check
      client // Pass transaction client for row locking
    );
    
    if (!workerAvailabilityValidation.isValid) {
      await client.query('ROLLBACK');
      
      // Handle different types of validation failures
      const errorCode = workerAvailabilityValidation.lockedWorkers ? 'WORKER_LOCKED_ERROR' : 'WORKER_AVAILABILITY_ERROR';
      const statusCode = workerAvailabilityValidation.lockedWorkers ? 423 : 409; // 423 = Locked
      
      return res.status(statusCode).json(errorResponse(
        workerAvailabilityValidation.message,
        errorCode,
        statusCode,
        workerAvailabilityValidation.unavailableWorkers || workerAvailabilityValidation.lockedWorkers || []
      ));
    }
    
    // Remember who was assigned before, so workers dropped by this
    // re-assignment can be freed afterwards
    const previousAssignments = await client.query(
      "SELECT worker_id FROM booking_workers WHERE booking_id = $1 AND status = 'active'",
      [id]
    );

    // Deactivate existing worker assignments within transaction
    await client.query(
      'UPDATE booking_workers SET status = $1 WHERE booking_id = $2',
      ['cancelled', id]
    );
    
    // Insert new worker assignments with unique constraint handling
    const assignedWorkers = [];
    try {
      for (const worker of workers) {
        const result = await client.query(
          `INSERT INTO booking_workers (booking_id, worker_id, assigned_by, role, status)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING *,
           (SELECT name FROM users WHERE id = $2) as worker_name`,
          [id, worker.worker_id, assignedBy, worker.role || 'primary', 'active']
        );
        assignedWorkers.push(result.rows[0]);
      }
    } catch (error) {
      // Handle unique constraint violation (double-booking attempt)
      if (error.code === '23505' && error.constraint === 'unique_active_worker_assignment') {
        await client.query('ROLLBACK');
        return res.status(409).json(errorResponse(
          'Worker double-booking prevented: One or more workers were assigned to another booking during this operation',
          'WORKER_DOUBLE_BOOKING_PREVENTED',
          409
        ));
      }
      // Re-throw other errors
      throw error;
    }
    
    // Update the main booking with primary worker (first in array)
    if (workers.length > 0) {
      await client.query(
        'UPDATE bookings SET worker_id = $1 WHERE id = $2',
        [workers[0].worker_id, id]
      );
    }
    
    // Update worker status to busy for all newly assigned workers
    for (const worker of workers) {
      await client.query(
        `UPDATE users 
         SET current_status = 'busy' 
         WHERE id = $1 
           AND current_status = 'available'
           AND is_active = true`,
        [worker.worker_id]
      );
    }

    // Free workers dropped by this re-assignment (if they have no other
    // active booking), otherwise they stay 'busy' until this booking completes
    for (const prev of previousAssignments.rows) {
      if (workerIds.includes(prev.worker_id)) continue;
      await client.query(
        `UPDATE users
         SET current_status = 'available'
         WHERE id = $1
           AND current_status = 'busy'
           AND NOT EXISTS (
             SELECT 1
             FROM booking_workers bw
             JOIN bookings b ON b.id = bw.booking_id
             WHERE bw.worker_id = $1
               AND bw.status = 'active'
               AND b.status IN ('scheduled', 'in-progress')
           )`,
        [prev.worker_id]
      );
    }
    
    // Automatically change booking status to 'scheduled' if it's currently 'pending_confirmation'
    if (booking.status === 'pending_confirmation') {
      let newStatus = 'scheduled';
      
      if (booking.customer_type === 'walk_in' && new Date(booking.scheduled_time) <= new Date()) {
        newStatus = 'in-progress';
        console.log(`Auto-starting walk-in booking ${id} - scheduled time is current/immediate`);
      }
      
      await client.query(
        'UPDATE bookings SET status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
        [newStatus, id]
      );
      console.log(`Auto-updated booking ${id} from pending_confirmation to ${newStatus} after worker assignment`);
    }
    
    // Commit the transaction
    await client.query('COMMIT');
    
    res.json(successResponse({
      message: 'Workers assigned successfully',
      assigned_workers: assignedWorkers
    }, 'Workers assigned successfully'));
    
  } catch (error) {
    // Rollback transaction on any error
    await client.query('ROLLBACK');
    console.error('Assign workers error (transaction rolled back):', error);
    res.status(400).json(errorResponse(error.message, 'WORKER_ASSIGNMENT_ERROR', 400));
  } finally {
    // Always release the client back to the pool
    client.release();
  }
});

// Manager approval endpoint for pending bookings
router.post('/:id/approve', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    
    // Get current booking details with service info
    const currentBooking = await query(
      `SELECT b.id, b.status, b.customer_email, b.customer_name, b.customer_phone, 
              b.booking_number, b.scheduled_time, b.customer_type, b.worker_id,
              array_agg(${BOOKING_SERVICE_LABEL} ORDER BY ${BOOKING_SERVICE_LABEL}) as service_names
       FROM bookings b
       LEFT JOIN booking_services bs ON bs.booking_id = b.id
       LEFT JOIN services s ON bs.service_id = s.id
       ${BOOKING_OPTION_JOIN}
       WHERE b.id = $1
       GROUP BY b.id`,
      [id]
    );
    
    if (currentBooking.rows.length === 0) {
      return res.status(404).json(notFoundResponse('Booking not found'));
    }
    
    const booking = currentBooking.rows[0];
    
    // Only approve bookings in pending_confirmation status
    if (booking.status !== 'pending_confirmation') {
      return res.status(400).json(errorResponse(
        `Booking cannot be approved. Current status: ${booking.status}`,
        'INVALID_BOOKING_STATUS',
        400
      ));
    }
    
    // Remove auto-assignment - force manual worker assignment first
    // This ensures accurate worker tracking for reports and analytics
    let requiresManualAssignment = false;
    if (!booking.worker_id) {
      requiresManualAssignment = true;
    }
    
    // Update booking status from pending_confirmation to scheduled
    // Don't modify worker_id - force manual assignment first
    const result = await query(
      `WITH updated AS (
         UPDATE bookings 
         SET status = 'scheduled', 
             updated_at = CURRENT_TIMESTAMP 
         WHERE id = $1 
         RETURNING *
       )
       SELECT
         updated.*,
         (SELECT email FROM users WHERE id = updated.worker_id) as worker_email,
         (SELECT name FROM users WHERE id = updated.worker_id) as worker_name
       FROM updated`,
      [id]
    );
    
    const updatedBooking = result.rows[0];
    
    // Prepare service names for notifications
    const serviceNames = booking.service_names?.filter(name => name).join(', ') || 'Service';
    
    // Send confirmation email using unified function
    await sendBookingConfirmation(
      booking.customer_email,
      {
        bookingNumber: booking.booking_number,
        customerName: booking.customer_name,
        serviceName: serviceNames,
        bookingDate: booking.scheduled_time,
        bookingTime: new Date(booking.scheduled_time).toLocaleTimeString('en-US', { timeZone: 'Africa/Lagos', hour: '2-digit', minute: '2-digit' }),
        price: booking.service_price ?? updatedBooking.total_amount ?? booking.total_amount
      }
    );
    
    // WhatsApp notifications removed - using email only
    
    res.json(successResponse({
      ...updatedBooking,
      requires_manual_assignment: requiresManualAssignment || !booking.worker_id
    }, 'Booking approved successfully'));
  } catch (error) {
    console.error('Approve booking error:', error);
    res.status(400).json(errorResponse(error.message, 'BOOKING_APPROVAL_ERROR', 400));
  }
});

// Daily worker status reset - reset all workers to 'available' at start of business day
router.post('/reset-worker-status', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  try {
    // Reset all active workers to 'available' status at start of business day
    const result = await query(
      `UPDATE users
       SET current_status = 'available'
       WHERE role IN ('staff', 'manager')
         AND is_active = true
         AND current_status IN ('busy', 'available')`
    );
   
    res.json({
      message: `Reset ${result.rowCount} workers to available status`,
      reset_count: result.rowCount
    });
  } catch (error) {
    console.error('Worker status reset error:', error);
    res.status(500).json(errorResponse('Failed to reset worker status', 'WORKER_STATUS_RESET_ERROR', 500));
  }
});

// Handle 15-minute wait time for pre-booked customers
router.post('/:id/check-wait-time', authenticate, async (req, res) => {
  try {
    const { id } = req.params;
   
    const result = await query(`
      SELECT
        b.*,
        (svc.service_names)[1] AS service_name
      FROM bookings b
      LEFT JOIN LATERAL (
        SELECT
          array_agg(${BOOKING_SERVICE_LABEL} ORDER BY ${BOOKING_SERVICE_LABEL}) AS service_names
        FROM booking_services bs
        JOIN services s ON bs.service_id = s.id
        ${BOOKING_OPTION_JOIN}
        WHERE bs.booking_id = b.id
      ) svc ON TRUE
      WHERE b.id = $1 AND b.customer_type = 'pre_booked' AND b.status = 'scheduled'
    `, [id]);
   
    if (result.rows.length === 0) {
      return res.status(404).json(errorResponse('Pre-booked booking not found or not in scheduled status', 'INVALID_BOOKING_STATUS', 404));
    }
   
    const booking = result.rows[0];
    const scheduledTime = new Date(booking.scheduled_time);
    const currentTime = new Date();
    const timeDiff = currentTime - scheduledTime;
    const minutesDiff = Math.floor(timeDiff / (1000 * 60));
   
    // Check if 15 minutes have passed
    if (minutesDiff >= 15) {
      // Move to lower priority queue position
      await query(
        'UPDATE bookings SET queue_priority = 3 WHERE id = $1',
        [id]
      );
     
      res.json({
        waitTimeExceeded: true,
        minutesLate: minutesDiff,
        message: 'Customer is 15+ minutes late, moved to lower priority queue position',
        newPriority: 3
      });
    } else {
      res.json({
        waitTimeExceeded: false,
        minutesUntilDeadline: 15 - minutesDiff,
        message: 'Customer still within 15-minute grace period'
      });
    }
  } catch (error) {
    console.error('Check wait time error:', error);
    res.status(400).json(errorResponse(error.message, 'WAIT_TIME_CHECK_ERROR', 400));
  }
});

// Simplify to single worker assignment endpoint with database transactions
router.patch('/:id/assign-worker', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  const client = await getClient();
  
  try {
    const { id } = req.params;
    const { worker_id } = req.body;
    
    if (!worker_id) {
      return res.status(400).json(errorResponse('Worker ID is required', 'MISSING_WORKER_ID', 400));
    }
    
    // Start database transaction
    await client.query('BEGIN');
    
    // Check if worker exists and is active
    const workerResult = await client.query(
      'SELECT id, name, email FROM users WHERE id = $1 AND role IN ($2, $3, $4) AND is_active = true',
      [worker_id, 'staff', 'manager', 'admin']
    );
    
    if (workerResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json(notFoundResponse('Worker not found or not available'));
    }
    
    const worker = workerResult.rows[0];
    
    // Get booking details for validation with row lock
    const bookingResult = await client.query(
      'SELECT scheduled_time, duration, customer_email, customer_name, booking_number FROM bookings WHERE id = $1 FOR UPDATE',
      [id]
    );
    
    if (bookingResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json(notFoundResponse('Booking not found'));
    }
    
    const booking = bookingResult.rows[0];
    
    // Validate worker availability using enhanced validation service
    const workerAvailabilityValidation = await validateWorkerAvailability(
      [worker_id],
      booking.scheduled_time,
      booking.duration || 60,
      id // Exclude current booking from conflict check
    );
    
    if (!workerAvailabilityValidation.isValid) {
      await client.query('ROLLBACK');
      return res.status(409).json(errorResponse(
        workerAvailabilityValidation.message,
        'WORKER_AVAILABILITY_ERROR',
        409,
        workerAvailabilityValidation.unavailableWorkers || []
      ));
    }
    
    // Update booking with worker
    const result = await client.query(
      `WITH updated AS (
         UPDATE bookings
         SET worker_id = $1
         WHERE id = $2
         RETURNING *
       )
       SELECT
         updated.*,
         (svc.service_names)[1] AS service_name,
         COALESCE(svc.service_price, 0) AS service_price
       FROM updated
       LEFT JOIN LATERAL (
         SELECT
           array_agg(${BOOKING_SERVICE_LABEL} ORDER BY ${BOOKING_SERVICE_LABEL}) AS service_names,
           SUM(bs.total_price) AS service_price
         FROM booking_services bs
         JOIN services s ON s.id = bs.service_id
         ${BOOKING_OPTION_JOIN}
         WHERE bs.booking_id = updated.id
       ) svc ON TRUE`,
      [worker_id, id]
    );
    
    if (result.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json(notFoundResponse('Booking not found'));
    }
    
    const updatedBooking = result.rows[0];
    
    // Also add to booking_workers table
    const existingAssignment = await client.query(
      'SELECT id FROM booking_workers WHERE booking_id = $1 AND worker_id = $2',
      [id, worker_id]
    );
    
    if (existingAssignment.rows.length > 0) {
      // Update existing assignment
      await client.query(
        'UPDATE booking_workers SET status = $1, assigned_at = CURRENT_TIMESTAMP WHERE booking_id = $2 AND worker_id = $3',
        ['active', id, worker_id]
      );
    } else {
      // Create new assignment
      await client.query(
        'INSERT INTO booking_workers (booking_id, worker_id, assigned_by, role, status) VALUES ($1, $2, $3, $4, $5)',
        [id, worker_id, req.user.id, 'primary', 'active']
      );
    }
    
    // Update worker status to 'busy'
    await client.query(
      `UPDATE users
       SET current_status = 'busy'
       WHERE id = $1
         AND current_status = 'available'
         AND is_active = true`,
      [worker_id]
    );
    
    // Commit the transaction
    await client.query('COMMIT');
    
    // Send notification to customer (outside transaction)
    await sendEmail(
      updatedBooking.customer_email,
      'Worker Assigned to Your Booking',
      `Dear ${updatedBooking.customer_name},
A worker has been assigned to your booking!
Booking Number: ${updatedBooking.booking_number}
Service: ${updatedBooking.service_name}
Assigned Worker: ${worker.name}
Date & Time: ${new Date(updatedBooking.scheduled_time).toLocaleString()}
Thank you for choosing our service!`
    );
    
    res.json(successResponse({
      booking: {
        ...updatedBooking,
        worker_name: worker.name,
        worker_email: worker.email
      }
    }, 'Worker assigned successfully'));
    
  } catch (error) {
    // Rollback transaction on any error
    await client.query('ROLLBACK');
    console.error('Assign worker error (transaction rolled back):', error);
    res.status(400).json(errorResponse(error.message, 'WORKER_ASSIGNMENT_ERROR', 400));
  } finally {
    // Always release the client back to the pool
    client.release();
  }
});

// Get assigned workers for a booking
router.get('/:id/workers', authenticate, async (req, res) => {
  try {
    const { id } = req.params;
   
    const result = await query(`
      SELECT bw.*, u.name as worker_name, u.email as worker_email
      FROM booking_workers bw
      JOIN users u ON bw.worker_id = u.id
      WHERE bw.booking_id = $1 AND bw.status = $2
      ORDER BY bw.assigned_at ASC
    `, [id, 'active']);
   
    res.json(successResponse(result.rows, 'Workers retrieved successfully'));
  } catch (error) {
    console.error('Get assigned workers error:', error);
    res.status(400).json(errorResponse(error.message, 'WORKERS_RETRIEVAL_ERROR', 400));
  }
});

// Get services for a booking (service IDs and names, with the option chosen for each)
router.get('/:id/services', authenticate, async (req, res) => {
  try {
    const { id } = req.params;
    await ensureServiceOptionsSchema();
    const result = await query(
      `SELECT s.id, s.name,
              bs.service_option_id AS option_id,
              bs.service_option_name AS option_name
       FROM booking_services bs
       JOIN services s ON bs.service_id = s.id
       ${BOOKING_OPTION_JOIN}
       WHERE bs.booking_id = $1
       ORDER BY s.name`,
      [id]
    );
    res.json(successResponse(result.rows, 'Services retrieved successfully'));
  } catch (error) {
    console.error('Get booking services error:', error);
    res.status(400).json(errorResponse(error.message, 'SERVICES_RETRIEVAL_ERROR', 400));
  }
});

// Update payment status for a booking
router.patch('/:id/payment-status', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  try {
    const { id } = req.params;
    const { payment_status, payment_method, payment_reference } = req.body;
    const userId = req.user.id;
   
    // Validate payment status
    const validPaymentStatuses = ['pending', 'completed', 'failed', 'refunded'];
    if (!validPaymentStatuses.includes(payment_status)) {
      return res.status(400).json(errorResponse(
        `Invalid payment status. Must be one of: ${validPaymentStatuses.join(', ')}`,
        'INVALID_PAYMENT_STATUS',
        400
      ));
    }
   
    // Get current booking details
    const currentBooking = await query(
      `SELECT b.customer_email, b.customer_name, b.booking_number, b.total_amount, b.payment_status,
              array_agg(${BOOKING_SERVICE_LABEL} ORDER BY ${BOOKING_SERVICE_LABEL}) as service_names
       FROM bookings b
       LEFT JOIN booking_services bs ON b.id = bs.booking_id
       LEFT JOIN services s ON bs.service_id = s.id
       ${BOOKING_OPTION_JOIN}
       WHERE b.id = $1
       GROUP BY b.id, b.customer_email, b.customer_name, b.booking_number, b.total_amount, b.payment_status`,
      [id]
    );
    if (currentBooking.rows.length === 0) {
      return res.status(404).json(notFoundResponse('Booking not found'));
    }
    const booking = currentBooking.rows[0];
    const currentPaymentStatus = booking.payment_status;
   
    // Update payment status
    const result = await query(
      `WITH updated AS (
         UPDATE bookings
         SET payment_status = $1,
             payment_method = COALESCE($2, payment_method),
             payment_reference = COALESCE($3, payment_reference),
             payment_date = CASE WHEN $1 = 'completed' THEN CURRENT_TIMESTAMP ELSE payment_date END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $4
         RETURNING *
       )
       SELECT
         updated.*,
         (svc.service_names)[1] AS service_name,
         (SELECT email FROM users WHERE id = updated.worker_id) as worker_email
       FROM updated
       LEFT JOIN LATERAL (
         SELECT
           array_agg(${BOOKING_SERVICE_LABEL} ORDER BY ${BOOKING_SERVICE_LABEL}) AS service_names
         FROM booking_services bs
         JOIN services s ON bs.service_id = s.id
         ${BOOKING_OPTION_JOIN}
         WHERE bs.booking_id = updated.id
       ) svc ON TRUE`,
      [payment_status, payment_method, payment_reference, id]
    );
    const updatedBooking = result.rows[0];
    
    // Send payment confirmation email if status changed to completed
    if (payment_status === 'completed' && currentPaymentStatus !== 'completed') {
      await sendEmail(
        booking.customer_email,
        'Payment Confirmed - Booking Payment Received',
        `Dear ${booking.customer_name},
Your payment has been confirmed!
Booking Number: ${booking.booking_number}
Payment Amount: ₦${Number(booking.total_amount || 0).toLocaleString('en-NG')}
Payment Method: ${payment_method || 'Not specified'}
Payment Status: Completed
Your booking payment has been successfully processed. Thank you for your business!
If you have any questions, please don't hesitate to contact us.
Thank you for choosing Vonne X2X!`
      );
    }
    
    res.json(successResponse(updatedBooking, 'Payment status updated successfully'));
  } catch (error) {
    console.error('Update payment status error:', error);
    res.status(400).json(errorResponse(error.message, 'PAYMENT_STATUS_UPDATE_ERROR', 400));
  }
});

// Get customer history (bookings + POS transactions)
router.get('/customer-history/:email', authenticate, async (req, res) => {
  try {
    const { email } = req.params;

    // Get booking history
    const bookingsResult = await query(
      `SELECT b.*, 
              (SELECT string_agg(${BOOKING_SERVICE_LABEL}, ', ') FROM booking_services bs JOIN services s ON s.id = bs.service_id ${BOOKING_OPTION_JOIN} WHERE bs.booking_id = b.id) as service_names
       FROM bookings b
       WHERE b.customer_email = $1
       ORDER BY b.scheduled_time DESC
       LIMIT 20`,
      [email]
    );

    // Get POS transaction history
    const transactionsResult = await query(
      `SELECT pt.*, 
              (SELECT json_agg(json_build_object('name', COALESCE(pti.product_name, pti.service_name || COALESCE(' – ' || pti.service_option_name, '')), 'quantity', pti.quantity, 'total_price', pti.total_price))
               FROM pos_transaction_items pti WHERE pti.transaction_id = pt.id) as items
       FROM pos_transactions pt
       WHERE pt.customer_email = $1
       ORDER BY pt.created_at DESC
       LIMIT 20`,
      [email]
    );

    // Calculate totals
    const totalBookings = bookingsResult.rows.length;
    const totalSpent = bookingsResult.rows.reduce((sum, b) => sum + Number(b.total_amount || 0), 0)
      + transactionsResult.rows.reduce((sum, t) => sum + Number(t.total_amount || 0), 0);

    res.json({
      bookings: bookingsResult.rows,
      transactions: transactionsResult.rows,
      summary: {
        total_bookings: totalBookings,
        total_transactions: transactionsResult.rows.length,
        total_spent: totalSpent,
        last_visit: bookingsResult.rows[0]?.scheduled_time || transactionsResult.rows[0]?.created_at || null
      }
    });
  } catch (error) {
    console.error('Get customer history error:', error);
    res.status(400).json(errorResponse(error.message, 'CUSTOMER_HISTORY_ERROR', 400));
  }
});

// Delete a booking (admin/manager only)
router.delete('/:id', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  const { id } = req.params;
  const client = await getClient();
  try {
    await client.query('BEGIN');

    const bookingRes = await client.query('SELECT * FROM bookings WHERE id = $1 FOR UPDATE', [id]);
    if (bookingRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json(notFoundResponse('Booking', id));
    }

    const booking = bookingRes.rows[0];
    if (booking.payment_status === 'completed') {
      await client.query('ROLLBACK');
      return res.status(400).json(
        errorResponse('Cannot delete a paid booking. Cancel or archive it instead.', 'CANNOT_DELETE_PAID_BOOKING', 400)
      );
    }

    const assignedRes = await client.query(
      'SELECT worker_id FROM booking_workers WHERE booking_id = $1 AND status = $2',
      [id, 'active']
    );
    const workerIds = new Set(assignedRes.rows.map((r) => r.worker_id).filter(Boolean));
    if (booking.worker_id) workerIds.add(booking.worker_id);

    await client.query('DELETE FROM bookings WHERE id = $1', [id]);

    for (const workerId of workerIds) {
      const otherActive = await client.query(
        `SELECT 1 FROM booking_workers bw JOIN bookings b ON b.id = bw.booking_id
         WHERE bw.worker_id = $1 AND bw.status = 'active' AND b.status = 'in-progress' LIMIT 1`,
        [workerId]
      );
      if (otherActive.rows.length === 0) {
        await client.query(
          `UPDATE users SET current_status = 'available', updated_at = CURRENT_TIMESTAMP
           WHERE id = $1 AND current_status = 'busy'`,
          [workerId]
        );
      }
    }

    await client.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, old_values, ip_address)
       VALUES ($1, 'delete', 'booking', $2, $3, $4)`,
      [
        req.user.id,
        id,
        JSON.stringify({ booking_number: booking.booking_number, customer_name: booking.customer_name, status: booking.status }),
        req.ip || null
      ]
    ).catch(() => {});

    await client.query('COMMIT');
    res.json(successResponse({ id, booking_number: booking.booking_number }, 'Booking deleted successfully'));
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Delete booking error:', error);
    res.status(500).json(errorResponse('Failed to delete booking', 'BOOKING_DELETE_ERROR', 500));
  } finally {
    client.release();
  }
});

export default router;