import { Pool, types } from 'pg';
import dotenv from 'dotenv';

dotenv.config();

// Override DATE parser to return string (YYYY-MM-DD) instead of Date object
// This prevents timezone issues where dates are shifted when converted to UTC
types.setTypeParser(1082, (str) => str);

// Database connection configuration
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : false,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 15000, // 15s timeout

  // Additional connection retry settings
  connectionRetryLimit: 3,
  connectionRetryDelay: 1000,
});

// Test database connection
async function testConnection() {
  try {
    const client = await pool.connect();
    console.log('✅ Database connected successfully');
    client.release();
    return true;
  } catch (error) {
    console.error('❌ Database connection failed:', error.message);
    return false;
  }
}

// Execute a query
async function query(text, params) {
  try {
    const start = Date.now();
    const res = await pool.query(text, params);
    const duration = Date.now() - start;
    if (process.env.NODE_ENV === 'development' || duration > 250) {
      console.log('📊 Executed query', { text, duration, rows: res.rowCount });
    }
    return res;
  } catch (error) {
    console.error('❌ Query error:', error.message);
    throw error;
  }
}

// Get a client from the pool
async function getClient() {
  try {
    const client = await pool.connect();
    return client;
  } catch (error) {
    console.error('❌ Failed to get client from pool:', error.message);
    throw error;
  }
}

// Handle pool errors
pool.on('error', (err) => {
  console.error('❌ Unexpected error on idle client (pool will automatically discard and reconnect):', err.message || err);
});

export { query, getClient, testConnection, pool };