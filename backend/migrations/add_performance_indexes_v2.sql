-- Performance indexes for high-traffic booking, POS, and reporting queries
CREATE INDEX IF NOT EXISTS idx_bookings_scheduled_time ON bookings(scheduled_time);
CREATE INDEX IF NOT EXISTS idx_bookings_booking_number ON bookings(booking_number);
CREATE INDEX IF NOT EXISTS idx_bookings_status_scheduled ON bookings(status, scheduled_time);
CREATE INDEX IF NOT EXISTS idx_booking_workers_booking_worker ON booking_workers(booking_id, worker_id);
CREATE INDEX IF NOT EXISTS idx_booking_services_booking_id ON booking_services(booking_id);
CREATE INDEX IF NOT EXISTS idx_pos_transactions_created_status ON pos_transactions(created_at, status, payment_status);
CREATE INDEX IF NOT EXISTS idx_pos_transactions_booking_id ON pos_transactions(booking_id);
CREATE INDEX IF NOT EXISTS idx_pos_transactions_payment_ref ON pos_transactions(payment_reference);
CREATE INDEX IF NOT EXISTS idx_pos_transaction_items_txn_id ON pos_transaction_items(transaction_id);
