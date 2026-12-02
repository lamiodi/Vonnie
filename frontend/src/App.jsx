import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import ProtectedRoute from './components/ProtectedRoute';
import Layout from './components/Layout';
import Login from './pages/Login';
import Signup from './pages/Signup';
import SetupAdmin from './pages/SetupAdmin';
import PublicBooking from './pages/PublicBooking';
import WalkInBooking from './pages/WalkInBooking';
import BookingConfirmation from './pages/BookingConfirmation';
import Dashboard from './pages/Dashboard';
import Bookings from './pages/Bookings';
import POSPage from './pages/POSPage';
import Coupons from './pages/Coupons';
import Vouchers from './pages/Vouchers';
import ResetPassword from './pages/ResetPassword';

import Inventory from './components/Inventory';
import Workers from './pages/Workers';
import Reports from './pages/Reports';
import Attendance from './pages/Attendance';
import AttendanceKiosk from './pages/AttendanceKiosk';
import TransactionManagement from './components/TransactionManagement';
import AdminSettings from './pages/AdminSettings';
import Expenses from './pages/Expenses';
import FraudReview from './pages/FraudReview';

function App() {
  return (
    <AuthProvider>
      <div className="App">
        <Routes>
          {/* Public Routes */}
        <Route path="/login" element={<Login />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/setup-admin" element={<SetupAdmin />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/public-booking" element={<PublicBooking />} />
        <Route path="/walk-in-booking" element={<WalkInBooking />} />
        <Route path="/booking-confirmation" element={<BookingConfirmation />} />
        
        {/* Kiosk Route (Publicly accessible for attendance kiosk) */}
        <Route path="/attendance-kiosk" element={<AttendanceKiosk />} />
          
          {/* Protected Routes */}
          <Route path="/" element={
            <ProtectedRoute>
              <Layout />
            </ProtectedRoute>
          }>
            <Route index element={<Navigate to="/dashboard" replace />} />
            <Route path="dashboard" element={<Dashboard />} />
            <Route path="bookings" element={<Bookings />} />
            <Route path="pos" element={<POSPage />} />
            <Route path="inventory" element={<Inventory />} />
            <Route path="workers" element={<Workers />} />
            <Route path="attendance" element={<Attendance />} />
            <Route path="coupons" element={<Coupons />} />
            <Route path="vouchers" element={<Vouchers />} />
            <Route path="reports" element={<Reports />} />
            <Route path="transactions" element={<TransactionManagement />} />
            <Route path="expenses" element={<Expenses />} />
            <Route path="admin-settings" element={<AdminSettings />} />
            <Route path="fraud-review" element={<FraudReview />} />
          </Route>
          
          {/* Catch all route */}
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </div>
    </AuthProvider>
  );
}

export default App;