import { Suspense, lazy } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import { OfflineSyncProvider } from './contexts/OfflineSyncContext';
import ProtectedRoute from './components/ProtectedRoute';
import Layout from './components/Layout';

const Login = lazy(() => import('./pages/Login'));
const Signup = lazy(() => import('./pages/Signup'));
const SetupAdmin = lazy(() => import('./pages/SetupAdmin'));
const PublicBooking = lazy(() => import('./pages/PublicBooking'));
const WalkInBooking = lazy(() => import('./pages/WalkInBooking'));
const BookingConfirmation = lazy(() => import('./pages/BookingConfirmation'));
const PaymentCallback = lazy(() => import('./pages/PaymentCallback'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Bookings = lazy(() => import('./pages/Bookings'));
const POSPage = lazy(() => import('./pages/POSPage'));
const Coupons = lazy(() => import('./pages/Coupons'));
const Vouchers = lazy(() => import('./pages/Vouchers'));
const ResetPassword = lazy(() => import('./pages/ResetPassword'));
const Inventory = lazy(() => import('./components/Inventory'));
const Workers = lazy(() => import('./pages/Workers'));
const Reports = lazy(() => import('./pages/Reports'));
const Attendance = lazy(() => import('./pages/Attendance'));
const AttendanceKiosk = lazy(() => import('./pages/AttendanceKiosk'));
const TransactionManagement = lazy(() => import('./components/TransactionManagement'));
const AdminSettings = lazy(() => import('./pages/AdminSettings'));
const Expenses = lazy(() => import('./pages/Expenses'));
const FraudReview = lazy(() => import('./pages/FraudReview'));

const PageLoader = () => (
  <div className="min-h-screen flex items-center justify-center bg-[#F4F5F6]">
    <div className="animate-spin rounded-full h-10 w-10 border-2 border-[#1f1f1f] border-t-transparent" />
  </div>
);

function App() {
  return (
    <AuthProvider>
      <OfflineSyncProvider>
        <div className="App">
          <Suspense fallback={<PageLoader />}>
            <Routes>
              {/* Public Routes */}
              <Route path="/login" element={<Login />} />
              <Route path="/signup" element={<Signup />} />
              <Route path="/setup-admin" element={<SetupAdmin />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route path="/public-booking" element={<PublicBooking />} />
              <Route path="/walk-in-booking" element={<WalkInBooking />} />
              <Route path="/booking-confirmation" element={<BookingConfirmation />} />
              <Route path="/payment/callback" element={<PaymentCallback />} />

              {/* Kiosk Route (Publicly accessible for attendance kiosk) */}
              <Route path="/attendance-kiosk" element={<AttendanceKiosk />} />

              {/* Protected Routes */}
              <Route
                path="/"
                element={
                  <ProtectedRoute>
                    <Layout />
                  </ProtectedRoute>
                }
              >
                <Route index element={<Navigate to="/dashboard" replace />} />
                <Route path="dashboard" element={<Dashboard />} />
                <Route path="bookings" element={<Bookings />} />
                <Route path="pos" element={<POSPage />} />
                <Route path="inventory" element={<Inventory />} />
                <Route path="workers" element={<Workers />} />
                <Route path="attendance" element={<Attendance />} />
                <Route path="coupons" element={<Coupons />} />
                <Route path="vouchers" element={<Vouchers />} />
                <Route
                  path="reports"
                  element={
                    <ProtectedRoute requiredRole={['admin', 'manager']}>
                      <Reports />
                    </ProtectedRoute>
                  }
                />
                <Route path="transactions" element={<TransactionManagement />} />
                <Route
                  path="expenses"
                  element={
                    <ProtectedRoute requiredRole={['admin', 'manager']}>
                      <Expenses />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="admin-settings"
                  element={
                    <ProtectedRoute requiredRole="admin">
                      <AdminSettings />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="fraud-review"
                  element={
                    <ProtectedRoute requiredRole="admin">
                      <FraudReview />
                    </ProtectedRoute>
                  }
                />
              </Route>

              {/* Catch all route */}
              <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </Routes>
          </Suspense>
        </div>
      </OfflineSyncProvider>
    </AuthProvider>
  );
}

export default App;
