import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import dotenv from 'dotenv';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { errorHandler } from './middleware/error.js';

// Import routes
import authRoutes from './routes/auth.js';
import bookingRoutes from './routes/bookings.js';
import posRoutes from './routes/pos.js';
import workerRoutes from './routes/workers.js';
import attendanceRoutes from './routes/attendance.js';
import couponRoutes from './routes/coupons.js';
import voucherRoutes from './routes/vouchers.js';
import reportRoutes from './routes/reports.js';
import serviceRoutes from './routes/services.js';
import inventoryRoutes from './routes/inventory.js';
import publicRoutes from './routes/public.js';

import physicalPosPaymentRoutes from './routes/physical-pos-payments.js';
import adminRoutes from './routes/admin.js';
import queueRoutes from './routes/queue.js';
import paymentWebhooks from './routes/payment-webhooks.js';
import expenseRoutes from './routes/expenses.js';
import auditRoutes from './routes/audit.js';
import syncRoutes from './routes/sync.js';
import ecommerceRoutes from './routes/ecommerce.js';
import ecommerceWebhooks from './routes/ecommerce-webhooks.js';
import uploadRoutes from './routes/upload.js';
import path, { dirname, resolve, normalize } from 'path';
import { fileURLToPath } from 'url';
import { scheduleWeeklyReport } from './cron/weeklyReport.js';
import { scheduleDailyAttendanceReport } from './cron/dailyAttendanceReport.js';
import { ensureServiceOptionsSchema } from './utils/serviceOptions.js';
import { ensurePhysicalVoucherStock } from './utils/physicalVouchers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Load environment variables
if (process.env.NODE_ENV === 'development') {
  dotenv.config({ path: '.env.development' });
} else {
  dotenv.config();
}

// Check for required environment variables
const requiredEnvVars = ['JWT_SECRET', 'DATABASE_URL'];
const missingEnvVars = requiredEnvVars.filter(envVar => !process.env[envVar]);

if (missingEnvVars.length > 0) {
  console.error(`❌ Application startup failed due to missing required environment variables: ${missingEnvVars.join(', ')}`);
  process.exit(1);
}

const app = express();
// Behind Render's proxy — makes req.ip the real client IP so the login rate
// limiter is per-client instead of one shared bucket, and audit IPs are real
app.set('trust proxy', 1);
const server = createServer(app);
const io = new Server(server, {
  cors: {
    origin: [
      'http://localhost:5173', 
      'http://localhost:5174', 
      'http://localhost:5175', 
      'http://localhost:5176', 
      'http://localhost:5177', 
      'http://localhost:5178', 
      'http://localhost:5179', 
      'http://localhost:5180', 
      'http://localhost:5181',
      'https://vonnie.vercel.app',
      'https://www.vonnex2x.store',
      'https://vonnex2x.store'
    ],
    credentials: true
  }
});

// Force production environment for Render
if (!process.env.NODE_ENV) {
  process.env.NODE_ENV = 'production';
}

console.log('Environment:', process.env.NODE_ENV);
console.log('PORT from env:', process.env.PORT);
const PORT = process.env.PORT || 5010;
console.log('Final PORT:', PORT);

// Middleware
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' }
}));
app.use(cors({
  origin: [
    'http://localhost:5173', 
    'http://localhost:5174', 
    'http://localhost:5175', 
    'http://localhost:5176', 
    'http://localhost:5177', 
    'http://localhost:5178', 
    'http://localhost:5179', 
    'http://localhost:5180', 
    'http://localhost:5181', 
    'http://localhost:5182',
    'https://vonnie.vercel.app',
    'https://www.vonnex2x.store',
    'https://vonnex2x.store'
  ],
  credentials: true,
  exposedHeaders: ['Date', 'X-Server-Time']
}));

// Expose authoritative server time on every response so clients with drifted clocks stay synced
app.use((req, res, next) => {
  res.setHeader('X-Server-Time', new Date().toISOString());
  next();
});

// Register webhook routes FIRST (before any body parsing middleware)
app.use('/api/webhooks', paymentWebhooks);
app.use('/api/webhooks/ecommerce', ecommerceWebhooks);

// Then add body parsing middleware for all other routes
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve static uploads. File names are unique per upload, so browsers and video
// range requests can cache them for good
app.use('/uploads', express.static(path.resolve(__dirname, '../uploads'), {
  maxAge: '30d',
  immutable: true
}));

// Routes
app.use('/api/public', publicRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/bookings', bookingRoutes);
app.use('/api/pos', posRoutes);
app.use('/api/workers', workerRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/coupons', couponRoutes);
app.use('/api/vouchers', voucherRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/services', serviceRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/physical-pos', physicalPosPaymentRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/queue', queueRoutes);
app.use('/api/expenses', expenseRoutes);
app.use('/api/audit', auditRoutes);
app.use('/api/sync', syncRoutes);
app.use('/api/v1/ecommerce', ecommerceRoutes);

// Socket.IO connection handling
io.on('connection', (socket) => {
  console.log('🔌 Client connected:', socket.id);
  
  socket.on('join-queue', () => {
    socket.join('queue-room');
    console.log('👥 Client joined queue room');
  });
  
  socket.on('leave-queue', () => {
    socket.leave('queue-room');
    console.log('👋 Client left queue room');
  });
  
  socket.on('disconnect', () => {
    console.log('🔌 Client disconnected:', socket.id);
  });
});

// Make io available to routes
app.set('io', io);

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({ 
    status: 'OK', 
    message: 'Vonne X2X Management System API is running',
    timestamp: new Date().toISOString()
  });
});

// Root endpoint for Render health checks
app.get('/', (req, res) => {
  res.json({ 
    status: 'OK', 
    message: 'Vonne X2X Management System API is running',
    version: '1.0.0',
    environment: process.env.NODE_ENV || 'development',
    timestamp: new Date().toISOString()
  });
});

// Error handling middleware
app.use(errorHandler);

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// Export app for testing
export default app;

const isMainModule = () => {
  try {
    const importPath = fileURLToPath(import.meta.url);
    const processPath = resolve(process.argv[1]);
    return normalize(importPath) === normalize(processPath);
  } catch (error) {
    console.log('Error in path comparison:', error.message);
    return false;
  }
};

if (isMainModule()) {
  const HOST = '0.0.0.0';
  const RENDER_PORT = process.env.PORT || 5010;
  server.listen(RENDER_PORT, HOST, () => {
    console.log(`🚀 Server running on ${HOST}:${RENDER_PORT}`);
    console.log(`📊 Environment: ${process.env.NODE_ENV || 'development'}`);
    console.log(`🔗 API Base URL: ${process.env.NODE_ENV === 'production' ? process.env.API_URL : `http://localhost:${RENDER_PORT}/api`}`);
    console.log(`⚡ Socket.IO server ready`);
    
    scheduleWeeklyReport();
    scheduleDailyAttendanceReport();

    // Adds the service-options table and columns if they are not there yet, so
    // that every screen and report can read a booking's "Style – Option" line
    ensureServiceOptionsSchema().catch((error) => {
      console.warn('Notice ensuring the service options schema:', error.message);
    });

    // Ensure the canonical physical bearer vouchers exist in the ledger
    ensurePhysicalVoucherStock().catch((error) => {
      console.warn('Notice ensuring physical voucher stock:', error.message);
    });
  });
} else {
  console.log('Server not started - module check failed');
}
