import { useEffect, useState } from 'react';
import { useSearchParams, useNavigate, Link } from 'react-router-dom';
import { apiPost, API_ENDPOINTS } from '../utils/api';
import { CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';

const PaymentCallback = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [status, setStatus] = useState('verifying');
  const [message, setMessage] = useState('Verifying your payment with Paystack...');

  useEffect(() => {
    const reference = searchParams.get('reference') || searchParams.get('trxref');
    if (!reference) {
      setStatus('error');
      setMessage('Missing payment reference. Please check your confirmation email or contact the studio.');
      return;
    }

    let cancelled = false;
    apiPost(API_ENDPOINTS.PAYMENT_VERIFY, { reference })
      .then((res) => {
        if (cancelled) return;
        const payload = res?.data || res || {};
        setStatus('success');
        setMessage('Payment verified successfully!');
        const booking = payload.booking || null;
        if (booking) {
          setTimeout(() => {
            if (!cancelled) {
              navigate('/booking-confirmation', {
                replace: true,
                state: { bookingData: booking, paymentCompleted: true }
              });
            }
          }, 1200);
        }
      })
      .catch((error) => {
        if (cancelled) return;
        setStatus('error');
        setMessage(
          error?.error?.message ||
            error?.message ||
            'Could not verify payment automatically. Please show your payment receipt at the front desk.'
        );
      });

    return () => {
      cancelled = true;
    };
  }, [searchParams, navigate]);

  return (
    <div className="min-h-screen bg-[#0a0a0a] text-[#f5f0eb] flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-2xl border border-[#2a2420] bg-[#141414] p-8 text-center space-y-5 shadow-2xl">
        <div className="mx-auto w-14 h-14 rounded-full flex items-center justify-center bg-[#1a1612] border border-[#c9a96e]/40">
          {status === 'verifying' && <Loader2 className="w-7 h-7 text-[#c9a96e] animate-spin" />}
          {status === 'success' && <CheckCircle2 className="w-7 h-7 text-emerald-400" />}
          {status === 'error' && <AlertCircle className="w-7 h-7 text-rose-400" />}
        </div>

        <div className="space-y-2">
          <h1 className="text-xl font-bold tracking-tight">
            {status === 'verifying'
              ? 'Verifying Payment'
              : status === 'success'
              ? 'Payment Confirmed'
              : 'Verification Issue'}
          </h1>
          <p className="text-sm text-[#a09890] leading-relaxed">{message}</p>
        </div>

        <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
          <Link
            to="/public-booking"
            className="w-full sm:w-auto px-5 py-2.5 rounded-full bg-[#8c491a] text-white text-xs font-semibold hover:bg-[#9c623a] transition-colors"
          >
            Back to Booking
          </Link>
          <Link
            to="/dashboard"
            className="w-full sm:w-auto px-5 py-2.5 rounded-full border border-[#2a2420] text-[#f5f0eb] text-xs font-semibold hover:bg-[#1e1e1e] transition-colors"
          >
            Staff Dashboard
          </Link>
        </div>
      </div>
    </div>
  );
};

export default PaymentCallback;
