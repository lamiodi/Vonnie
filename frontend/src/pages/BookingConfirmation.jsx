import { useEffect, useState, useMemo } from 'react';
import { API_BASE_URL } from '../utils/api';
import '../components/public-booking/theme.css';
import { useLocation, Link, useNavigate } from 'react-router-dom';
import axios from 'axios';
import { useAuth } from '../contexts/AuthContext';
import { toast } from 'react-hot-toast';
import {
  CheckCircle2,
  Copy,
  Check,
  Calendar,
  Clock,
  User,
  Phone,
  Mail,
  Printer,
  ArrowLeft,
  LayoutDashboard,
  Sparkles,
  AlertCircle
} from 'lucide-react';

const BookingConfirmation = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const hasStaffSession = Boolean(
    user || (typeof window !== 'undefined' && window.localStorage?.getItem('token'))
  );
  const [copied, setCopied] = useState(false);

  let bookingData = location.state?.bookingData || {};
  let paymentCompleted = location.state?.paymentCompleted || false;

  if (Object.keys(bookingData).length === 0) {
    const savedBooking = localStorage.getItem('lastBooking');
    if (savedBooking) {
      try {
        const parsed = JSON.parse(savedBooking);
        bookingData = parsed.bookingData || {};
        paymentCompleted = parsed.paymentCompleted || false;
      } catch (error) {
        console.error('Error parsing saved booking data:', error);
      }
    }
  }

  useEffect(() => {
    if (Object.keys(bookingData).length > 0) {
      const bookingInfo = {
        bookingData,
        paymentCompleted,
        timestamp: new Date().toISOString()
      };
      localStorage.setItem('lastBooking', JSON.stringify(bookingInfo));
    }
  }, [bookingData, paymentCompleted]);

  const [serverBooking, setServerBooking] = useState(null);

  const validatedBookingData = {
    booking_number: bookingData?.booking_number || 'Generating...',
    total_amount: bookingData?.total_amount ?? 0,
    customer_name: bookingData?.customer_name || 'Guest',
    customer_email: bookingData?.customer_email || '',
    customer_phone: bookingData?.customer_phone || 'Not provided',
    booking_date: bookingData?.booking_date || bookingData?.scheduled_time || null,
    booking_time: bookingData?.booking_time || null,
    service_name: bookingData?.service_name || 'In-Studio Consultation',
    duration: bookingData?.duration || 60,
    status: bookingData?.status || 'scheduled',
    payment_status: bookingData?.payment_status || 'pending',
    voucher_code: bookingData?.voucher_code || '',
    notes: bookingData?.notes || ''
  };

  useEffect(() => {
    const bn = validatedBookingData.booking_number;
    setServerBooking(null);
    if (!bn || bn === 'Generating...' || bn === 'Pending...') return;
    let active = true;
    const fetchBooking = async () => {
      try {
        const response = await axios.get(`${API_BASE_URL}/public/bookings/by-number/${bn}`);
        const apiData = response?.data?.data || response?.data || null;
        if (active && apiData) {
          const merged = {
            ...validatedBookingData,
            ...apiData,
            service_name:
              Array.isArray(apiData.service_names) && apiData.service_names.length > 0
                ? apiData.service_names.join(', ')
                : validatedBookingData.service_name,
            booking_date: apiData.scheduled_time || validatedBookingData.booking_date,
            booking_time: apiData.scheduled_time ? null : validatedBookingData.booking_time,
            total_amount: apiData.total_amount ?? validatedBookingData.total_amount,
            duration: apiData.duration ?? validatedBookingData.duration,
            status: apiData.status ?? validatedBookingData.status,
            payment_status: apiData.payment_status ?? validatedBookingData.payment_status,
            voucher_code: apiData.voucher_code ?? validatedBookingData.voucher_code
          };
          setServerBooking(merged);
        }
      } catch (err) {
        console.error('Failed to fetch booking by number:', err);
      }
    };
    fetchBooking();
    return () => {
      active = false;
    };
  }, [validatedBookingData.booking_number]);

  const displayData = serverBooking || validatedBookingData;

  const formatDate = (dateString) => {
    if (!dateString) return 'To be confirmed';
    try {
      const date = new Date(dateString);
      if (isNaN(date.getTime())) {
        return typeof dateString === 'string' ? dateString : 'To be confirmed';
      }
      return date.toLocaleDateString('en-US', {
        timeZone: 'Africa/Lagos',
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric'
      });
    } catch {
      return 'To be confirmed';
    }
  };

  const formatTime = (timeString, fallbackDateString) => {
    const source = timeString || fallbackDateString;
    if (!source) return 'To be confirmed';
    try {
      if (source instanceof Date || (typeof source === 'string' && /^\d{4}-\d{2}-\d{2}[T ]/.test(source))) {
        const normalized =
          typeof source === 'string' && source.includes(' ') && !source.includes('T')
            ? source.replace(' ', 'T')
            : source;
        const date = normalized instanceof Date ? normalized : new Date(normalized);
        if (!isNaN(date.getTime())) {
          return date.toLocaleTimeString('en-US', {
            timeZone: 'Africa/Lagos',
            hour: 'numeric',
            minute: '2-digit',
            hour12: true
          });
        }
      }
      if (typeof source === 'string' && source.match(/^\d{2}:\d{2}/)) {
        const [hours, minutes] = source.split(':');
        const hour = parseInt(hours, 10);
        if (!isNaN(hour)) {
          const period = hour >= 12 ? 'PM' : 'AM';
          const displayHour = hour % 12 || 12;
          return `${displayHour}:${minutes} ${period}`;
        }
      }
      return String(source);
    } catch {
      return 'To be confirmed';
    }
  };

  const formatCurrency = (amount) => {
    const numericAmount = typeof amount === 'string' ? parseFloat(amount) : Number(amount);
    if (isNaN(numericAmount) || numericAmount <= 0) {
      return 'In-Shop Quote';
    }
    return `₦${numericAmount.toLocaleString('en-NG')}`;
  };

  const formatDuration = (minutes) => {
    if (minutes === null || minutes === undefined || isNaN(Number(minutes))) {
      return '60 min';
    }
    const m = typeof minutes === 'string' ? parseInt(minutes, 10) : minutes;
    const hours = Math.floor(m / 60);
    const mins = m % 60;
    if (hours > 0 && mins > 0) return `${hours}h ${mins}m`;
    if (hours > 0) return `${hours}h`;
    return `${mins} min`;
  };

  const handleCopyBookingNumber = () => {
    if (!displayData.booking_number) return;
    navigator.clipboard.writeText(displayData.booking_number);
    setCopied(true);
    toast.success('Booking reference copied');
    setTimeout(() => setCopied(false), 2500);
  };

  if (Object.keys(bookingData).length === 0) {
    return (
      <div className="vonne-confirm-root min-h-screen bg-vb-bg text-vb-ink flex items-center justify-center p-6">
        <style>{`
          @import url('https://fonts.googleapis.com/css2?family=Bodoni+Moda:opsz,wght@6..96,600&family=Figtree:wght@400;500;600;700&display=swap');
          .vonne-confirm-root { font-family: 'Figtree', sans-serif; }
          .vonne-font-display { font-family: 'Bodoni Moda', Georgia, serif; }
        `}</style>
        <div className="max-w-md w-full rounded-2xl border border-vb-border bg-vb-surface p-8 text-center">
          <div className="w-12 h-12 rounded-full bg-vb-raise text-vb-gold flex items-center justify-center mx-auto mb-4">
            <AlertCircle className="w-6 h-6" strokeWidth={1.75} />
          </div>
          <h1 className="vonne-font-display text-2xl font-semibold text-vb-ink">
            No Active Booking Found
          </h1>
          <p className="text-sm text-vb-soft mt-2 mb-6">
            It looks like you haven&apos;t completed a studio reservation yet.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link
              to="/public-booking"
              className="w-full sm:w-auto inline-flex items-center justify-center px-6 py-3 rounded-full bg-vb-accent text-vb-on-accent text-sm font-semibold hover:bg-vb-accent-hover transition-colors"
            >
              Book an Appointment
            </Link>
            {hasStaffSession && (
              <Link
                to="/dashboard"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-6 py-3 rounded-full border border-vb-border bg-vb-field text-vb-ink text-sm font-semibold hover:bg-vb-raise transition-colors"
              >
                <LayoutDashboard className="w-4 h-4" strokeWidth={1.75} />
                Return to Dashboard
              </Link>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="vonne-confirm-root min-h-screen bg-vb-bg text-vb-ink py-10 px-4 sm:px-6 lg:px-8">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Bodoni+Moda:opsz,wght@6..96,500;6..96,600;6..96,700&family=Figtree:wght@400;500;600;700&family=IBM+Plex+Mono:wght@500;600&display=swap');
        .vonne-confirm-root { font-family: 'Figtree', sans-serif; }
        .vonne-font-display { font-family: 'Bodoni Moda', Georgia, serif; }
        .vonne-font-mono { font-family: 'IBM Plex Mono', monospace; font-variant-numeric: tabular-nums; }
      `}</style>

      <div className="max-w-2xl mx-auto space-y-6">
        {hasStaffSession && (
          <div className="flex items-center justify-between gap-3 print:hidden">
            <Link
              to="/dashboard"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-vb-ink hover:text-vb-gold transition-colors"
            >
              <LayoutDashboard className="w-4 h-4" strokeWidth={1.75} />
              Return to Dashboard
            </Link>
            <button
              type="button"
              onClick={() => navigate('/bookings')}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-vb-soft hover:text-vb-ink transition-colors"
            >
              <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
              Back to Bookings
            </button>
          </div>
        )}

        {/* Confirmation Card */}
        <div className="rounded-2xl border border-vb-border bg-vb-surface overflow-hidden">
          <div className="p-6 sm:p-8 border-b border-vb-line text-center">
            <div className="w-14 h-14 rounded-full bg-vb-success/15 text-vb-success flex items-center justify-center mx-auto mb-4">
              <CheckCircle2 className="w-8 h-8" strokeWidth={1.75} />
            </div>
            <h1 className="vonne-font-display text-3xl sm:text-4xl font-semibold text-vb-ink">
              Appointment Reserved
            </h1>
            <p className="text-sm sm:text-base text-vb-soft mt-2 max-w-md mx-auto">
              Thank you, {displayData.customer_name}. Your session at Vonne X2X is scheduled. Please save your booking reference below.
            </p>

            {/* Booking Reference Box */}
            <div className="mt-6 rounded-xl bg-vb-gold text-vb-bg p-5 max-w-md mx-auto flex items-center justify-between gap-4">
              <div className="text-left">
                <span className="text-[11px] text-vb-bg/70 block">Booking Reference</span>
                <span className="vonne-font-mono text-xl sm:text-2xl font-semibold tracking-wider block mt-0.5 tabular-nums">
                  {displayData.booking_number}
                </span>
              </div>
              {displayData.booking_number && displayData.booking_number !== 'Generating...' && (
                <button
                  type="button"
                  onClick={handleCopyBookingNumber}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-vb-bg text-vb-gold text-xs font-semibold hover:bg-vb-surface transition-colors"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-vb-success" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          {/* Reservation Breakdown */}
          <div className="p-6 sm:p-8 space-y-4 text-sm">
            <h2 className="vonne-font-display text-xl font-semibold text-vb-ink pb-2 border-b border-vb-line">
              Reservation Details
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
              <div className="p-3.5 rounded-xl bg-vb-field border border-vb-border">
                <span className="text-xs text-vb-soft inline-flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-vb-gold" />
                  Selected Treatment(s)
                </span>
                <p className="font-semibold text-vb-ink mt-1">
                  {displayData.service_name}
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-vb-field border border-vb-border">
                <span className="text-xs text-vb-soft inline-flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-vb-gold" />
                  Estimated Duration
                </span>
                <p className="font-semibold text-vb-ink mt-1 tabular-nums">
                  {formatDuration(displayData.duration)}
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-vb-field border border-vb-border">
                <span className="text-xs text-vb-soft inline-flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-vb-gold" />
                  Date
                </span>
                <p className="font-semibold text-vb-ink mt-1 tabular-nums">
                  {formatDate(displayData.booking_date)}
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-vb-field border border-vb-border">
                <span className="text-xs text-vb-soft inline-flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-vb-gold" />
                  Time (Lagos)
                </span>
                <p className="font-semibold text-vb-ink mt-1 tabular-nums">
                  {formatTime(displayData.booking_time, displayData.booking_date)}
                </p>
              </div>
            </div>

            <div className="pt-3 border-t border-vb-line space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-vb-soft inline-flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-vb-gold" />
                  Guest Name
                </span>
                <span className="font-semibold text-vb-ink">{displayData.customer_name}</span>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-vb-soft inline-flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5 text-vb-gold" />
                  Phone
                </span>
                <span className="font-semibold text-vb-ink tabular-nums">{displayData.customer_phone}</span>
              </div>

              {displayData.customer_email && displayData.customer_email !== 'Email not provided' && (
                <div className="flex items-center justify-between">
                  <span className="text-vb-soft inline-flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-vb-gold" />
                    Email
                  </span>
                  <span className="font-semibold text-vb-ink break-all">{displayData.customer_email}</span>
                </div>
              )}

              {displayData.voucher_code && (
                <div className="flex items-center justify-between gap-4">
                  <span className="text-vb-soft">Voucher Attached</span>
                  <span className="vonne-font-mono font-semibold text-vb-gold">{displayData.voucher_code}</span>
                </div>
              )}

              {displayData.notes && (
                <div className="flex items-start justify-between gap-4">
                  <span className="text-vb-soft">Styling Notes</span>
                  <span className="font-medium text-vb-ink text-right">{displayData.notes}</span>
                </div>
              )}
            </div>

            <div className="pt-4 border-t border-vb-line flex items-baseline justify-between">
              <span className="text-base font-semibold text-vb-ink">Estimated Total</span>
              <span className="vonne-font-mono text-2xl font-semibold text-vb-gold tabular-nums">
                {formatCurrency(displayData.total_amount)}
              </span>
            </div>
          </div>

          {/* Footer Actions */}
          <div className="px-6 py-5 bg-vb-field border-t border-vb-line flex flex-col sm:flex-row sm:flex-wrap items-center justify-between gap-3 print:hidden">
            <div className="w-full sm:w-auto flex flex-col sm:flex-row items-center gap-3">
              <Link
                to="/public-booking"
                className="w-full sm:w-auto px-6 py-2.5 rounded-full bg-vb-accent text-vb-on-accent text-xs font-semibold text-center hover:bg-vb-accent-hover transition-colors"
              >
                Book Another Appointment
              </Link>
              {hasStaffSession && (
                <Link
                  to="/dashboard"
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-full bg-vb-gold text-vb-bg text-xs font-semibold hover:opacity-90 transition-opacity"
                >
                  <LayoutDashboard className="w-3.5 h-3.5" />
                  Return to Dashboard
                </Link>
              )}
            </div>
            <button
              type="button"
              onClick={() => window.print()}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-full border border-vb-border bg-vb-surface text-vb-ink text-xs font-semibold hover:bg-vb-raise transition-colors"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Confirmation
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default BookingConfirmation;
